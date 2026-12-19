/**
 * /api/daily-pack —— 每日 5/10 词包（2026-12-19）。
 *
 * GET  ?studentId=p1&day=YYYY-MM-DD（缺省今天，北京日）
 *      → 冻结当天词包：words + 每轮 code/听音顺序/看中文顺序 + phase + 各轮是否交卷
 * POST { action: 'start-dictation', studentId, day }
 *      → 学习步至少停留 n 分钟（5 词 5 分钟 / 10 词 10 分钟）才允许进入听写；
 *        进入后 phase=dictate（页面把词表锁住，不再显示英文），防「看一眼再写」。
 *
 * 词包规则见 _dailyCore.ts（错词占位 → 周末旧词回炉 → 当前 U6 新词 → 弱词兜底）。
 */
import { type Env, ok, fail, preflight, dayKey } from './_utils'
import { WORD_META } from './_wordData'
import {
  pickDailyWords, isWeekendDay, makeRounds, prevDayOf, zhCodeOf, DAILY_N_WEEKDAY, DAILY_N_WEEKEND,
  type CoreWord, type DailyRound,
} from './_dailyCore'

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/

/** _wordData 里字段是压缩过的 u/cn/sy，这里转成 CoreWord 的 unit 形态 */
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
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

interface PackRow {
  student_id: string
  day_key: string
  kind: string
  n: number
  words_json: string
  rounds_json: string
  phase: string
  study_at: number
  dictation_at: number | null
  created_at: number
  updated_at: number
}

interface RoundRow {
  round: number
  code: string
  official_at: number | null
  listen_at: number | null
  grade_id: string | null
  attempts: number
}

function parseJson<T>(s: string, fallback: T): T {
  try { const v = JSON.parse(s) as T; return v ?? fallback } catch { return fallback }
}

async function readPack(env: Env, sid: string, day: string): Promise<PackRow | null> {
  return await env.DB.prepare(
    `SELECT student_id, day_key, kind, n, words_json, rounds_json, phase, study_at, dictation_at, created_at, updated_at
       FROM daily_packs WHERE student_id = ? AND day_key = ?`
  ).bind(sid, day).first<PackRow>()
}

async function readRounds(env: Env, sid: string, day: string): Promise<Map<number, RoundRow>> {
  const { results } = await env.DB.prepare(
    `SELECT round, code, official_at, listen_at, grade_id, attempts FROM daily_rounds WHERE student_id = ? AND day_key = ?`
  ).bind(sid, day).all<RoundRow>()
  const m = new Map<number, RoundRow>()
  for (const r of (results || [])) m.set(Number(r.round), r)
  return m
}

async function createPack(env: Env, sid: string, day: string, now: number): Promise<PackRow> {
  const weekend = isWeekendDay(day)
  const n = weekend ? DAILY_N_WEEKEND : DAILY_N_WEEKDAY
  const kind = weekend ? 'weekend' : 'weekday'

  // 读 word_state 摘要
  const { results: stRows } = await env.DB.prepare(
    `SELECT word, s, due_day, lapses, master FROM word_state WHERE student_id = ?`
  ).bind(sid).all<{ word: string; s: number; due_day: string | null; lapses: number; master: number }>()
  const state: Record<string, { S: number; due: string; lapses: number; master: number }> = {}
  for (const r of (stRows || [])) {
    state[r.word] = { S: Number(r.s) || 0, due: r.due_day || '', lapses: Number(r.lapses) || 0, master: Number(r.master) || 0 }
  }

  // 昨天没交卷的词：今天原样先补回来（「没交照片不算完成」）
  let extraCarry: string[] = []
  const prevDay = prevDayOf(day)
  const prev = await readPack(env, sid, prevDay)
  if (prev) {
    const prevRounds = parseJson<DailyRound[]>(prev.rounds_json, [])
    const prevRows = await readRounds(env, sid, prevDay)
    const unfinished = prevRounds.some(r => !prevRows.get(r.round)?.official_at)
    if (unfinished) {
      const pw = parseJson<CoreWord[]>(prev.words_json, [])
      extraCarry = pw.map(w => w.word)
    }
  }

  const words = pickDailyWords(META, state, day, weekend, extraCarry)
  const rounds = makeRounds(words.length, weekend)

  try {
    await env.DB.prepare(
      `INSERT INTO daily_packs
         (student_id, day_key, kind, n, words_json, rounds_json, phase, study_at, dictation_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,NULL,?,?)`
    ).bind(sid, day, kind, words.length, JSON.stringify(words), JSON.stringify(rounds), 'study', now, now, now).run()
  } catch {
    // 并发：别人先建好了 → 直接读
    const again = await readPack(env, sid, day)
    if (again) return again
  }
  const row = await readPack(env, sid, day)
  if (!row) throw new Error('词包创建失败')
  return row
}

function viewOf(pack: PackRow, roundRows: Map<number, RoundRow>) {
  const words = parseJson<CoreWord[]>(pack.words_json, [])
  const rounds = parseJson<DailyRound[]>(pack.rounds_json, [])
  const n = pack.n
  const roundsOut = rounds.map(r => {
    const rr = roundRows.get(r.round)
    return {
      round: r.round,
      code: r.code,
      zhCode: zhCodeOf(r),
      listen: r.listen,
      zh: r.zh,
      // A 卷（听音写）是否已交：已交 → 刷新后直接从 B 卷接着做
      listenIn: !!rr?.listen_at,
      official: !!rr?.official_at,
      officialAt: rr?.official_at || null,
      attempts: rr?.attempts || 0,
    }
  })
  const totalRounds = roundsOut.length
  const doneRounds = roundsOut.filter(r => r.official).length
  return {
    studentId: pack.student_id,
    day: pack.day_key,
    kind: pack.kind,
    weekend: pack.kind === 'weekend',
    n,
    words,
    rounds: roundsOut,
    phase: pack.phase,
    studyAt: pack.study_at,
    dictationAt: pack.dictation_at || null,
    minStudyMs: n * 60_000,
    complete: totalRounds > 0 && doneRounds === totalRounds,
    doneRounds,
    totalRounds,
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
    const rr = await readRounds(env, sid, day)
    return ok(viewOf(pack, rr))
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
    if (b.action !== 'start-dictation') return fail('未知 action')
    const now = Date.now()
    let pack = await readPack(env, sid, day)
    if (!pack) pack = await createPack(env, sid, day, now)
    if (pack.phase === 'dictate') {
      return ok({ started: true, phase: 'dictate', dictationAt: pack.dictation_at || now })
    }
    const needMs = pack.n * 60_000
    const elapsed = now - pack.study_at
    if (elapsed < needMs) {
      const waitMs = needMs - elapsed
      return ok({ started: false, phase: 'study', waitMs, needMs })
    }
    await env.DB.prepare(
      `UPDATE daily_packs SET phase = 'dictate', dictation_at = ?, updated_at = ? WHERE student_id = ? AND day_key = ?`
    ).bind(now, now, sid, day).run()
    return ok({ started: true, phase: 'dictate', dictationAt: now })
  } catch (e) {
    return fail('开始听写失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
