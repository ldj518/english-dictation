/**
 * 拍照判题落库（2026-12-19）：判完一次写三处——
 *   1. paper_grades  每次判卷一行（分数 / 工整分 / 罚写 / 错词明细）——家长以后可查
 *   2. paper_misses  错词明细（同一天同一词只留一行，重拍不重复计数）
 *   3. word_state + progress_snapshots.wordState：错词标「明天到期、S=1、lapses+1、
 *      ss=0、d=今天」，并写进 spellMiss → 第二天起排课「昨天碰过」与错词优先，
 *      孩子第二天一进 /today 就会先考这些写错的词（跨设备靠快照合并）
 *
 * 注意：
 *  - 同一天同一词重复判（重拍）不重复累加 lapses/n。
 *  - 快照是 read-modify-write，用 updated_at 作乐观锁；撞上客户端正在推就重读一次。
 *  - 表未建 / 没有快照行 / 没绑定 DB 时不阻断判题，返回 saved:false。
 */
import { type Env, dayKey, uid } from './_utils'
import type { GradeResult } from './_gradeCore'
import type { DailyWordStatus } from './_dailyCore'

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/

/** 北京时间明天 yyyy-mm-dd */
export function bjTomorrow(ts: number): string {
  return new Date(ts + 8 * 3600_000 + 86_400_000).toISOString().slice(0, 10)
}

export interface PersistOut {
  saved: boolean
  /** 今天新记进错词本的词数（同一词重拍不重复算） */
  savedN: number
  /** 下次到期的北京日 */
  nextDue: string
  /** 是否更新到了进度快照（跨设备靠它） */
  snapshot?: boolean
  err?: string
}

export async function persistPaperGrade(
  env: Env,
  studentId: string,
  grade: GradeResult,
  now: number,
): Promise<PersistOut> {
  const sid = String(studentId || '').trim()
  const today = dayKey(now)
  const tomorrow = bjTomorrow(now)
  const wrong = grade.items.filter(x => !x.ok)
  if (!env.DB) return { saved: false, savedN: 0, nextDue: tomorrow, err: '未绑定 D1' }
  if (!ID_RE.test(sid)) return { saved: false, savedN: 0, nextDue: tomorrow, err: 'studentId 不对' }

  try {
    /* 1. 每次判卷留档 */
    await env.DB.prepare(
      `INSERT INTO paper_grades
         (id, student_id, day_key, source, total, right_n, score, neat_score, neat_low,
          penalty_total, wrong_n, wrong_json, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      uid('pg_'), sid, today, 'u6', grade.total, grade.rightN, grade.score,
      grade.neatScore, grade.neatLow ? 1 : 0, grade.penaltyTotal, wrong.length,
      JSON.stringify(wrong.map(x => ({ no: x.no, word: x.word, got: x.got, penalty: x.penalty, reason: x.reason }))),
      now,
    ).run()

    /* 2. 今天已经记过的错词（重拍不重复累加） */
    const { results: existing } = await env.DB.prepare(
      `SELECT word FROM paper_misses WHERE student_id = ? AND day_key = ?`
    ).bind(sid, today).all<{ word: string }>()
    const seen = new Set((existing || []).map(r => r.word))
    const fresh = wrong.filter(w => !seen.has(w.word))

    /* 3. 错词明细：同天同词覆盖成最新一次的转写与罚写 */
    for (let i = 0; i < wrong.length; i += 80) {
      const batch = wrong.slice(i, i + 80).map(w => env.DB.prepare(
        `INSERT INTO paper_misses (student_id, day_key, word, got, reason, times, created_at)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(student_id, day_key, word) DO UPDATE SET
           got = excluded.got, reason = excluded.reason,
           times = excluded.times, created_at = excluded.created_at`
      ).bind(sid, today, w.word, w.got || '', w.reason || '', w.penalty || 0, now))
      if (batch.length) await env.DB.batch(batch)
    }

    /* 4. word_state：错词标明天到期、S 归 1、连击清零 */
    if (fresh.length) {
      for (let i = 0; i < fresh.length; i += 80) {
        const batch = fresh.slice(i, i + 80).map(w => env.DB.prepare(
          `INSERT INTO word_state
             (student_id, word, s, due_day, lapses, streak, master, ok_n, all_n, rt, updated_at)
           VALUES (?,?,1,?,1,0,0,0,1,NULL,?)
           ON CONFLICT(student_id, word) DO UPDATE SET
             s = 1,
             due_day = excluded.due_day,
             lapses = COALESCE(word_state.lapses, 0) + 1,
             streak = 0,
             master = 0,
             all_n = COALESCE(word_state.all_n, 0) + 1,
             updated_at = excluded.updated_at`
        ).bind(sid, w.word, tomorrow, now))
        if (batch.length) await env.DB.batch(batch)
      }
    }

    /* 5. 进度快照：客户端排课读这里（合并时按 at 取新，所以用 now） */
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

      for (const w of wrong) {
        const prev = (wordState[w.word] && typeof wordState[w.word] === 'object'
          ? wordState[w.word] : {}) as Record<string, unknown>
        // 今天已经判过一次（重拍/复核）：不重复累加 lapses 与 n
        const already = prev.d === today && prev.due === tomorrow
        const next: Record<string, unknown> = {
          ...prev,
          S: 1,
          due: tomorrow,
          lapses: (Number(prev.lapses) || 0) + (already ? 0 : 1),
          streak: 0,
          master: 0,
          at: now,
          ok: Math.max(0, Number(prev.ok) || 0),
          n: Math.max(0, Number(prev.n) || 0) + (already ? 0 : 1),
          ss: 0,
          d: today,
        }
        delete next.watch
        wordState[w.word] = next
        spellMiss[w.word] = today
      }
      data.wordState = wordState
      data.spellMiss = spellMiss

      const r = await env.DB.prepare(
        `UPDATE progress_snapshots SET data = ?, updated_at = ? WHERE student_id = ? AND updated_at = ?`
      ).bind(JSON.stringify(data), now, sid, row.updated_at).run()
      if ((r.meta?.changes || 0) > 0) { snapshot = true; break }
    }

    return { saved: true, savedN: fresh.length, nextDue: tomorrow, snapshot }
  } catch (e) {
    return { saved: false, savedN: 0, nextDue: tomorrow, err: (e as Error).message.slice(0, 160) }
  }
}


/* ── 每日词包：正式交卷后写所有词（双向都过才算对；错的明天占位）── */
export interface DailyMemoryOut {
  saved: boolean
  savedN: number
  nextDue: string
  snapshot?: boolean
  err?: string
}

export async function persistDailyMemory(
  env: Env,
  studentId: string,
  day: string,
  wordStatus: DailyWordStatus[],
  now: number,
): Promise<DailyMemoryOut> {
  const sid = String(studentId || '').trim()
  const nextDay = (() => {
    const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)
    return d.toISOString().slice(0, 10)
  })()
  const dueOk = (() => {
    const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 3)
    return d.toISOString().slice(0, 10)
  })()
  const wrong = wordStatus.filter(x => !x.bothOk)
  if (!env.DB || !ID_RE.test(sid) || !wordStatus.length) {
    return { saved: false, savedN: 0, nextDue: nextDay, err: '参数不对/未绑定 D1' }
  }
  try {
    /* 读已有状态（保留 rt 与老计数） */
    const { results: existing } = await env.DB.prepare(
      `SELECT word, s, due_day, lapses, streak, master, ok_n, all_n, rt FROM word_state WHERE student_id = ?`
    ).bind(sid).all<{
      word: string; s: number; due_day: string | null; lapses: number; streak: number
      master: number; ok_n: number; all_n: number; rt: string | null
    }>()
    const prevMap = new Map((existing || []).map(r => [r.word, r]))

    const stmts: D1PreparedStatement[] = []
    const missStmts: D1PreparedStatement[] = []
    for (const st of wordStatus) {
      const p = prevMap.get(st.word)
      const prev = {
        s: Number(p?.s) || 1, lapses: Number(p?.lapses) || 0, streak: Number(p?.streak) || 0,
        master: Number(p?.master) || 0, ok: Number(p?.ok_n) || 0, n: Number(p?.all_n) || 0,
      }
      const next = st.bothOk
        ? {
            s: Math.min(60, Math.max(prev.s, 8)),
            due: dueOk,
            lapses: prev.lapses,
            streak: prev.streak + 1,
            master: prev.master,
            ok: prev.ok + 1,
            n: prev.n + 1,
          }
        : {
            s: 1, due: nextDay, lapses: prev.lapses + 1, streak: 0, master: 0, ok: prev.ok, n: prev.n + 1,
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
      ).bind(sid, st.word, next.s, next.due, next.lapses, next.streak, next.master, next.ok, next.n, p?.rt || null, now))
      if (!st.bothOk) {
        missStmts.push(env.DB.prepare(
          `INSERT INTO paper_misses (student_id, day_key, word, got, reason, times, created_at)
           VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(student_id, day_key, word) DO UPDATE SET
             got = excluded.got, reason = excluded.reason, times = excluded.times, created_at = excluded.created_at`
        ).bind(sid, day, st.word, `听:${st.listenGot || '∅'}/中:${st.zhGot || '∅'}`, st.reason || '', st.penalty || 0, now))
      }
    }
    for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80))
    for (let i = 0; i < missStmts.length; i += 80) await env.DB.batch(missStmts.slice(i, i + 80))

    /* 进度快照：SPA 按 at 取新；双向都过删 spellMiss，错的写 spellMiss=今天 */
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
        const prev = (wordState[st.word] && typeof wordState[st.word] === 'object'
          ? wordState[st.word] : {}) as Record<string, unknown>
        if (st.bothOk) {
          wordState[st.word] = {
            ...prev,
            S: Math.min(60, Math.max(Number(prev.S) || 1, 8)),
            due: dueOk,
            streak: (Number(prev.streak) || 0) + 1,
            at: now,
            ok: Math.max(0, Number(prev.ok) || 0) + 1,
            n: Math.max(0, Number(prev.n) || 0) + 1,
            d: day,
          }
          delete spellMiss[st.word]
        } else {
          const next: Record<string, unknown> = {
            ...prev,
            S: 1,
            due: nextDay,
            lapses: (Number(prev.lapses) || 0) + 1,
            streak: 0,
            master: 0,
            ss: 0,
            at: now,
            ok: Math.max(0, Number(prev.ok) || 0),
            n: Math.max(0, Number(prev.n) || 0) + 1,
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
