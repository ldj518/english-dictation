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
 *   day=2026-12-05  看哪一天（默认今天；只影响「这一天」那几块，队列始终是此刻）
 *   studentId=p1 默认 p1
 *
 * 只读：本文件没有任何 INSERT / UPDATE / DELETE。
 */
import { type Env, json, fail, preflight, dayKey } from '../_utils'
import { breaksOf, type BreakRow } from '../../../src/lib/breaks'
import { isMash } from '../../../src/lib/keyGate'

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
  const ydayKey = dayKey(Date.now() - 86400000)
  /*
   * 看哪一天（2026-12-06）。
   *
   * 原来是写死 today：家长只能看到「现在」，想看上周六做了什么，
   * 只能翻日报表里那一行数字，题、对错、写了什么全看不到。
   * 这里多接一个 day，把「这一天」的几块（汇总 / 中断 / 分段 / 逐题）都按它查；
   * 队列、未来 7 天、近 7 天错词是「此刻」的东西，仍然按今天算。
   */
  const wantDay = (u.searchParams.get('day') || '').trim()
  const day = /^\d{4}-\d{2}-\d{2}$/.test(wantDay) && wantDay <= today ? wantDay : today
  const isToday = day === today

  try {
    /* ── 今日实时 ── */
    const t = await env.DB.prepare(
      `SELECT COUNT(*) AS n,
              COUNT(DISTINCT word) AS words,
              SUM(CASE WHEN aud = 1 THEN 1 ELSE 0 END) AS aud_ok,
              SUM(CASE WHEN aud = 0 THEN 1 ELSE 0 END) AS aud_bad,
              SUM(CASE WHEN correct = 1 AND COALESCE(peek,0) = 0 AND COALESCE(kind,'') <> 'reteach' THEN 1 ELSE 0 END) AS right_n,
              SUM(CASE WHEN COALESCE(peek,0) = 1 THEN 1 ELSE 0 END) AS peek_n,
              SUM(CASE WHEN kind = 'spell' THEN 1 ELSE 0 END) AS spell_n,
              SUM(CASE WHEN kind = 'spell' AND correct = 1 AND COALESCE(peek,0) = 0 THEN 1 ELSE 0 END) AS spell_right,
              SUM(CASE WHEN kind = 'pick' THEN 1 ELSE 0 END) AS pick_n,
              SUM(CASE WHEN kind = 'pick' THEN ms ELSE 0 END) AS pick_ms,
              /* 乱敲判错了几次（2026-12-06）。不数这一列，只能去翻 input 里的乱码 */
              SUM(CASE WHEN COALESCE(mash,0) = 1 THEN 1 ELSE 0 END) AS mash_n,
              /* 重教了几道（2026-12-07）。这一类不计分，混进 spell_n 会把正确率算歪 */
              SUM(CASE WHEN kind = 'reteach' THEN 1 ELSE 0 END) AS reteach_n,
              SUM(ms) AS ms_sum,
              MIN(at) AS first_at, MAX(at) AS last_at
         FROM answers WHERE student_id = ? AND day_key = ?`
    ).bind(studentId, day).first<Row>()

    const recent = await env.DB.prepare(
      `SELECT seq, kind, word, cn, input, correct, peek, ms, at, seg, choice, aud, re, mash, session_id
         FROM answers WHERE student_id = ? AND day_key = ?
        ORDER BY id DESC LIMIT 200`
    ).bind(studentId, day).all<Row>()

    const segs = await env.DB.prepare(
      `SELECT seg_index, seg_kind, enter_at, leave_at, q_n, right_n, peek_n
         FROM seg_log WHERE student_id = ? AND day_key = ? ORDER BY seg_index`
    ).bind(studentId, day).all<Row>()

    const plan = await env.DB.prepare(
      `SELECT tier, min_min, target_q, due_n, new_n, per_item_sec, segs
         FROM day_plan WHERE student_id = ? AND day_key = ?`
    ).bind(studentId, day).first<Row>()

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
      `SELECT seq, kind, correct, peek, ms, at, word, seg, re, session_id FROM answers
        WHERE student_id = ? AND day_key = ? ORDER BY id`
    ).bind(studentId, day).all<Row>()

    /*
     * 今天的中断（2026-12-03）：几点走、走前卡在哪题、回来接没接上。
     * 算法在 lib/breaks（纯函数，有单测），这里只喂流水。必须按 id 排——
     * 「从头再来」会让题号回到 1，按 seq 排会把后做的排到前面去。
     */
    const flow: BreakRow[] = (stamp.results || []).map((r: Row) => ({
      at: n(r.at), session: String(r.session_id || ''), seq: n(r.seq), kind: String(r.kind || ''),
      word: String(r.word || ''), correct: n(r.correct) === 1, ms: n(r.ms),
      seg: r.seg == null ? null : n(r.seg), re: r.re == null ? null : n(r.re),
    }))
    /*
     * 中断要一个「现在」来判断最后一批是不是走了还没回来。
     * 看过去某天时不能用 Date.now()——那会把当天最后一题算成「走开 N 天还没回来」。
     * 传当天最后一题的时刻，最后一批就不产生中断。
     */
    const bkNow = isToday ? Date.now() : (flow.length ? flow[flow.length - 1].at : Date.now())
    const bk = breaksOf(flow, bkNow)

    /*
     * 段怎么切：优先用逐题流水上的 seg（2026-12-03 起客户端带）——同一场里同一段的题归在一起，
     * 段名取计划里的（「到期复习：写出来」「再写一批」）。老流水没有 seg，才退回
     * 「连续同题型算一段」的老办法。两种混在一起时各切各的，别互相并入。
     */
    const planRows: Row[] = (() => {
      try { return JSON.parse(String(plan?.segs || '[]')) as Row[] } catch { return [] }
    })()
    const runs: {
      k: string; qN: number; rightN: number; peekN: number; ms: number; fromSeq: number
      seg: number | null; label: string; sid: string
    }[] = []
    for (const r of (stamp.results || [])) {
      const k = String(r.kind || '')
      const seg = r.seg == null ? null : n(r.seg)
      const last = runs[runs.length - 1]
      // 换了场次（会话 id 变了）也另起一段，哪怕 seg 号相同
      const sameRun = last && (
        seg == null
          ? last.seg == null && last.k === k
          : last.seg === seg && last.sid === String(r.session_id || '')
      )
      if (sameRun) {
        last.qN += 1
        last.rightN += n(r.correct) === 1 ? 1 : 0
        last.peekN += n(r.peek) === 1 ? 1 : 0
        last.ms += n(r.ms)
      } else {
        runs.push({
          k, qN: 1, rightN: n(r.correct) === 1 ? 1 : 0, peekN: n(r.peek) === 1 ? 1 : 0, ms: n(r.ms), fromSeq: n(r.seq),
          seg, label: seg != null && planRows[seg] ? String(planRows[seg].label || '') : '',
          sid: String(r.session_id || ''),
        } as typeof runs[number])
      }
    }

    const log = await env.DB.prepare(
      `SELECT eff_sec, idle_sec, q_n, right_n, must_done, must_total, done
         FROM day_log WHERE student_id = ? AND day_key = ?`
    ).bind(studentId, day).first<Row>()

    /* ── 近 N 天日报 ── */
    const fromQ = day < from ? day : from
    const dayRows = await env.DB.prepare(
      `SELECT day_key,
              COUNT(*) AS n,
              COUNT(DISTINCT word) AS words,
              SUM(CASE WHEN correct = 1 AND COALESCE(peek,0) = 0 AND COALESCE(kind,'') <> 'reteach' THEN 1 ELSE 0 END) AS right_n,
              SUM(CASE WHEN COALESCE(peek,0) = 1 THEN 1 ELSE 0 END) AS peek_n,
              SUM(CASE WHEN kind = 'spell' THEN 1 ELSE 0 END) AS spell_n,
              SUM(CASE WHEN kind = 'spell' AND correct = 1 AND COALESCE(peek,0) = 0 THEN 1 ELSE 0 END) AS spell_right,
              SUM(CASE WHEN kind = 'pick' THEN 1 ELSE 0 END) AS pick_n,
              SUM(CASE WHEN kind = 'pick' THEN ms ELSE 0 END) AS pick_ms,
              SUM(CASE WHEN kind = 'reteach' THEN 1 ELSE 0 END) AS reteach_n,
              SUM(ms) AS ms_sum,
              MIN(at) AS first_at, MAX(at) AS last_at
         FROM answers WHERE student_id = ? AND day_key BETWEEN ? AND ?
        GROUP BY day_key ORDER BY day_key DESC`
    ).bind(studentId, fromQ, today).all<Row>()

    const logs = await env.DB.prepare(
      `SELECT day_key, eff_sec, q_n, right_n, done FROM day_log
        WHERE student_id = ? AND day_key BETWEEN ? AND ?`
    ).bind(studentId, fromQ, today).all<Row>()

    /* ── 队列健康 + 未来 7 天 ── */
    /*
     * 队列读设备快照，不读 word_state 表（2026-12-03）。
     *
     * word_state 只在他点「结算」时才写，而他从 11 月下旬起几乎不结算——
     * 表停在 11-27 那次，页面上「到期 195」和手机上首页的数对不上。
     * 快照是答题时 15 秒节流推上来的，才是他此刻的真实队列。
     * 快照拉不到（从没同步过的身份）才退回表。
     */
    const snap = await env.DB.prepare(
      `SELECT data, updated_at FROM progress_snapshots WHERE student_id = ?`
    ).bind(studentId).first<Row>()
    let queue: Row | null = null
    let snapAt = 0
    if (snap?.data) {
      try {
        const ws = (JSON.parse(String(snap.data)) as { wordState?: Record<string, Record<string, unknown>> }).wordState || {}
        let total = 0, master = 0, due = 0, weak = 0, nails = 0, batch = 0, sumS = 0
        for (const s of Object.values(ws)) {
          if (!s) continue
          total++
          const m = n(s.master), S = Number(s.S || 0)
          if (m === 2) { master++; continue }
          sumS += S
          if (String(s.due || '') <= today) due++
          if (S < 4) weak++
          if (n(s.lapses) >= 4) nails++
          /*
           * 「昨天那批」今天还剩几个：连击中的（昨天首答写对，今天必须再考）
           * + 昨天碰过、今天到期的（昨天写错的）。这一批今天必考，排课不受数量限制。
           * 口径和 lib/memory 的 dueBatchOf 前两层一致。
           */
          if (String(s.due || '') <= today && (n(s.ss) >= 1 || s.d === ydayKey)) batch++
        }
        queue = {
          total, master, due, weak, nails, batch,
          avg_s: total > master ? Math.round((sumS / (total - master)) * 10) / 10 : 0,
        }
        snapAt = n(snap.updated_at)
      } catch { queue = null }
    }
    if (!queue) {
      queue = await env.DB.prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN master = 2 THEN 1 ELSE 0 END) AS master,
                SUM(CASE WHEN master < 2 AND due_day <= ? THEN 1 ELSE 0 END) AS due,
                SUM(CASE WHEN master < 2 AND s < 4 THEN 1 ELSE 0 END) AS weak,
                SUM(CASE WHEN master < 2 AND lapses >= 4 THEN 1 ELSE 0 END) AS nails,
                ROUND(AVG(s), 1) AS avg_s
           FROM word_state WHERE student_id = ?`
      ).bind(today, studentId).first<Row>()
    }

    /*
     * 未来 7 天「新到期」：只要今天之后的（2026-12-06）。
     * 原来没下限，把 2026-01-01 这种早就过期的 due_day 也当未来节点挂在卡上，
     * 「未来 7 天」里全是历史欠账。逾期多少已经由队列的「到期」给了。
     */
    const forecast = await env.DB.prepare(
      `SELECT due_day AS day, COUNT(*) AS n FROM word_state
        WHERE student_id = ? AND COALESCE(master,0) < 2 AND due_day IS NOT NULL
          AND due_day > ? AND due_day <= ?
        GROUP BY due_day ORDER BY due_day LIMIT 8`
    ).bind(studentId, today, dayKey(Date.now() + 6 * 86400000)).all<Row>()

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

    const bounds = await env.DB.prepare(
      `SELECT MIN(day_key) AS first_day, MAX(day_key) AS last_day FROM answers WHERE student_id = ?`
    ).bind(studentId).first<Row>()

    const K = (r: Row | null | undefined) => {
      const pickN = n(r?.pick_n)
      return {
        n: n(r?.n),
        /** 去重后的词数（题数里同一个词可能出两三遍） */
        words: n(r?.words),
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
      day,
      isToday,
      bounds: { first: String(bounds?.first_day || ''), last: String(bounds?.last_day || '') },
      studentId,
      today: {
        ...K(t),
        /* 音频：今天自动播过的题里，真人录音真播出来的有多少（aud 列 2026-12-03 才有，老数据为空） */
        audOk: n(t?.aud_ok),
        audBad: n(t?.aud_bad),
        // 老流水没有 mash 列，按输入补判之后可能比 SQL 的 SUM 多——取大的那个
        mashN: Math.max(n(t?.mash_n), (recent.results || []).filter((r: Row) => n(r.mash) === 1 || (r.mash == null && isMash(String(r.input || ''), String(r.word || ''), n(r.ms)))).length),
        // 重教了几道（2026-12-07）：这些不计分，数量本身说明「今天有几个词是真不会」
        reteachN: n(t?.reteach_n),
        breaks: bk.breaks.map(b => ({
          at: b.at, awayMin: b.awayMin, ret: b.ret, before: b.before, after: b.after || null,
        })),
        breaksStat: bk.stat,
        /* 有效时长：优先用 day_log（含思考间隙），没有就用逐题 ms 累加。
           后者偏小但一定有值——他从不动手结算，不能因此显示成 0 分钟。 */
        effSec: n(log?.eff_sec) || Math.round(n(t?.ms_sum) / 1000),
        segRuns: runs.map((r, i) => ({ ...r, live: i === runs.length - 1 })),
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
        seg: r.seg == null ? null : n(r.seg),
        segLabel: r.seg != null && planRows[n(r.seg)] ? String(planRows[n(r.seg)].label || '') : '',
        choice: r.choice == null ? '' : String(r.choice),
        aud: r.aud == null ? null : n(r.aud),
        re: r.re == null ? null : n(r.re),
        /*
         * 乱敲标记（2026-12-06）。mash 列是这一轮才加的，12-06 之前的流水都是 NULL，
         * 但那些行的 input 里明明写着 jjsyvmj / qwertyuioasf——不能因为列是新的，
         * 就说 12-05 那 17 道「都在认真拼」。老行按输入重判一遍（isMash 是纯函数），
         * 新行用当时记下的标记：标记还额外代表「这一条没算必做」。
         */
        mash: n(r.mash) === 1 || (r.mash == null && isMash(String(r.input || ''), String(r.word || ''), n(r.ms))),
        // 这一条是「重教通道」那一遍：看过词形之后遮住打的，不计分
        reteach: String(r.kind || '') === 'reteach',
        stuck: String(r.input || '') === '卡住跳过',
      })),
      /*
       * 这一天的全部逐题流水（2026-12-06）。recent 只给最后几条，
       * 家长要的是「那天到底做了什么」——一道都不少，按答题顺序。
       */
      detail: (recent.results || []).slice().reverse().map((r: Row) => ({
        seq: n(r.seq),
        kind: String(r.kind || ''),
        word: String(r.word || ''),
        cn: String(r.cn || ''),
        input: String(r.input || ''),
        correct: n(r.correct) === 1,
        peek: n(r.peek) === 1,
        ms: n(r.ms),
        at: n(r.at),
        seg: r.seg == null ? null : n(r.seg),
        segLabel: r.seg != null && planRows[n(r.seg)] ? String(planRows[n(r.seg)].label || '') : '',
        choice: r.choice == null ? '' : String(r.choice),
        aud: r.aud == null ? null : n(r.aud),
        re: r.re == null ? null : n(r.re),
        /*
         * 乱敲标记（2026-12-06）。mash 列是这一轮才加的，12-06 之前的流水都是 NULL，
         * 但那些行的 input 里明明写着 jjsyvmj / qwertyuioasf——不能因为列是新的，
         * 就说 12-05 那 17 道「都在认真拼」。老行按输入重判一遍（isMash 是纯函数），
         * 新行用当时记下的标记：标记还额外代表「这一条没算必做」。
         */
        mash: n(r.mash) === 1 || (r.mash == null && isMash(String(r.input || ''), String(r.word || ''), n(r.ms))),
        // 这一条是「重教通道」那一遍：看过词形之后遮住打的，不计分
        reteach: String(r.kind || '') === 'reteach',
        stuck: String(r.input || '') === '卡住跳过',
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
        /** 昨天那批：今天必考的词数 */
        batch: n(queue?.batch),
        /* 队列的来源和新鲜度：快照是设备推的（真），表是结算时写的（他从不结算，是旧的） */
        source: snapAt ? 'snapshot' : 'table',
        snapAt,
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
