/**
 * POST /api/answer —— 逐题落库（v6）；v8 起支持批量。
 *
 * 为什么要这个接口：
 *   answers 表原来只在「结算」时由 /api/session 批量写，
 *   而 v5 的每日流水线（/today）根本不走结算——孩子中途退出，
 *   「今天错了哪几个词」一条记录都不留，家长后台只能看到分段耗时。
 *   现在答一题写一条：`session_id` 由客户端开局时生成，
 *   结算时 /api/session 会用同一个 id 重写一遍（先删后插），不会重复。
 *
 * v8 批量（为什么必须改）：
 *   国内访问 Cloudflare 落在洛杉矶，一次往返 1–9 秒、晚上还会超时。
 *   原来一题一请求 = 一场 30 题要 30 次跨境往返，手机一直在发请求、
 *   一直在掉电，还挤占真正要紧的请求（进度、音频）。
 *   现在客户端攒 5 题发一次，一趟写 5 条；离线就先塞本地队列。
 *
 * 请求体两种形态：
 *   单条：{ studentId, sessionId, dayKey?, word, cn?, input?, correct, seq?, ms?,
 *          attempts?, peek?, fast?, kind?, at? }
 *   批量：{ answers: [ 同上 ... ] }   ← 最多 50 条，超出截断
 *
 * 设计取舍：
 *  · 单条写入失败的代价必须小——客户端 fire-and-forget，不阻塞答题；
 *    所以这里的校验只挡「明显不合法」，不追求严格。批量里坏一条就跳过那条，
 *    不能让一条脏数据把另外四条也带下去。
 *  · peek（看答案）要如实记：它是「会选被记成会写」那批脏数据的源头，
 *    家长后台按 peek 比例一眼能看出这孩子是不是在瞎点。
 */
import { type Env, ok, fail, preflight, dayKey } from './_utils'

const SID_RE = /^s_[a-zA-Z0-9_]{6,40}$/

/**
 * 允许落库的题型（v7）。白名单而不是直接存：
 * 这一列要拿去 GROUP BY 出家长看的条形图，混进任意串就会多出
 * 「Other」这种没法解释的行。不认识的题型落空串，前端归到「未分型」。
 */
/**
 * 题型白名单。不在名单里的 kind 会被写成空串，家长端分型统计就丢了。
 * 2026-11-05 加 exam / verb / blank：期中冲刺三种题（默写词、过去式、句子填空）。
 * 不复用 spell 是因为拼写关的正确率要跟这三块分开看——
 * 一个考「词」，一个考「变形」，一个考「在句子里用」。
 *
 * 2026-12-09 加 reteach —— 这一条漏了整整两天。
 * 重教通道 12-07 晚上上线，客户端明明发的是 `kind: 'reteach'`，
 * 可这个白名单里没有它，服务端把 kind 归一成空串落库。
 * 后果：后台「重教 N 个词」恒为 0，detail 里那几条题型那一栏是空的；
 * 12-08 教了 brightly/stay in/such、12-09 教了 shine/Mid-Autumn/freezing，
 * 六条记录在库里全是空 kind，看起来像「重教根本没跑」。
 * **凡是客户端会发的新题型，必须同时加进这个白名单**，
 * 否则功能是好的、账是空的，最后会被当成没做。
 */
const KINDS = new Set(['flash', 'teach', 'pick', 'spell', 'sent', 'mean', 'paper', 'exam', 'verb', 'blank', 'reteach'])

/** 一次请求最多写多少条。50 条 × 14 参数远低于 D1 单语句上限，留足余量 */
const BATCH_MAX = 50

interface RawRow {
  studentId?: string; sessionId?: string; dayKey?: string
  word?: string; cn?: string; input?: string; correct?: boolean
  kind?: string
  seq?: number; ms?: number; attempts?: number; peek?: boolean; fast?: boolean; at?: number
  /** 幂等键（2026-12-03）：客户端生成，重发只存一行 */
  rid?: string
  /** 属于今天计划的第几段（0 起；-1 = 补充练习） */
  seg?: number
  /** 四选一 / 句意选择选的哪个选项 */
  choice?: string
  /** 音频是否真播出来：1 真人录音 / 0 系统朗读或被拦 */
  aud?: number
  /** 刚进学习场的标记：1 接断点 / 5 从头重做 / 3 开了新的一场 */
  re?: number
  /** 这一条是不是乱敲判错：1 = 是（不计必做，后台单独数） */
  mash?: number
}

/** 校验并归一一条；不合法返回 null（批量时跳过该条，不拖累整批） */
function norm(b: RawRow): (string | number | null)[] | null {
  const studentId = (b.studentId || '').trim()
  const word = (b.word || '').trim()
  if (!studentId || !word) return null

  const sessionId = SID_RE.test(String(b.sessionId || '')) ? String(b.sessionId) : ''
  if (!sessionId) return null

  const at = Number.isFinite(b.at) ? Number(b.at) : Date.now()
  const dk = String(b.dayKey || '').trim() || dayKey(at)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) return null

  const kind = KINDS.has(String(b.kind || '')) ? String(b.kind) : ''
  const int = (v: unknown, lo: number, hi: number) => {
    const x = Math.round(Number(v))
    return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : null
  }
  const rid = String(b.rid || '').trim()
  const aud = int(b.aud, 0, 1)

  return [
    sessionId, studentId, dk, at, word.slice(0, 60), (b.cn || '').slice(0, 120),
    (b.input || '').slice(0, 200), b.correct ? 1 : 0,
    Math.max(0, Math.round(b.seq || 0)),
    Math.max(0, Math.round(b.ms || 0)),
    Math.max(1, Math.round(b.attempts || 1)),
    b.peek ? 1 : 0, b.fast ? 1 : 0, kind,
    // 幂等键只认字母数字、40 字以内；不合法的当没带
    /^[A-Za-z0-9_-]{6,40}$/.test(rid) ? rid : null,
    int(b.seg, -1, 60),
    b.choice ? String(b.choice).slice(0, 120) : null,
    aud,
    int(b.re, 0, 9),
    // 乱敲标记：只认 1（别的值当没带），老客户端不传就是 NULL
    b.mash ? 1 : null,
  ]
}

/*
 * INSERT OR IGNORE：同一条作答重发（客户端超时但服务端已经写进去了）只存一行。
 * 靠的是 answers(student_id, rid) 上的唯一索引——rid 为 NULL 的老数据不受影响
 * （SQLite 里 NULL 互不相等）。
 *
 * 为什么必须有：2045 条流水里有 37 条重复，12-02 的 `pick genie` 存了 6 遍。
 * 跨境一趟 1–9 秒，客户端超时后又用 sendBeacon 补发一遍，服务端两遍都写进去了。
 * 重复行会直接把题数、首答正确率全带偏。
 */
const SQL = `INSERT OR IGNORE INTO answers
  (session_id, student_id, day_key, at, word, cn, input, correct, seq, ms, attempts, peek, fast, kind,
   rid, seg, choice, aud, re, mash)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const body = await request.json() as RawRow & { answers?: RawRow[] }

    // 批量：坏一条跳一条；一条都不合法才报错
    const list = Array.isArray(body.answers) ? body.answers.slice(0, BATCH_MAX) : [body]
    const rows = list.map(norm).filter((r): r is (string | number | null)[] => !!r)
    if (!rows.length) return fail(list.length ? '没有一条作答合法' : '缺少 word')

    if (rows.length === 1) {
      await env.DB.prepare(SQL).bind(...rows[0]).run()
    } else {
      // D1 batch 走一次往返：国内网络下这是 5 次跨境变 1 次的关键
      await env.DB.batch(rows.map(r => env.DB.prepare(SQL).bind(...r)))
    }

    return ok({ n: rows.length, skipped: list.length - rows.length })
  } catch (e) {
    return fail('写入作答失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
