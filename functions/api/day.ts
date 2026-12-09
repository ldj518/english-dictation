/**
 * POST /api/day —— 上报一天的会话账本 + 词级记忆状态。
 *
 * 这是 v4 唯一的写入入口（老的 /api/session 继续用，两边并存不冲突）。
 *
 * 为什么单独的接口而不是塞进 /session：
 *  - /session 是「一次听写卷」的粒度，v4 是「一天一场」的粒度，语义不同
 *  - 词状态必须批量 upsert（368 行），混进 session 的 batch 会超 D1 单批 100 条限制
 *
 * GET /api/day?studentId=&from=&to= —— 家长后台读账本
 * GET /api/day?studentId=&queue=1     —— 读队列健康度（到期/未掌握/钉子/毕业）
 */
import { type Env, ok, fail, preflight, dayKey } from './_utils'

interface DayBody {
  studentId?: string
  dayKey?: string
  tier?: string
  effSec?: number
  idleSec?: number
  mustDone?: number
  mustTotal?: number
  qN?: number
  rightN?: number
  peekN?: number
  done?: boolean
  segs?: { k: string; label: string; min: number; q: number; right: number }[]
  /** 当天算出来的计划快照（写 day_plan，家长问「为什么只排 4 段」看它） */
  plan?: {
    tier?: string; minMin?: number; maxMin?: number; targetQ?: number
    dueN?: number; newN?: number; perItemSec?: number; rampWeek?: number
    segs?: { k: string; label: string; min: number; q: number }[]
  }
  /** 分段进入/离开。同一天重复上报 → 先删后插，保持幂等 */
  segLogs?: {
    segIndex: number; k?: string; enterAt?: number; leaveAt?: number
    qN?: number; rightN?: number; peekN?: number
  }[]
  /** 只上报变化的词状态，不全量推（省流量） */
  words?: {
    word: string; s: number; due: string; lapses: number
    streak: number; master: number; ok: number; n: number
  }[]
}

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx
  try {
    const b = await request.json() as DayBody
    const studentId = (b.studentId || '').trim()
    if (!studentId) return fail('缺少 studentId')
    const dk = (b.dayKey || '').trim() || dayKey()
    const now = Date.now()

    // 1. 日账本
    //
    // 题数一律以 answers 表为准，不信客户端报的数。
    // 原因：客户端只在「结算」时上报，而孩子常常是分两三次做完一天的
    // （实测 10-31：三段 83+14+107=204 题，day_log 只落了最后一场的 105）。
    // answers 是逐题落库的，天然按天累计、按 session 去重，是唯一准的数。
    const agg = await env.DB.prepare(
      `SELECT COUNT(*) AS n,
              SUM(CASE WHEN COALESCE(peek, 0) = 1 THEN 1 ELSE 0 END) AS peek_n,
              SUM(CASE WHEN COALESCE(peek, 0) = 0 AND COALESCE(correct, 0) = 1 THEN 1 ELSE 0 END) AS right_n
         FROM answers WHERE student_id = ? AND day_key = ?`
    ).bind(studentId, dk).first<{ n: number; peek_n: number; right_n: number }>()

    const ansN = Math.max(0, Number(agg?.n || 0))
    const ansPeek = Math.max(0, Number(agg?.peek_n || 0))
    const qN = ansN > 0 ? Math.max(0, ansN - ansPeek) : Math.max(0, b.qN || 0)
    const rightN = ansN > 0 ? Math.max(0, Number(agg?.right_n || 0)) : Math.max(0, b.rightN || 0)
    const peekN = ansN > 0 ? ansPeek : Math.max(0, b.peekN || 0)

    // 必做进度不许超过总数（重做、跨场次合并都会把它顶到 86/70 这种数）
    const mustTotal = Math.max(0, b.mustTotal || 0)
    const mustDone = mustTotal > 0
      ? Math.min(Math.max(0, b.mustDone || 0), mustTotal)
      : Math.max(0, b.mustDone || 0)

    await env.DB.prepare(
      `INSERT INTO day_log
         (student_id, day_key, tier, eff_sec, idle_sec, must_done, must_total,
          q_n, right_n, peek_n, done, segs, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(student_id, day_key) DO UPDATE SET
         tier = excluded.tier,
         -- 时间和必做进度只进不退：分几场做完时，后一场不能把前一场的时长抹掉
         eff_sec = MAX(day_log.eff_sec, excluded.eff_sec),
         idle_sec = MAX(day_log.idle_sec, excluded.idle_sec),
         must_done = MAX(day_log.must_done, excluded.must_done),
         must_total = MAX(day_log.must_total, excluded.must_total),
         q_n = excluded.q_n, right_n = excluded.right_n, peek_n = excluded.peek_n,
         done = MAX(day_log.done, excluded.done), segs = excluded.segs,
         updated_at = excluded.updated_at`
    ).bind(
      studentId, dk, b.tier || 'normal',
      Math.max(0, Math.round(b.effSec || 0)), Math.max(0, Math.round(b.idleSec || 0)),
      mustDone, mustTotal,
      qN, rightN, peekN,
      b.done ? 1 : 0, JSON.stringify(b.segs || []), now
    ).run()

    // 2. 词状态批量 upsert（分批 90，D1 单批上限 100）
    const words = (b.words || []).filter(w => w.word && w.due)
    for (let i = 0; i < words.length; i += 90) {
      const stmts = words.slice(i, i + 90).map(w =>
        env.DB.prepare(
          `INSERT INTO word_state
             (student_id, word, s, due_day, lapses, streak, master, ok_n, all_n, rt, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(student_id, word) DO UPDATE SET
             s = excluded.s, due_day = excluded.due_day, lapses = excluded.lapses,
             streak = excluded.streak, master = excluded.master,
             ok_n = excluded.ok_n, all_n = excluded.all_n,
             rt = COALESCE(excluded.rt, word_state.rt),
             updated_at = excluded.updated_at`
        ).bind(
          studentId, w.word,
          Number.isFinite(w.s) ? w.s : 1, w.due,
          Math.max(0, w.lapses || 0), Math.max(0, w.streak || 0),
          Math.max(0, Math.min(2, w.master || 0)),
          Math.max(0, w.ok || 0), Math.max(0, w.n || 0),
          (w as { rt?: string }).rt || null, now
        )
      )
      await env.DB.batch(stmts)
    }

    // 3. 计划快照（v5）：家长后台要回答「当时为什么只排 4 段」
    if (b.plan) {
      await env.DB.prepare(
        `INSERT INTO day_plan
           (student_id, day_key, tier, min_min, max_min, target_q, due_n, new_n,
            per_item_sec, ramp_week, segs, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(student_id, day_key) DO UPDATE SET
           tier = excluded.tier, min_min = excluded.min_min, max_min = excluded.max_min,
           target_q = excluded.target_q, due_n = excluded.due_n, new_n = excluded.new_n,
           per_item_sec = excluded.per_item_sec, ramp_week = excluded.ramp_week,
           segs = excluded.segs, created_at = excluded.created_at`
      ).bind(
        studentId, dk, b.plan.tier || b.tier || 'normal',
        Number(b.plan.minMin || 0), Number(b.plan.maxMin || 0),
        Math.round(b.plan.targetQ || 0), Math.round(b.plan.dueN || 0), Math.round(b.plan.newN || 0),
        Math.round(b.plan.perItemSec || 20), Math.round(b.plan.rampWeek ?? 2),
        JSON.stringify(b.plan.segs || []), now
      ).run()
    }

    // 4. 分段进出（v5）：先删当天再插，重复上报不叠行
    const logs = (b.segLogs || []).filter(s => Number.isFinite(s.segIndex)).slice(0, 40)
    if (logs.length) {
      await env.DB.prepare('DELETE FROM seg_log WHERE student_id = ? AND day_key = ?')
        .bind(studentId, dk).run()
      const stmts = logs.map(s => env.DB.prepare(
        `INSERT INTO seg_log
           (student_id, day_key, seg_index, seg_kind, enter_at, leave_at, q_n, right_n, peek_n)
         VALUES (?,?,?,?,?,?,?,?,?)`
      ).bind(
        studentId, dk, Math.round(s.segIndex), s.k || '',
        Math.round(s.enterAt || 0), Math.round(s.leaveAt || 0),
        Math.max(0, Math.round(s.qN || 0)), Math.max(0, Math.round(s.rightN || 0)),
        Math.max(0, Math.round(s.peekN || 0))
      ))
      await env.DB.batch(stmts)
    }

    return ok({ dayKey: dk, words: words.length, segs: logs.length, plan: !!b.plan })
  } catch (e) {
    return fail('上报失败: ' + (e as Error).message, 500)
  }
}

export const onRequestGet: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx
  try {
    const u = new URL(request.url)
    const studentId = (u.searchParams.get('studentId') || '').trim()
    if (!studentId) return fail('缺少 studentId')

    // 队列健康度（后台「队列健康」卡用）
    if (u.searchParams.get('queue') === '1') {
      const today = dayKey()
      const row = await env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN master < 2 THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN master = 2 THEN 1 ELSE 0 END) AS master,
           SUM(CASE WHEN master < 2 AND due_day <= ? THEN 1 ELSE 0 END) AS due,
           SUM(CASE WHEN master < 2 AND s < 4 THEN 1 ELSE 0 END) AS weak,
           SUM(CASE WHEN master < 2 AND lapses >= 4 THEN 1 ELSE 0 END) AS nails,
           ROUND(AVG(s), 1) AS avg_s
         FROM word_state WHERE student_id = ?`
      ).bind(today, studentId).first()
      // 未来 7 天到期分布
      const { results: fc } = await env.DB.prepare(
        `SELECT due_day AS day, COUNT(*) AS n FROM word_state
         WHERE student_id = ? AND master < 2 AND due_day IS NOT NULL
           AND due_day <= date(?, '+7 day')
         GROUP BY due_day ORDER BY due_day`
      ).bind(studentId, today).all()
      return ok({ today, health: row || {}, forecast: fc || [] })
    }

    // 某天的计划快照 + 分段进出（家长后台「今天这一场」明细）
    const wantDay = (u.searchParams.get('plan') || '').trim()
    if (wantDay) {
      const plan = await env.DB.prepare(
        `SELECT day_key, tier, min_min, max_min, target_q, due_n, new_n,
                per_item_sec, ramp_week, segs, created_at
         FROM day_plan WHERE student_id = ? AND day_key = ?`
      ).bind(studentId, wantDay).first()
      const { results: segs } = await env.DB.prepare(
        `SELECT seg_index, seg_kind, enter_at, leave_at, q_n, right_n, peek_n
         FROM seg_log WHERE student_id = ? AND day_key = ? ORDER BY seg_index`
      ).bind(studentId, wantDay).all()
      // v6：逐题明细。以前只在结算时批量写，且 /today 不走结算，
      // 所以这里一直是空的——家长只能看到分段耗时，看不到错了哪几个词。
      const { results: answers } = await env.DB.prepare(
        `SELECT word, cn, input, correct, seq, peek, fast, at, kind
         FROM answers WHERE student_id = ? AND day_key = ?
         ORDER BY at DESC, id DESC LIMIT 200`
      ).bind(studentId, wantDay).all()
      return ok({
        dayKey: wantDay,
        plan: plan ? {
          ...plan,
          segs: (() => { try { return JSON.parse(String((plan as Record<string, unknown>).segs || '[]')) } catch { return [] } })(),
        } : null,
        segs: segs || [],
        answers: answers || [],
      })
    }

    // 诚信指标（v10）：家长看「这一天有没有刷第二遍 / 纸笔有没有凭证」。
    //
    // 背景：答案在一轮里就全暴露了（答错即显示正确写法），所以「做完一轮
    // 退出、再进来做第二遍」等于照着答案抄。纸笔段更直接——跳过拍照就能
    // 自己判全对。这两件事以前在数据里完全看不出来。
    //
    //  重做率 = (总题数 - 不重复词数) / 总题数
    //    正常学习一天一个词答 1~2 次（错一次再改对），重做率大概 10~30%；
    //    超过 50% 基本就是「整轮重来」。
    const honest = (u.searchParams.get('honest') || '').trim()
    if (honest) {
      const a = await env.DB.prepare(
        `SELECT COUNT(*) AS total,
                COUNT(DISTINCT word) AS uniq,
                SUM(CASE WHEN peek = 1 THEN 1 ELSE 0 END) AS peeks,
                SUM(CASE WHEN correct = 1 THEN 1 ELSE 0 END) AS right
         FROM answers WHERE student_id = ? AND day_key = ?`
      ).bind(studentId, honest).first() as
        { total?: number; uniq?: number; peeks?: number; right?: number } | null
      const p = await env.DB.prepare(
        `SELECT COUNT(*) AS shots,
                SUM(CASE WHEN photo_key IS NULL OR photo_key = '' THEN 1 ELSE 0 END) AS no_photo
         FROM paper_shots WHERE student_id = ? AND day_key = ?`
      ).bind(studentId, honest).first() as
        { shots?: number; no_photo?: number } | null
      const total = Number(a?.total || 0)
      const uniq = Number(a?.uniq || 0)
      return ok({
        dayKey: honest,
        total,
        uniq,
        redoN: Math.max(0, total - uniq),
        redoRate: total > 0 ? Math.round((Math.max(0, total - uniq) / total) * 100) : 0,
        peekN: Number(a?.peeks || 0),
        rightN: Number(a?.right || 0),
        shots: Number(p?.shots || 0),
        shotsNoPhoto: Number(p?.no_photo || 0),
      })
    }

    // 分型正确率（v7）：家长后台看「拼写 32% / 选义 78%」。
    //
    // 为什么不复用上面那个 wantDay 分支让前端自己 groupBy：
    //  ① 前端只拿得到单天，而「拼写分级到底有没有把正确率抬起来」得看近 7 天；
    //  ② 单天拼写只有 5 道，样本太小，一天一个结论会飘得没法用。
    // 所以聚合放在这里做，一次 SQL 出 N 天，前端只负责画。
    //
    // 口径：分母 = 碰过的题（含看答案的），对 = 首答对且没看答案。
    // peek_n 单独返回，前端可以另算一条「扣掉看答案」的线，
    // 否则孩子连点「看答案」也能把正确率刷到 90%，这一列就白做了。
    const kindsParam = Number(u.searchParams.get('kinds') || 0)
    if (kindsParam > 0) {
      const days = Math.max(1, Math.min(30, Math.round(kindsParam)))
      const to = dayKey()
      const from = dayKey(Date.now() - (days - 1) * 86400000)
      const { results } = await env.DB.prepare(
        `SELECT kind,
                COUNT(*) AS n,
                SUM(CASE WHEN correct = 1 AND peek = 0 THEN 1 ELSE 0 END) AS right_n,
                SUM(CASE WHEN peek = 1 THEN 1 ELSE 0 END) AS peek_n,
                SUM(CASE WHEN fast = 1 THEN 1 ELSE 0 END) AS fast_n,
                SUM(ms) AS ms_sum
         FROM answers
         WHERE student_id = ? AND day_key BETWEEN ? AND ?
         GROUP BY kind`
      ).bind(studentId, from, to).all()
      return ok({
        from, to, days,
        kinds: (results || []).map((r: Record<string, unknown>) => ({
          kind: String(r.kind || ''),
          n: Number(r.n || 0),
          rightN: Number(r.right_n || 0),
          peekN: Number(r.peek_n || 0),
          fastN: Number(r.fast_n || 0),
          msSum: Number(r.ms_sum || 0),
        })),
      })
    }

    // 日账本区间（默认近 30 天）
    const from = (u.searchParams.get('from') || '').trim() || dayKey(Date.now() - 29 * 86400000)
    const to = (u.searchParams.get('to') || '').trim() || dayKey()
    const { results } = await env.DB.prepare(
      `SELECT day_key, tier, eff_sec, idle_sec, must_done, must_total,
              q_n, right_n, peek_n, done, segs, updated_at
       FROM day_log WHERE student_id = ? AND day_key BETWEEN ? AND ?
       ORDER BY day_key DESC`
    ).bind(studentId, from, to).all()

    return ok({
      days: (results || []).map((r: Record<string, unknown>) => ({
        ...r,
        segs: (() => { try { return JSON.parse(String(r.segs || '[]')) } catch { return [] } })(),
        done: !!r.done,
      })),
      from, to,
    })
  } catch (e) {
    return fail('查询失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
