/**
 * POST /api/paper-grade —— 纸面听写拍照判题（2026-12-19）。
 *
 * 两种模式：
 *  1. 每日词包（kind='daily'）：5/10 词一轮，**拆两张卷、分两次交**（2026-12-19 晚防抄）：
 *       · part='listen' A 卷（听音写，题号 1..n，码 round.code）：
 *         第一次有效交卷即锁定（daily_rounds.listen_json/listen_at），**响应不带对错、不带正确拼写**
 *         —— 否则做 B 卷时就能照着 A 卷的反馈抄。之后刷新/重交都只回 already。
 *       · part='zh' B 卷（看中文写，题号 n+1..2n，码 round.zhCode）：
 *         必须已有 A 卷；把 A 卷结果 + B 卷这次结果合并 → mapDailyGrade（两向都过才算过）。
 *         第一次有效交卷 = 本轮正式成绩（official=true）→ 写 daily_grades / word_state /
 *         快照（错的 due=明天占位）/ spellMiss；之后重拍只订正不改分。
 *     A/B 两张纸各印各的码：拿 A 卷照片冒交 B 卷会被码校验直接拦下（422 重拍）。
 *  2. 旧 U6 54 词页（缺省 / kind='dict'|'zh'）：保持原行为（persistPaperGrade）。
 *
 * 流程：视觉模型**只转写原样**（不给正确答案，避免把拼错的词改对），服务端用 _gradeCore
 * 精确比对；当日码由模型照纸面读出、服务端核对；照片看不清过多直接判「重拍」不计分。
 *
 * 环境变量（Cloudflare Pages secrets）：VISION_API_KEY / VISION_API_URL / VISION_MODEL
 */
import { type Env, ok, fail, preflight, uid } from './_utils'
import { gradePaper, type GradeItem, type GradeResult, type VisionResult } from './_gradeCore'
import { persistPaperGrade } from './_paperStore'

const DEFAULT_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const DEFAULT_MODEL = 'qwen-vl-max-latest'
const MAX_IMAGE_CHARS = 8_000_000
const MAX_ITEMS = 80
const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/* 超过这个比例「看不清」→ 判照片不合格，重拍不计分（不冤枉他） */
const BAD_PHOTO_RATIO = 0.34

function contentText(msg: unknown): string {
  if (typeof msg === 'string') return msg
  if (Array.isArray(msg)) {
    return msg.map(p => {
      if (typeof p === 'string') return p
      if (p && typeof p === 'object' && 'text' in p) return String((p as { text: unknown }).text || '')
      return ''
    }).join('')
  }
  return ''
}

function extractJson(s: string): VisionResult | null {
  let t = (s || '').trim()
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  const a = t.indexOf('{'), b = t.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    const v = JSON.parse(t.slice(a, b + 1)) as VisionResult
    if (v && typeof v === 'object' && Array.isArray(v.items)) return v
  } catch { /* 格式不对由上层提示重拍 */ }
  return null
}

function promptOf(items: GradeItem[], extra = ''): string {
  return `这是一张手写的英语单词听写纸照片，共 ${items.length} 题，题号 1 到 ${items.length}。请逐题转写答题线上手写的英文。
逐题先在心里从左到右数出每个字母，再写进 text。拼写错误、少字母、多字母、连写都要原样保留，不许纠正成正确单词。
题号旁边可能有印刷体的中文释义，不要转写中文，只转写手写的英文。
完全空白：text 写 ""；字迹看不清、被涂改覆盖、只写了问号或横线：text 写 "?" 且 legible=false。
neat 填这一题的工整度 0-100：字母在四线格内、大小匀称、不连笔、不涂改给高分；出格、涂黑、连笔、潦草给低分。
只输出一个 JSON 对象，不要解释或 markdown：
{"neat": 整卷工整分0到100, "items": [{"no":1,"text":"转写内容","legible":true,"neat":80}, ...]}
必须为每一个题号都输出一条。${extra}`
}

function validateImage(image: unknown): string | null {
  const s = typeof image === 'string' ? image : ''
  if (!/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(s.slice(0, 80)) || s.length < 200) {
    return '照片格式不对（需要 jpg/png 的 dataURL）'
  }
  if (s.length > MAX_IMAGE_CHARS) return '照片太大（超过约 6MB），请压缩后再传'
  return null
}

/** 调视觉模型：只转写，不判对错 */
async function callVision(env: Env, prompt: string, image: string): Promise<
  { ok: true; vr: VisionResult } | { ok: false; status: number; error: string }
> {
  if (!env.VISION_API_KEY) {
    return { ok: false, status: 503, error: '判题模型还没开通（服务器没配 VISION_API_KEY），先人工对照答案批改' }
  }
  const base = (env.VISION_API_URL || DEFAULT_URL).replace(/\/+$/, '')
  const model = env.VISION_MODEL || DEFAULT_MODEL
  const isDeepSeek = /deepseek/i.test(base) || /deepseek/i.test(model)

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 55000)
  let resp: Response
  try {
    resp = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + env.VISION_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 8000,
        // DeepSeek V4.1 Flash 默认 high 会想很久（实测 30 秒）；低推理档 7–17 秒、准确度一样
        ...(isDeepSeek ? { reasoning_effort: 'low' } : {}),
        messages: [
          {
            role: 'system',
            content: '你是一个逐字照抄的英语听写转写员。你的唯一工作是看着纸面一个字母一个字母地抄下来。'
              + '绝对不能按你认识的单词去纠正、补全或改写：纸上写的是 bedrom，你就必须输出 bedrom，不能输出 bedroom；'
              + '纸上写的是 go shoppping，就必须保留三个 p。纸上印的日期 / 号码 / 题号也照原样读。安静转录，只输出 JSON。',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: image } },
            ],
          },
        ],
      }),
      signal: ctrl.signal,
    })
  } catch (e) {
    const err = e as Error
    const aborted = err && err.name === 'AbortError'
    return {
      ok: false, status: aborted ? 504 : 502,
      error: aborted ? '判题模型超时（55 秒），请重拍或稍后再试' : '判题模型连不上：' + (err.message || '网络错误'),
    }
  } finally {
    clearTimeout(timer)
  }
  if (!resp.ok) {
    const t = await resp.text().catch(() => '')
    return { ok: false, status: 502, error: '判题模型返回错误 ' + resp.status + '：' + t.slice(0, 200) }
  }
  const data = await resp.json().catch(() => null) as {
    choices?: { message?: { content?: unknown } }[]
  } | null
  const text = contentText(data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message!.content : '')
  const vr = extractJson(text)
  if (!vr) return { ok: false, status: 502, error: '模型没按格式返回，请重拍一张整页、清晰的照片再试' }
  return { ok: true, vr }
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  return ok({
    configured: !!env.VISION_API_KEY,
    model: env.VISION_MODEL || DEFAULT_MODEL,
  })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const b = await request.json() as Record<string, unknown>

    // ── 旧 U6 54 词页 ──
    if (!env.VISION_API_KEY) return fail('判题模型还没开通（服务器没配 VISION_API_KEY），先人工对照答案批改', 503)
    const image = typeof b.image === 'string' ? b.image : ''
    const imgErr = validateImage(image)
    if (imgErr) return fail(imgErr)

    const rawItems = Array.isArray(b.items) ? b.items as GradeItem[] : []
    const items: GradeItem[] = rawItems
      .map((it, i) => ({
        no: Number(it && it.no != null ? it.no : i + 1),
        word: String((it && it.word) || '').trim(),
      }))
      .filter(it => Number.isFinite(it.no) && it.no > 0 && it.word.length > 0 && it.word.length <= 80)
    if (!items.length || items.length > MAX_ITEMS) return fail('题目数量不对（1–80 题）')
    const isZh = b.kind === 'zh'
    const prompt = promptOf(items) + (isZh ? '\n这张纸是「看中文写词」：中文是印好的，英文才是手写的。' : '')
    const r = await callVision(env, prompt, image)
    if (!r.ok) return fail(r.error, r.status)
    const grade = gradePaper(items, r.vr)
    /*
     * 判完直接落库（2026-12-19）：错词写进 word_state 与进度快照（明天到期、
     * 进 spellMiss），孩子下次打开 /today 就会先考今天纸上写错的词。
     * 没带 studentId（老调用）或表未建时不写，但仍返回分数。
     */
    const sid = typeof b.studentId === 'string' ? b.studentId.trim() : ''
    const saved = sid
      ? await persistPaperGrade(env, sid, grade, Date.now())
      : { saved: false, savedN: 0, nextDue: '' }
    return ok({ ...grade, ...saved, studentId: sid })
  } catch (e) {
    return fail('判题失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
