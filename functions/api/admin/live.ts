/**
 * GET /api/admin/live —— 家长端「独立后台」的唯一数据入口（2026-12-03）。
 *
 * 为什么要单独一个接口，而不是直接复用 /api/day、/api/stats：
 *
 *   ① 后台必须**只读**。学习进度被顶掉，不是后端写坏的，是「第二个页面
 *      也带着同一套同步逻辑跑了一遍」——它会推 progress 快照、会覆盖断点。
 *      所以后台这个页面一次写操作都不发，接口也只提供 GET。
 *   ② 一个口令管住全部数据。原来的 /api/day 谁都能读（studentId 是 p1），
 *      后台再挂个前端密码等于没有；这里把口令放在服务端。
 *   ③ 家长要的是「一眼看到现在」，不是三个接口各拼一块。一次把
 *      今日实时 + 近 N 天日报 + 队列健康 + 错词 + 音频异常 全组装好。
 *
 * query:
 *   k=201309     口令（也可用 X-Admin-Key 头）
 *   days=14      日报回溯天数（7–60）
 *   studentId=p1 默认 p1
 *
 * 只读：本文件没有任何 INSERT / UPDATE / DELETE。
 */
import { type Env, json, fail, preflight, dayKey } from '../_utils'

interface Row {
  [k: string]: unknown
}

const n = (v: unknown) => Number(v || 0)

export const onRequestGet: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx
  const u = new URL(request.url)

  const key = (u.searchParams.get('k') || request.headers.get('X-Admin-Key') || '').trim()
  const want = (env as unknown as { ADMIN_KEY?: string }).ADMIN_KEY || '201309'
  if (key !== want) return json({ ok: false, error: '口令不对' }, 401)

  const studentId = (u.searchParams.get('studentId') || 'p1').trim()
  const days = Math.max(7, Math.min(60, Number(u.searchParams.get('days') || 14)))
  const today = dayKey()
  const from = dayKey(Date.now() - (days - 1) * 86400000)
  const week7 = dayKey(Date.now() - 6 * 86400000)

  try {
    /* ── 今日实时 ── */
    const t = await env.DB.prepare(
      `SELECT COUNT(*) AS n,
              SUM(CASE WHEN correct = 1 AND COALESCE(peek,0) = 0 THEN 1 ELSE 0 END) AS right_n,
              SUM(CASE WHEN COALESCE(peek,0) = 1 THEN 1 ELSE 0 END) AS peek_n,
              SUM(CASE WHEN kind = 'spell' THEN 1 ELSE 0 END) AS spell_n,
              SUM(CASE WHEN kind = 'spell' AND correct = 1 AND COALESCE(peek,0) = 0 THEN 1 ELSE 0 END) AS spell_right,
              SUM(CASE WHEN kind = 'pick' THEN 1 ELSE 0 END) AS pick_n,
              SUM(CASE WHEN kind = 'pick' THEN ms ELSE 0 END) AS pick_ms,
              SUM(ms) AS ms_sum,
              MIN(at) AS first_at, MAX(at) AS last_at
         FROM answers WHERE student_id = ? AND day_key = ?`
    ).bind(studentId, today).first<Row>()

    const recent = await env.DB.prepare(
      `SELECT seq, kind, word, cn, input, correct, peek, ms, at
         FROM answers WHERE student_id = ? AND day_key = ?
        ORDER BY id DESC LIMIT 14`
    ).bind(studentId, today).all<Row>()

    const segs = await env.DB.prepare(
      `SELECT seg_index, seg_kind, enter_at, leave_at, q_n, right_n, peek_n
         FROM seg_log WHERE student_id = ? AND day_key = ? ORDER BY seg_index`
    ).bind(studentId, today).all<Row>()

    const plan = await env.DB.prepare(
      `SELECT tier, min_min, target_q, due_n, new_n, per_item_sec, segs
         FROM day_plan WHERE student_id = ? AND day_key = ?`
    ).bind(studentId, today).first<Row>()

    /*
     * 今天的「阶段」。
     *
     * 正规来源是 seg_log / day_plan，但这两张表只在**结算**时写——
     * 而他从 11 月下旬起几乎不结算（day_log 只有 11-27 一条）。
     * 结果就是家长打开后台看到「今天的分段：今天还没开始」，而实际上
     * 他刚做完 54 道题。数据的口径不能依赖一个他不会做的动作。
     *
     * 所以这里从逐题流水自己切：按 seq 顺序扫，题型一变就是一段。
     * 复习一两段连着时会被并成一段，但「热身 / 基础词 / 复习 / 变式 /
     * 四选一 / 收尾」这个骨架是准的，段时长也用逐题 ms 累加。
     */
    const stamp = await env.DB.prepare(
      `SELECT seq, kind, correct, peek, ms FROM answers
        WHERE student_id = ? AND day_key = ? ORDER BY seq, id`
    ).bind(studentId, today).all<Row>()

    const runs: { k: string; qN: number; rightN: number; peekN: number; ms: number; fromSeq: number }[] = []
    for (const r of (stamp.results || [])) {
      const k = String(r.kind || '')
      const last = runs[runs.length - 1]
      const ms = n(r.ms)
      if (last && last.k === k) {
        last.qN += 1
        last.rightN += n(r.correct) === 1 ? 1 : 0
        last.peekN += n(r.peek) === 1 ? 1 : 0
        last.ms += ms
      } else {
        runs.push({ k, qN: 1, rightN: n(r.correct) === 1 ? 1 : 0, peekN: n(r.peek) === 1 ? 1 : 0, ms, fromSeq: n(r.seq) })
      }
    }

    const log = await env.DB.prepare(
      `SELECT eff_sec, idle_sec, q_n, right_n, must_done, must_total, done
         FROM day_log WHERE student_id = ? AND day_key = ?`
    ).bind(studentId, today).first<Row>()

    /* ── 近 N 天日报 ── */
    const dayRows = await env.DB.prepare(
      `SELECT day_key,
              COUNT(*) AS n,
              SUM(CASE WHEN correct = 1 AND COALESCE(peek,0) = 0 THEN 1 ELSE 0 END) AS right_n,
              SUM(CASE WHEN COALESCE(peek,0) = 1 THEN 1 ELSE 0 END) AS peek_n,
              SUM(CASE WHEN kind = 'spell' THEN 1 ELSE 0 END) AS spell_n,
              SUM(CASE WHEN kind = 'spell' AND correct = 1 AND COALESCE(peek,0) = 0 THEN 1 ELSE 0 END) AS spell_right,
              SUM(CASE WHEN kind = 'pick' THEN 1 ELSE 0 END) AS pick_n,
              SUM(CASE WHEN kind = 'pick' THEN ms ELSE 0 END) AS pick_ms,
              SUM(ms) AS ms_sum,
              MIN(at) AS first_at, MAX(at) AS last_at
         FROM answers WHERE student_id = ? AND day_key BETWEEN ? AND ?
        GROUP BY day_key ORDER BY day_key DESC`
    ).bind(studentId, from, today).all<Row>()

    const logs = await env.DB.prepare(
      `SELECT day_key, eff_sec, q_n, right_n, done FROM day_log
        WHERE student_id = ? AND day_key BETWEEN ? AND ?`
    ).bind(studentId, from, today).all<Row>()

    /* ── 队列健康 + 未来 7 天 ── */
    const queue = await env.DB.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN master = 2 THEN 1 ELSE 0 END) AS master,
              SUM(CASE WHEN master < 2 AND due_day <= ? THEN 1 ELSE 0 END) AS due,
              SUM(CASE WHEN master < 2 AND s < 4 THEN 1 ELSE 0 END) AS weak,
              SUM(CASE WHEN master < 2 AND lapses >= 4 THEN 1 ELSE 0 END) AS nails,
              ROUND(AVG(s), 1) AS avg_s
         FROM word_state WHERE student_id = ?`
    ).bind(today, studentId).first<Row>()

    const forecast = await env.DB.prepare(
      `SELECT due_day AS day, COUNT(*) AS n FROM word_state
        WHERE student_id = ? AND master < 2 AND due_day IS NOT NULL AND due_day <= ?
        GROUP BY due_day ORDER BY due_day LIMIT 8`
    ).bind(studentId, dayKey(Date.now() + 6 * 86400000)).all<Row>()

    /* ── 近 7 天错得最多的词 ── */
    const wrong = await env.DB.prepare(
      `SELECT word,
              SUM(CASE WHEN correct = 0 THEN 1 ELSE 0 END) AS wrong_n,
              COUNT(*) AS n,
              MAX(day_key) AS last_day,
              MAX(CASE WHEN input IS NOT NULL AND input <> '' THEN input END) AS last_input
         FROM answers
        WHERE student_id = ? AND day_key >= ?
        GROUP BY word HAVING wrong_n > 0
        ORDER BY wrong_n DESC, last_day DESC LIMIT 12`
    ).bind(studentId, week7).all<Row>()

    const K = (r: Row | null | undefined) => {
      const pickN = n(r?.pick_n)
      return {
        n: n(r?.n),
        rightN: n(r?.right_n),
        peekN: n(r?.peek_n),
        spellN: n(r?.spell_n),
        spellRight: n(r?.spell_right),
        pickN,
        pickAvgSec: pickN > 0 ? Math.round((n(r?.pick_ms) / pickN / 1000) * 10) / 10 : 0,
        avgSec: n(r?.n) > 0 ? Math.round((n(r?.ms_sum) / n(r?.n) / 1000) * 10) / 10 : 0,
        msSum: n(r?.ms_sum),
        firstAt: n(r?.first_at),
        lastAt: n(r?.last_at),
      }
    }

    const dayMap: Record<string, Row> = {}
    for (const r of (logs.results || [])) dayMap[String(r.day_key)] = r

    return json({
      ok: true,
      now: Date.now(),
      todayKey: today,
      studentId,
      today: {
        ...K(t),
        /* 有效时长：优先用 day_log（含思考间隙），没有就用逐题 ms 累加。
           后者偏小但一定有值——他从不动手结算，不能因此显示成 0 分钟。 */
        effSec: n(log?.eff_sec) || Math.round(n(t?.ms_sum) / 1000),
        segRuns: runs,
        idleSec: n(log?.idle_sec),
        mustDone: n(log?.must_done),
        mustTotal: n(log?.must_total),
        done: !!log?.done,
        plan: plan ? {
          tier: String(plan.tier || ''),
          minMin: n(plan.min_min),
          targetQ: n(plan.target_q),
          dueN: n(plan.due_n),
          newN: n(plan.new_n),
          perItemSec: n(plan.per_item_sec),
          segs: (() => { try { return JSON.parse(String(plan.segs || '[]')) } catch { return [] } })(),
        } : null,
        segs: (segs.results || []).map((s: Row) => ({
          i: n(s.seg_index),
          k: String(s.seg_kind || ''),
          qN: n(s.q_n),
          rightN: n(s.right_n),
          peekN: n(s.peek_n),
          enterAt: n(s.enter_at),
          leaveAt: n(s.leave_at),
          sec: s.leave_at ? Math.round((n(s.leave_at) - n(s.enter_at)) / 1000) : 0,
        })),
      },
      recent: (recent.results || []).map((r: Row) => ({
        seq: n(r.seq),
        kind: String(r.kind || ''),
        word: String(r.word || ''),
        cn: String(r.cn || ''),
        input: String(r.input || ''),
        correct: n(r.correct) === 1,
        peek: n(r.peek) === 1,
        ms: n(r.ms),
        at: n(r.at),
      })),
      /* 日报：以 answers 为准（逐题落库，天然按天累计）；
         day_log 只补「有效时长 / 完成」这两个它独有的字段 */
      days: (dayRows.results || []).map((r: Row) => {
        const lg = dayMap[String(r.day_key)]
        return {
          day: String(r.day_key),
          ...K(r),
          /* 同 today：结算过就用 day_log，没结算就用逐题 ms 累加兜底 */
          effSec: n(lg?.eff_sec) || Math.round(n(r.ms_sum) / 1000),
          done: !!lg?.done,
        }
      }),
      queue: {
        total: n(queue?.total),
        master: n(queue?.master),
        due: n(queue?.due),
        weak: n(queue?.weak),
        nails: n(queue?.nails),
        avgS: Number(queue?.avg_s || 0),
      },
      forecast: (forecast.results || []).map((r: Row) => ({ day: String(r.day), n: n(r.n) })),
      wrong: (wrong.results || []).map((r: Row) => ({
        word: String(r.word || ''),
        wrongN: n(r.wrong_n),
        n: n(r.n),
        lastDay: String(r.last_day || ''),
        lastInput: String(r.last_input || ''),
      })),
    })
  } catch (e) {
    return fail('查询失败：' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
