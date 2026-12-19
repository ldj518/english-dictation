/**
 * POST /api/paper-grade —— 纸面听写拍照判题（2026-12-19）。
 *
 * 家长：写完 → 拍照 → 要「对错 + 评分 + 罚写多少」，字潦草认不出也要罚。
 *
 * 做法：
 *   1. 视觉模型**只做转写**（prompt 里不给正确答案），避免它把拼错的词改成对的；
 *   2. 服务端用 _gradeCore 逐题精确比对（大小写/空格不计），工整分与罚写遍数也在
 *      服务端算，规则写在 _gradeCore 里、有单测；
 *   3. 看不清/空白按错算（看不清 4 遍、写错 3 遍、整卷工整分 < 70 再各 +1 遍）。
 *
 * 环境变量（Cloudflare Pages 的 secrets，不给前端）：
 *   VISION_API_KEY   必填。DashScope（通义）或任意 OpenAI 兼容视觉模型的 key
 *   VISION_API_URL   可选。默认 https://dashscope.aliyuncs.com/compatible-mode/v1
 *   VISION_MODEL     可选。默认 qwen-vl-max-latest
 *
 * 没配 key → 503 + 明确文案（页面提示先人工对照；不影响其他功能）。
 */
import { type Env, ok, fail, preflight } from './_utils'
import { gradePaper, type GradeItem, type VisionResult } from './_gradeCore'
import { persistPaperGrade } from './_paperStore'

const DEFAULT_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const DEFAULT_MODEL = 'qwen-vl-max-latest'
const MAX_IMAGE_CHARS = 8_000_000
const MAX_ITEMS = 80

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

function promptOf(items: GradeItem[]): string {
  return `这是一张手写的英语单词听写纸照片，共 ${items.length} 题，题号 1 到 ${items.length}。请逐题转写答题线上手写的英文。
逐题先在心里从左到右数出每个字母，再写进 text。拼写错误、少字母、多字母、连写都要原样保留，不许纠正成正确单词。
题号旁边可能有印刷体的中文释义，不要转写中文，只转写手写的英文。
完全空白：text 写 ""；字迹看不清、被涂改覆盖、只写了问号或横线：text 写 "?" 且 legible=false。
neat 填这一题的工整度 0-100：字母在四线格内、大小匀称、不连笔、不涂改给高分；出格、涂黑、连笔、潦草给低分。
只输出一个 JSON 对象，不要解释或 markdown：
{"neat": 整卷工整分0到100, "items": [{"no":1,"text":"转写内容","legible":true,"neat":80}, ...]}
必须为每一个题号都输出一条。`
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  return ok({
    configured: !!env.VISION_API_KEY,
    model: env.VISION_MODEL || DEFAULT_MODEL,
  })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.VISION_API_KEY) {
      return fail('判题模型还没开通（服务器没配 VISION_API_KEY），先人工对照答案批改', 503)
    }
    const b = await request.json() as { image?: string; items?: GradeItem[]; kind?: string; studentId?: string }
    const image = typeof b.image === 'string' ? b.image : ''
    if (!/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(image.slice(0, 80)) || image.length < 200) {
      return fail('照片格式不对（需要 jpg/png 的 dataURL）')
    }
    if (image.length > MAX_IMAGE_CHARS) return fail('照片太大（超过约 6MB），请压缩后再传')

    const rawItems = Array.isArray(b.items) ? b.items : []
    const items: GradeItem[] = rawItems
      .map((it, i) => ({
        no: Number(it && it.no != null ? it.no : i + 1),
        word: String((it && it.word) || '').trim(),
      }))
      .filter(it => Number.isFinite(it.no) && it.no > 0 && it.word.length > 0 && it.word.length <= 80)
    if (!items.length || items.length > MAX_ITEMS) return fail('题目数量不对（1–80 题）')

    const base = (env.VISION_API_URL || DEFAULT_URL).replace(/\/+$/, '')
    const model = env.VISION_MODEL || DEFAULT_MODEL
    const isDeepSeek = /deepseek/i.test(base) || /deepseek/i.test(model)
    const isZh = b.kind === 'zh'
    const prompt = promptOf(items) + (isZh ? '\n这张纸是「看中文写词」：中文是印好的，英文才是手写的。' : '')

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
          // DeepSeek V4.1 Flash 默认 high 会想很久（实测 30 秒）；低推理档 7–10 秒、准确度一样
          ...(isDeepSeek ? { reasoning_effort: 'low' } : {}),
          messages: [
            {
              role: 'system',
              content: '你是一个逐字照抄的英语听写转写员。你的唯一工作是看着纸面一个字母一个字母地抄下来。'
                + '绝对不能按你认识的单词去纠正、补全或改写：纸上写的是 bedrom，你就必须输出 bedrom，不能输出 bedroom；'
                + '纸上写的是 go shoppping，就必须保留三个 p。安静转录，只输出 JSON。',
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
      return fail(aborted ? '判题模型超时（55 秒），请重拍或稍后再试' : '判题模型连不上：' + (err.message || '网络错误'), 502)
    } finally {
      clearTimeout(timer)
    }

    if (!resp.ok) {
      const t = await resp.text().catch(() => '')
      return fail('判题模型返回错误 ' + resp.status + '：' + t.slice(0, 200), 502)
    }
    const data = await resp.json().catch(() => null) as {
      choices?: { message?: { content?: unknown } }[]
    } | null
    const text = contentText(data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message!.content : '')
    const vr = extractJson(text)
    if (!vr) return fail('模型没按格式返回，请重拍一张整页、清晰的照片再试', 502)

    const grade = gradePaper(items, vr)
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
