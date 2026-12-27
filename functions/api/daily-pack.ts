/**
 * /api/daily-pack —— 每日 5/10 词包（2026-12-19 建；2026-12-20 改成一遍制）。
 *
 * GET  ?studentId=p1&day=YYYY-MM-DD（缺省今天，北京日）
 *      → 冻结当天词包（words + review 认读区）+ 当前这一遍（cur）：
 *        题序（study/listen/zh）、A/B 码、进度（study→dictate→done）、是否已交 A/B 照片、自判结果。
 * POST { action: 'start-dictation', studentId, day }
 *      → 学习步至少停留 n 分钟（5/10 词）才允许进入听写；phase study → dictate。
 * POST { action: 'restart', studentId, day }
 *      → 「换顺序再练一遍」：
 *          · 当前这一遍还没判（study/dictate）→ 放弃重来：同 attempt 重洗 题序/码/学习时间；
 *          · 当前这一遍已判（done）→ 开下一遍（attempt+1），最多加练 2 遍（attempt 1、2）。
 *          · attempt 0 是正式遍（只认这一遍）；加练不计分，不改 word_state。
 */
import { type Env, ok, fail, preflight, dayKey } from './_utils'
import { WORD_META } from './_wordData'
import {
  pickDailyWords, pickReviewWords, pickWeekendPractice, isWeekendDay, prevDayOf, makeAttemptOrder,
  DAILY_N_WEEKDAY, DAILY_N_WEEKEND, DAILY_MAX_ATTEMPTS,
  type CoreWord, type CoreState, type AttemptSpec, type ReviewWord, type WeekendPractice,
} from './_dailyCore'

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

const META: Record<string, Omit<CoreWord, 'word'>> = (() => {
  const out: Record<string, Omit<CoreWord, 'word'>> = {}
  for (const [w, m] of Object.entries(WORD_META)) {
    out[w] = {
      cn: m.cn, unit: m.u, sy: m.sy,
      ...(m.f ? { f: m.f } : {}),
      ...(m.ex ? { ex: m.ex } : {}),
      ...(m.exc ? { exc: m.exc } : {}),
    }
  }
  return out
})()

interface PackRow {
  student_id: string
  day_key: string
  kind: string
  n: number
  words_json: string
  review_json?: string | null
  created_at: number
  updated_at: number
}

interface AttemptRow {
  student_id: string
  day_key: string
  attempt: number
  code: string
  zh_code: string
  study_order_json: string
  listen_json: string
  zh_json: string
  phase: string
  study_at: number
  read_at: number | null
  photo_a_key: string | null
  photo_b_key: string | null
  a_at: number | null
  b_at: number | null
  self_json: string | null
  self_at: number | null
  prev_states_json: string | null
  official_at: number | null
  audit_json: string | null
  audit_at: number | null
  audit_by: string | null
  audit_changed: number | null
  created_at: number
  updated_at: number
}

function parseJson<T>(s: string, fallback: T): T {
  try { const v = JSON.parse(s) as T; return v ?? fallback } catch { return fallback }
}

/**
 * daily_packs.review_json 一列两用（不新增迁移）：
 *   · 平日：数组 [ReviewWord, ...] = 不考的认读区 8 词；
 *   · 周末：{ version:1, rework:[...], phrases:[...] } = 练习纸底部的加练区。
 * 上线前已经生成的周末词包是 []，由 ensureWeekendPractice 懒补一次。
 */
function parseReviewPayload(raw: string | null | undefined): { review: ReviewWord[]; practice: WeekendPractice | null } {
  const v = parseJson<unknown>(raw || '', [])
  if (Array.isArray(v)) return { review: v as ReviewWord[], practice: null }
  if (v && typeof v === 'object' && (v as { version?: unknown }).version === 1) {
    const o = v as { rework?: unknown; phrases?: unknown }
    return {
      review: [],
      practice: {
        version: 1,
        rework: Array.isArray(o.rework) ? o.rework as ReviewWord[] : [],
        phrases: Array.isArray(o.phrases) ? o.phrases as ReviewWord[] : [],
      },
    }
  }
  return { review: [], practice: null }
}

async function readPack(env: Env, sid: string, day: string): Promise<PackRow | null> {
  return await env.DB.prepare(
    `SELECT student_id, day_key, kind, n, words_json, review_json, created_at, updated_at
       FROM daily_packs WHERE student_id = ? AND day_key = ?`
  ).bind(sid, day).first<PackRow>()
}

async function readAttempts(env: Env, sid: string, day: string): Promise<AttemptRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM daily_attempts WHERE student_id = ? AND day_key = ? ORDER BY attempt ASC`
  ).bind(sid, day).all<AttemptRow>()
  return results || []
}

/** 云端 word_state 摘要（平日选词、周末回炉共用） */
async function readWordState(env: Env, sid: string): Promise<Record<string, CoreState>> {
  const { results: stRows } = await env.DB.prepare(
    `SELECT word, s, due_day, lapses, master FROM word_state WHERE student_id = ?`
  ).bind(sid).all<{ word: string; s: number; due_day: string | null; lapses: number; master: number }>()
  const state: Record<string, CoreState> = {}
  for (const r of (stRows || [])) {
    state[r.word] = { S: Number(r.s) || 0, due: r.due_day || '', lapses: Number(r.lapses) || 0, master: Number(r.master) || 0 }
  }
  return state
}

function specOf(a: AttemptRow): AttemptSpec {
  return {
    code: a.code,
    zhCode: a.zh_code,
    study: parseJson<number[]>(a.study_order_json, []),
    listen: parseJson<number[]>(a.listen_json, []),
    zh: parseJson<number[]>(a.zh_json, []),
  }
}

async function insertAttempt(
  env: Env, sid: string, day: string, n: number, attempt: number,
  prev: AttemptSpec | null, now: number,
): Promise<void> {
  const s = makeAttemptOrder(n, prev)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO daily_attempts
       (student_id, day_key, attempt, code, zh_code, study_order_json, listen_json, zh_json,
        phase, study_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    sid, day, attempt, s.code, s.zhCode,
    JSON.stringify(s.study), JSON.stringify(s.listen), JSON.stringify(s.zh),
    'study', now, now, now,
  ).run()
}

async function createPack(env: Env, sid: string, day: string, now: number): Promise<PackRow> {
  const weekend = isWeekendDay(day)
  const n = weekend ? DAILY_N_WEEKEND : DAILY_N_WEEKDAY
  const kind = weekend ? 'weekend' : 'weekday'

  // 读 word_state 摘要
  const state = await readWordState(env, sid)

  /*
   * 昨天：
   *  · 正式遍（attempt 0）没自判提交 → 整批词今天先补回来（没交照片不算完成）；
   *  · 交了 → 把昨天正式遍 + 加练里写错的词排在今天最前（加练错的也进错词优先）。
   */
  let extraCarry: string[] = []
  const prevDay = prevDayOf(day)
  const prev = await readPack(env, sid, prevDay)
  if (prev) {
    const prevWords = parseJson<CoreWord[]>(prev.words_json, [])
    const pa = await readAttempts(env, sid, prevDay)
    const official = pa.find(a => a.attempt === 0)
    const done = !!(official && official.self_at)
    if (!done) {
      extraCarry = prevWords.map(w => w.word)
    } else {
      const wrong: string[] = []
      for (const a of pa) {
        const fin = parseJson<{ wordStatus?: { word: string; bothOk: boolean }[] }>(
          a.audit_json || a.self_json || '', { wordStatus: [] },
        )
        for (const ws of (fin.wordStatus || [])) {
          if (!ws.bothOk && !wrong.includes(ws.word)) wrong.push(ws.word)
        }
      }
      extraCarry = wrong
    }
  }

  const words = pickDailyWords(META, state, day, weekend, extraCarry)
  // 工作日 5 词：认读区 8 词（只认读、不考、不判分）；周末换成练习纸底部的加练区（也不计分）
  const review: ReviewWord[] = weekend ? [] : pickReviewWords(META, state, words.map(w => w.word), day, 8)
  const weekendPractice = weekend ? pickWeekendPractice(META, state, words.map(w => w.word), day) : null
  const reviewJson = JSON.stringify(weekendPractice || review)

  try {
    await env.DB.prepare(
      `INSERT INTO daily_packs
         (student_id, day_key, kind, n, words_json, rounds_json, phase, study_at, dictation_at, created_at, updated_at, review_json)
       VALUES (?,?,?,?,?,?,?,?,NULL,?,?,?)`
    ).bind(sid, day, kind, words.length, JSON.stringify(words), '[]', 'study', now, now, now, reviewJson).run()
  } catch {
    // 并发：别人先建好了 → 直接读
  }
  const row = await readPack(env, sid, day)
  if (!row) throw new Error('词包创建失败')
  const es = await readAttempts(env, sid, day)
  if (!es.length) await insertAttempt(env, sid, day, Number(row.n), 0, null, now)
  return row
}

/**
 * 给上线前已冻结、review_json 还是 [] 的旧周末词包懒补一次加练区。
 * 只增不计分的练习内容，不动 words / 题序 / 照片 / 成绩；补完即冻结，之后刷新不变。
 */
async function ensureWeekendPractice(env: Env, pack: PackRow): Promise<PackRow> {
  if (pack.kind !== 'weekend') return pack
  if (parseReviewPayload(pack.review_json).practice) return pack
  try {
    const words = parseJson<CoreWord[]>(pack.words_json, [])
    const state = await readWordState(env, pack.student_id)
    const practice = pickWeekendPractice(META, state, words.map(w => w.word), pack.day_key)
    const json = JSON.stringify(practice)
    try {
      await env.DB.prepare(
        `UPDATE daily_packs SET review_json = ?, updated_at = ? WHERE student_id = ? AND day_key = ?`
      ).bind(json, Date.now(), pack.student_id, pack.day_key).run()
    } catch { /* 写不回也不挡打印：本次先用内存里的加练区 */ }
    return { ...pack, review_json: json }
  } catch {
    return pack
  }
}

function viewOf(pack: PackRow, attempts: AttemptRow[]) {
  const words = parseJson<CoreWord[]>(pack.words_json, [])
  const { review, practice } = parseReviewPayload(pack.review_json)
  const n = Number(pack.n)
  const latest = attempts[attempts.length - 1] || null
  const a0 = attempts.find(a => a.attempt === 0)
  const cur = latest ? {
    attempt: latest.attempt,
    code: latest.code,
    zhCode: latest.zh_code,
    study: parseJson<number[]>(latest.study_order_json, []),
    listen: parseJson<number[]>(latest.listen_json, []),
    zh: parseJson<number[]>(latest.zh_json, []),
    phase: latest.phase,
    studyAt: latest.study_at,
    hasA: !!latest.photo_a_key,
    hasB: !!latest.photo_b_key,
    self: parseJson<unknown>(latest.self_json || '', null),
    selfAt: latest.self_at || null,
    official: !!latest.official_at,
    audit: parseJson<unknown>(latest.audit_json || '', null),
    auditAt: latest.audit_at || null,
  } : null
  return {
    studentId: pack.student_id,
    day: pack.day_key,
    kind: pack.kind,
    weekend: pack.kind === 'weekend',
    n,
    words,
    review,
    rework: practice ? practice.rework : [],
    phrases: practice ? practice.phrases : [],
    cur,
    attempts: attempts.map(a => ({
      attempt: a.attempt, code: a.code, zhCode: a.zh_code, phase: a.phase,
      hasA: !!a.photo_a_key, hasB: !!a.photo_b_key,
      selfAt: a.self_at || null, official: !!a.official_at,
      auditAt: a.audit_at || null, auditChanged: Number(a.audit_changed) || 0,
    })),
    curAttempt: latest ? Number(latest.attempt) : 0,
    officialDone: !!(a0 && a0.official_at),
    complete: !!(a0 && a0.self_at),
    maxAttempts: DAILY_MAX_ATTEMPTS,
    minStudyMs: n * 60_000,
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1', 500)
    const u = new URL(request.url)
    const sid = (u.searchParams.get('studentId') || '').trim()
    if (!ID_RE.test(sid)) return fail('studentId 不对')
    const day = (u.searchParams.get('day') || dayKey()).trim()
    if (!DAY_RE.test(day)) return fail('日期格式不对')
    const now = Date.now()
    let pack = await readPack(env, sid, day)
    if (!pack) pack = await createPack(env, sid, day, now)
    pack = await ensureWeekendPractice(env, pack)
    let attempts = await readAttempts(env, sid, day)
    if (!attempts.length) {
      await insertAttempt(env, sid, day, Number(pack.n), 0, null, now)
      attempts = await readAttempts(env, sid, day)
    }
    return ok(viewOf(pack, attempts))
  } catch (e) {
    return fail('读取今日词包失败: ' + (e as Error).message, 500)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1', 500)
    const b = await request.json() as { action?: string; studentId?: string; day?: string }
    const sid = String(b.studentId || '').trim()
    if (!ID_RE.test(sid)) return fail('studentId 不对')
    const day = String(b.day || dayKey()).trim()
    if (!DAY_RE.test(day)) return fail('日期格式不对')
    const now = Date.now()

    let pack = await readPack(env, sid, day)
    if (!pack) pack = await createPack(env, sid, day, now)
    pack = await ensureWeekendPractice(env, pack)
    const attempts = await readAttempts(env, sid, day)
    const latest = attempts[attempts.length - 1] || null
    if (!latest) {
      await insertAttempt(env, sid, day, Number(pack.n), 0, null, now)
      const again = await readAttempts(env, sid, day)
      return ok(viewOf(pack, again))
    }
    const n = Number(pack.n)

    if (b.action === 'start-dictation') {
      if (latest.phase === 'dictate') {
        return ok({ started: true, phase: 'dictate', dictationAt: latest.read_at || now })
      }
      if (latest.phase === 'done') {
        return fail('这一遍已经判完了；想再练一遍点「换顺序再练一遍」', 409)
      }
      const needMs = n * 60_000
      const elapsed = now - Number(latest.study_at)
      if (elapsed < needMs) {
        return ok({ started: false, phase: 'study', waitMs: needMs - elapsed, needMs })
      }
      await env.DB.prepare(
        `UPDATE daily_attempts SET phase = 'dictate', read_at = ?, updated_at = ?
           WHERE student_id = ? AND day_key = ? AND attempt = ?`
      ).bind(now, now, sid, day, latest.attempt).run()
      return ok({ started: true, phase: 'dictate', dictationAt: now })
    }

    if (b.action === 'restart') {
      if (latest.phase !== 'done') {
        /* 这一遍还没判：放弃当前进度，同一 attempt 重洗题序/码，学习时间从头计 */
        const spec = makeAttemptOrder(n, specOf(latest))
        await env.DB.prepare(
          `UPDATE daily_attempts SET
             code = ?, zh_code = ?, study_order_json = ?, listen_json = ?, zh_json = ?,
             phase = 'study', study_at = ?, read_at = NULL,
             photo_a_key = NULL, photo_b_key = NULL, a_at = NULL, b_at = NULL,
             self_json = NULL, self_at = NULL, prev_states_json = NULL,
             audit_json = NULL, audit_at = NULL, audit_by = NULL, audit_changed = 0,
             updated_at = ?
           WHERE student_id = ? AND day_key = ? AND attempt = ?`
        ).bind(
          spec.code, spec.zhCode, JSON.stringify(spec.study), JSON.stringify(spec.listen), JSON.stringify(spec.zh),
          now, now, sid, day, latest.attempt,
        ).run()
      } else {
        const next = Number(latest.attempt) + 1
        if (next > DAILY_MAX_ATTEMPTS) {
          return fail(`今天加练次数用完了（最多加练 ${DAILY_MAX_ATTEMPTS} 遍），明天再练`, 409)
        }
        await insertAttempt(env, sid, day, n, next, specOf(latest), now)
      }
      const fresh = await readAttempts(env, sid, day)
      return ok(viewOf(pack, fresh))
    }

    return fail('未知 action')
  } catch (e) {
    return fail('操作失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
