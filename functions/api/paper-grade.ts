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
import { gradePaper, type GradeItem, type GradeRow, type GradeResult, type VisionResult } from './_gradeCore'
import { persistPaperGrade, persistDailyMemory } from './_paperStore'
import { buildRowItems, partRowItems, partCodeOf, mapDailyGrade, type CoreWord, type DailyRound } from './_dailyCore'

const DEFAULT_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const DEFAULT_MODEL = 'qwen-vl-max-latest'
const MAX_IMAGE_CHARS = 8_000_000
const MAX_ITEMS = 80
const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/* 超过这个比例「看不清」→ 判照片不合格，重拍不计分（不冤枉他） */
const BAD_PHOTO_RATIO = 0.34

interface DailyPackRow {
  student_id: string
  day_key: string
  kind: string
  n: number
  words_json: string
  rounds_json: string
  phase: string
  study_at: number
  dictation_at: number | null
}

function parseJson<T>(s: string, fallback: T): T {
  try { const v = JSON.parse(s) as T; return v ?? fallback } catch { return fallback }
}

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
    if (b.kind === 'daily') return await handleDaily(env, b)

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

interface ListenSaved {
  items: GradeRow[]
  neatScore: number | null
  neatLow: boolean
}

function combineNeat(a: number | null | undefined, b: number | null | undefined): number | null {
  const xs = [a, b].filter(x => x != null) as number[]
  return xs.length ? Math.min(...xs) : null
}

async function handleDaily(env: Env, b: Record<string, unknown>) {
  const sid = String(b.studentId || '').trim()
  const day = String(b.day || '').trim()
  const roundNo = Number(b.round)
  const part = b.part === 'listen' ? 'listen' : (b.part === 'zh' ? 'zh' : null)
  if (!env.DB) return fail('未绑定 D1', 500)
  if (!ID_RE.test(sid)) return fail('studentId 不对')
  if (!DAY_RE.test(day)) return fail('日期格式不对')
  if (!Number.isInteger(roundNo) || roundNo < 0 || roundNo > 3) return fail('轮次不对')
  if (!part) return fail('缺少 part（listen = A 卷听音写 / zh = B 卷看中文写）')
  const image = typeof b.image === 'string' ? b.image : ''
  const imgErr = validateImage(image)
  if (imgErr) return fail(imgErr)

  const pack = await env.DB.prepare(
    `SELECT student_id, day_key, kind, n, words_json, rounds_json, phase, study_at, dictation_at
       FROM daily_packs WHERE student_id = ? AND day_key = ?`
  ).bind(sid, day).first<DailyPackRow>()
  if (!pack) return fail('今天还没有词包，先打开今天的练习页', 404)
  if (pack.phase !== 'dictate') return fail('先完成学习步骤，点「开始听写」之后再拍照交卷', 409)

  const words = parseJson<CoreWord[]>(pack.words_json, [])
  const rounds = parseJson<DailyRound[]>(pack.rounds_json, [])
  const round = rounds.find(r => Number(r.round) === roundNo)
  if (!round) return fail('今天没有这一轮', 404)
  if (!words.length) return fail('词包是空的', 500)
  const n = words.length
  /*
   * B 卷（看中文写）必须等 A 卷（听音写）交过才能交：先查一遍，省掉白跑一次模型，
   * 也保证页面顺序错乱/手动调接口时明确报「先交 A 卷」。
   */
  const preRow = await env.DB.prepare(
    `SELECT official_at, listen_at, listen_json FROM daily_rounds WHERE student_id = ? AND day_key = ? AND round = ?`
  ).bind(sid, day, roundNo).first<{ official_at: number | null; listen_at: number | null; listen_json: string | null }>()
  if (part === 'zh' && (!preRow || !preRow.listen_at || !preRow.listen_json)) {
    return fail('还没交 A 卷（听音写）：先把 A 卷拍照提交，再回来做 B 卷', 409)
  }

  const allRows = buildRowItems(words, round)
  const myRows = partRowItems(allRows, n, part)
  const items: GradeItem[] = myRows.map(r => ({ no: r.no, word: r.word }))
  const expectedCode = partCodeOf(round, part)

  const partLabel = part === 'listen'
    ? `这张是 A 卷（听音写）：共 ${n} 题，题号 1–${n}，纸上只有题号和横线，没有中文。`
    : `这张是 B 卷（看中文写）：共 ${n} 题，题号 ${n + 1}–${2 * n}，题号旁边印着中文，英文是手写在四线格里。`
  const dailyExtra = `\n\n${partLabel}\n`
    + `纸张上方（右上角）印着日期和「今日码：」四个大字（字母数字）。请把你从纸上看到的 4 位码写进 JSON 顶层的 "code" 字段（只写 4 位字母数字；看不清写 "?"，不要猜）。\n`
    + `只转写题号 ${items[0].no} 到 ${items[items.length - 1].no} 这些行，别的题号不要输出。\n`
    + `输出形如：{"code":"XXXX","neat":80,"items":[{"no":${items[0].no},"text":"...","legible":true,"neat":80}, ...]}`
  const r = await callVision(env, promptOf(items, dailyExtra), image)
  if (!r.ok) return fail(r.error, r.status)
  const vr = r.vr

  // 当日码核对：A 卷只认 A 码、B 卷只认 B 码 —— 拿错卷/旧纸/别人的纸直接打回重拍
  const gotCode = String(vr.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (gotCode !== expectedCode) {
    const which = part === 'listen' ? 'A 卷（听音写）' : 'B 卷（看中文写）'
    return fail(`纸角上的今日码没认出来、或者不是这张${which}的码——请把${which}整张纸四角拍全、拍正再重拍`, 422)
  }

  const grade: GradeResult = gradePaper(items, vr)
  // 照片质量闸：看不清/涂改太多 → 判照片不合格，重拍不计分（不冤枉）
  const illegible = grade.items.filter(x => !x.legible && !!x.got).length
  if (items.length && illegible / items.length > BAD_PHOTO_RATIO) {
    return fail('看不清的太多（照片糊/反光/太暗），重拍一张清晰整页的，这次不计分', 422)
  }

  const now = Date.now()
  await env.DB.prepare(
    `INSERT OR IGNORE INTO daily_rounds (student_id, day_key, round, code, attempts) VALUES (?,?,?,?,0)`
  ).bind(sid, day, roundNo, round.code).run()
  const row = await env.DB.prepare(
    `SELECT official_at, listen_at, listen_json FROM daily_rounds WHERE student_id = ? AND day_key = ? AND round = ?`
  ).bind(sid, day, roundNo).first<{ official_at: number | null; listen_at: number | null; listen_json: string | null }>()

  /* ── A 卷（听音写）：只锁结果，不公布任何对错/拼写 ── */
  if (part === 'listen') {
    if (row && row.listen_at) {
      return ok({ mode: 'daily', part: 'listen', received: true, already: true, round: roundNo, n })
    }
    const saved: ListenSaved = { items: grade.items, neatScore: grade.neatScore, neatLow: !!grade.neatLow }
    const upd = await env.DB.prepare(
      `UPDATE daily_rounds SET listen_json = ?, listen_at = ?, listen_grade_id = ?
         WHERE student_id = ? AND day_key = ? AND round = ? AND listen_at IS NULL`
    ).bind(JSON.stringify(saved), now, uid('dl_'), sid, day, roundNo).run()
    const first = ((upd.meta?.changes) || 0) > 0
    return ok({ mode: 'daily', part: 'listen', received: true, already: !first, round: roundNo, n })
  }

  /* ── B 卷（看中文写）：合并 A 卷，本轮正式判分 ── */
  if (!row || !row.listen_at || !row.listen_json) {
    return fail('还没交 A 卷（听音写）：先把 A 卷拍照提交，再回来做 B 卷', 409)
  }
  const listenSaved = parseJson<ListenSaved>(row.listen_json, { items: [], neatScore: null, neatLow: false })
  if (!Array.isArray(listenSaved.items) || !listenSaved.items.length) {
    return fail('A 卷记录不对，请重交一次 A 卷', 409)
  }
  const mergedRows = [...listenSaved.items, ...grade.items]
  const mapped = mapDailyGrade(words, round, mergedRows)
  const neatScore = combineNeat(listenSaved.neatScore, grade.neatScore)
  const neatLow = !!listenSaved.neatLow || !!grade.neatLow

  const gradeId = uid('dg_')
  const alreadyOfficial = !!row.official_at
  let official = false
  if (!alreadyOfficial) {
    const upd = await env.DB.prepare(
      `UPDATE daily_rounds SET official_at = ?, grade_id = ?, attempts = attempts + 1, official_json = ?
         WHERE student_id = ? AND day_key = ? AND round = ? AND official_at IS NULL`
    ).bind(now, gradeId, JSON.stringify(mapped.wordStatus), sid, day, roundNo).run()
    official = ((upd.meta?.changes) || 0) > 0
  }
  if (!official) {
    await env.DB.prepare(
      `UPDATE daily_rounds SET attempts = attempts + 1 WHERE student_id = ? AND day_key = ? AND round = ?`
    ).bind(sid, day, roundNo).run()
  }

  await env.DB.prepare(
    `INSERT INTO daily_grades
       (id, student_id, day_key, round, code, official, total_n, both_ok_n, listen_ok_n, zh_ok_n,
        neat_score, neat_low, penalty_total, items_json, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    gradeId, sid, day, roundNo, round.code, official ? 1 : 0, n,
    mapped.bothOkN, mapped.listenOkN, mapped.zhOkN,
    neatScore, neatLow ? 1 : 0, mapped.penaltyTotal,
    JSON.stringify({ wordStatus: mapped.wordStatus, rows: mergedRows }),
    now,
  ).run()

  let memory: { saved: boolean; savedN: number; nextDue: string; snapshot?: boolean; err?: string } =
    { saved: false, savedN: 0, nextDue: '' }
  if (official) memory = await persistDailyMemory(env, sid, day, mapped.wordStatus, now)

  const { results: rr } = await env.DB.prepare(
    `SELECT round, official_at FROM daily_rounds WHERE student_id = ? AND day_key = ?`
  ).bind(sid, day).all<{ round: number; official_at: number | null }>()
  const doneRounds = (rr || []).filter(x => x.official_at).length

  return ok({
    mode: 'daily', part: 'zh',
    day, round: roundNo, code: round.code,
    official, alreadyOfficial,
    n,
    bothOkN: mapped.bothOkN, listenOkN: mapped.listenOkN, zhOkN: mapped.zhOkN,
    score: n ? Math.round((mapped.bothOkN / n) * 100) : 0,
    neatScore, neatLow,
    penaltyTotal: mapped.penaltyTotal,
    wordStatus: mapped.wordStatus,
    penalties: mapped.penalties,
    saved: memory.saved, savedN: memory.savedN, nextDue: memory.nextDue || '',
    saveErr: memory.err || '',
    complete: rounds.length > 0 && doneRounds >= rounds.length,
    doneRounds, totalRounds: rounds.length,
  })
}

export const onRequestOptions: PagesFunction = async () => preflight()
