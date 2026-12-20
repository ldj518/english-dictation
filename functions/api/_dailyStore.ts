/**
 * 每日听写落库（2026-12-20 改）：
 *   attempt 0（正式遍）自判提交 / 家长改判时，把逐词结果写进
 *   word_state → progress_snapshots.wordState + spellMiss → 明天占位先考。
 *
 * 「重算」原则：家长改判（对↔错）不是加减 delta，而是用**判分前快照**
 * （daily_attempts.prev_states_json）+ 最终对错重算一遍，对/错翻转都从同一个
 * 起点算，不会越改越离谱。
 *
 * 加练 attempt>0 不写 word_state（只留在 daily_attempts.self_json / audit_json；
 * 加练写错的词由次日建包时读前一天 attempts 带进 carry）。
 */
import { type Env } from './_utils'
import type { DailyWordStatus } from './_dailyCore'

export interface StateSnap {
  s: number
  due: string | null
  lapses: number
  streak: number
  master: number
  ok: number
  n: number
  rt: string | null
}

export interface ApplyOut {
  saved: boolean
  savedN: number
  nextDue: string
  snapshot?: boolean
  err?: string
}

function addDays(day: string, k: number): string {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + k)
  return d.toISOString().slice(0, 10)
}

const DEFAULT_SNAP: StateSnap = { s: 1, due: null, lapses: 0, streak: 0, master: 0, ok: 0, n: 0, rt: null }

/**
 * 判分前把当天这些词的 word_state 原样读出来存进 attempt（改判重算用）。
 *
 * 2026-12-20 修：**每个词都要有一份**（新词给默认快照），不能只放已存在的词 ——
 * 全是新词时存下来是 "{}"，家长改判时分不清「判前确实是空」还是「没存」，
 * 回落去读判分后的状态当起点，错→对 flip 时 lapses 会多 1。
 */
export async function readPrevStates(env: Env, sid: string, words: string[]): Promise<Record<string, StateSnap>> {
  const out: Record<string, StateSnap> = {}
  if (!env.DB || !words.length) return out
  const { results } = await env.DB.prepare(
    `SELECT word, s, due_day, lapses, streak, master, ok_n, all_n, rt FROM word_state WHERE student_id = ?`
  ).bind(sid).all<{
    word: string; s: number; due_day: string | null; lapses: number; streak: number
    master: number; ok_n: number; all_n: number; rt: string | null
  }>()
  const byW = new Map<string, StateSnap>()
  for (const r of (results || [])) {
    byW.set(r.word, {
      s: Number(r.s) || 0,
      due: r.due_day || null,
      lapses: Number(r.lapses) || 0,
      streak: Number(r.streak) || 0,
      master: Number(r.master) || 0,
      ok: Number(r.ok_n) || 0,
      n: Number(r.all_n) || 0,
      rt: r.rt || null,
    })
  }
  for (const w of words) out[w] = byW.get(w) ? { ...byW.get(w)! } : { ...DEFAULT_SNAP }
  return out
}

/**
 * 用 prevStates（缺省则按「新词」默认值） + wordStatus 重算并写入 word_state、paper_misses、快照。
 * 幂等：同一份 prev + 同一份 wordStatus 重复调用结果一样。
 */
export async function applyDailyResult(
  env: Env,
  sid: string,
  day: string,
  wordStatus: DailyWordStatus[],
  prevStates: Record<string, StateSnap>,
  now: number,
): Promise<ApplyOut> {
  const nextDay = addDays(day, 1)
  const dueOk = addDays(day, 3)
  const wrong = wordStatus.filter(x => !x.bothOk)
  if (!env.DB || !sid || !wordStatus.length) {
    return { saved: false, savedN: 0, nextDue: nextDay, err: '参数不对 / 未绑定 D1' }
  }
  try {
    const stmts: D1PreparedStatement[] = []
    const missStmts: D1PreparedStatement[] = []
    for (const st of wordStatus) {
      const p: StateSnap = prevStates[st.word] || DEFAULT_SNAP
      const next = st.bothOk
        ? {
            s: Math.min(60, Math.max(p.s, 8)),
            due: dueOk,
            lapses: p.lapses,
            streak: p.streak + 1,
            master: p.master,
            ok: p.ok + 1,
            n: p.n + 1,
          }
        : {
            s: 1, due: nextDay, lapses: p.lapses + 1, streak: 0, master: 0, ok: p.ok, n: p.n + 1,
          }
      stmts.push(env.DB.prepare(
        `INSERT INTO word_state
           (student_id, word, s, due_day, lapses, streak, master, ok_n, all_n, rt, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(student_id, word) DO UPDATE SET
           s = excluded.s, due_day = excluded.due_day, lapses = excluded.lapses,
           streak = excluded.streak, master = excluded.master,
           ok_n = excluded.ok_n, all_n = excluded.all_n,
           rt = COALESCE(excluded.rt, word_state.rt), updated_at = excluded.updated_at`
      ).bind(sid, st.word, next.s, next.due, next.lapses, next.streak, next.master, next.ok, next.n, p.rt || null, now))
      if (!st.bothOk) {
        missStmts.push(env.DB.prepare(
          `INSERT INTO paper_misses (student_id, day_key, word, got, reason, times, created_at)
           VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(student_id, day_key, word) DO UPDATE SET
             got = excluded.got, reason = excluded.reason, times = excluded.times, created_at = excluded.created_at`
        ).bind(sid, day, st.word, '自判/核对判错', st.reason || '', st.penalty || 0, now))
      }
    }
    for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80))
    for (let i = 0; i < missStmts.length; i += 80) await env.DB.batch(missStmts.slice(i, i + 80))

    /* 进度快照：SPA 按 at 取新；同样用 prev + 结果重算，双向都过删 spellMiss、错的写 spellMiss=day */
    let snapshot = false
    for (let attempt = 0; attempt < 2; attempt++) {
      const row = await env.DB.prepare(
        `SELECT data, updated_at FROM progress_snapshots WHERE student_id = ?`
      ).bind(sid).first<{ data: string; updated_at: number }>()
      if (!row) break
      let data: Record<string, unknown>
      try {
        const parsed = JSON.parse(row.data) as unknown
        if (!parsed || typeof parsed !== 'object') break
        data = parsed as Record<string, unknown>
      } catch { break }
      const wordState = (data.wordState && typeof data.wordState === 'object'
        ? data.wordState : {}) as Record<string, Record<string, unknown>>
      const spellMiss = (data.spellMiss && typeof data.spellMiss === 'object'
        ? data.spellMiss : {}) as Record<string, string>
      for (const st of wordStatus) {
        const cur = (wordState[st.word] && typeof wordState[st.word] === 'object'
          ? wordState[st.word] : {}) as Record<string, unknown>
        const p: StateSnap = prevStates[st.word] || DEFAULT_SNAP
        if (st.bothOk) {
          wordState[st.word] = {
            ...cur,
            S: Math.min(60, Math.max(p.s, 8)),
            due: dueOk,
            lapses: p.lapses,
            streak: p.streak + 1,
            master: p.master,
            at: now,
            ok: p.ok + 1,
            n: p.n + 1,
            d: day,
          }
          delete spellMiss[st.word]
        } else {
          const next: Record<string, unknown> = {
            ...cur,
            S: 1,
            due: nextDay,
            lapses: p.lapses + 1,
            streak: 0,
            master: 0,
            ss: 0,
            at: now,
            ok: p.ok,
            n: p.n + 1,
            d: day,
          }
          delete next.watch
          wordState[st.word] = next
          spellMiss[st.word] = day
        }
      }
      data.wordState = wordState
      data.spellMiss = spellMiss
      const r = await env.DB.prepare(
        `UPDATE progress_snapshots SET data = ?, updated_at = ? WHERE student_id = ? AND updated_at = ?`
      ).bind(JSON.stringify(data), now, sid, row.updated_at).run()
      if ((r.meta?.changes || 0) > 0) { snapshot = true; break }
    }
    return { saved: true, savedN: wrong.length, nextDue: nextDay, snapshot }
  } catch (e) {
    return { saved: false, savedN: 0, nextDue: nextDay, err: (e as Error).message.slice(0, 160) }
  }
}
