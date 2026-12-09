/**
 * /api/progress —— 孩子进度快照（跨设备同步，v2.6）。
 *
 * 之前进度只存 localStorage（换设备/重装=清零），名字等身份档案也只推不拉。
 * 本接口把每个孩子的完整进度 JSON 存 D1，任何设备改动后推送、
 * 打开时拉取做字段级合并（见 src/lib/sync.ts）——本地仍是第一真相源，
 * 云端快照挂了也不影响使用。
 *
 * GET  ?studentId=p1   → { ok, data, updatedAt }
 * POST { studentId, data } → upsert（服务端时间戳）
 */
import { type Env, ok, fail, preflight } from './_utils'

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/

/** 快照里一个词的状态（只关心落库要用的字段） */
interface WordRow {
  S?: number
  due?: string
  lapses?: number
  streak?: number
  master?: number
  ok?: number
  n?: number
  at?: number
  /** 上次重教是哪天（2026-12-09）。重教通道的 3 天冷却靠它，不带就会反复教同一批词 */
  rt?: string
}

/** 北京日 yyyy-mm-dd（UTC+8，不用考虑夏令时） */
function bjDay(ts: number): string {
  return new Date(ts + 8 * 3600_000).toISOString().slice(0, 10)
}

async function ensureTable(env: Env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS progress_snapshots (
       student_id TEXT PRIMARY KEY,
       data TEXT NOT NULL,
       updated_at INTEGER NOT NULL
     )`
  ).bind().run()
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1（DB）', 500)
    await ensureTable(env)
    const sid = new URL(request.url).searchParams.get('studentId') || ''
    if (!ID_RE.test(sid)) return fail('非法 studentId', 400)
    // v6.1：断档判定不能只看快照里的 lastDay。
    // 「每日计划」那条线（第 N/37 天）不写 lastDay，日账只落在 sessions 表，
    // 结果线上 p1 学到 10-25，lastDay 却停在 10-07 → 被判断档 22 天 → 天天重启档。
    // 这里把 sessions 的最后一天一并返回，前端合并进断档计算。
    let lastActiveDay: string | null = null
    // v7：真实手速回填。
    // 排课要拿「每题多少秒」把目标时长换成题量，而 /today 的日账（dayLog）是
    // 新流程上线之后才有的——p1 的历史全在 sessions 表里，前端读不到，
    // 于是一直按默认 20 秒排。可他真实是 13.4 秒：题量被低估三分之一。
    // 这里把近 7 天 sessions 的秒数/题数一起返回，前端存进快照当兜底，
    // 等新日账攒够 10 题再自动被本地数据接管。
    let recentPace: { sec: number; q: number; days: number } | null = null
    try {
      const s = await env.DB.prepare(
        `SELECT MAX(day_key) AS d FROM sessions WHERE student_id = ?`
      ).bind(sid).first<{ d: string | null }>()
      lastActiveDay = s?.d || null
      const p = await env.DB.prepare(
        `SELECT SUM(seconds) AS sec, SUM(total) AS q, COUNT(DISTINCT day_key) AS days
         FROM sessions
         WHERE student_id = ? AND day_key >= date('now', '+8 hour', '-6 day')`
      ).bind(sid).first<{ sec: number | null; q: number | null; days: number | null }>()
      if (p && Number(p.q) > 0) {
        recentPace = { sec: Number(p.sec || 0), q: Number(p.q || 0), days: Number(p.days || 0) }
      }
    } catch {
      // sessions 表尚未建立（全新库）时忽略，不影响主流程
    }
    const row = await env.DB.prepare(
      `SELECT data, updated_at FROM progress_snapshots WHERE student_id = ?`
    ).bind(sid).first<{ data: string; updated_at: number }>()
    if (!row) return ok({ data: null, updatedAt: null, lastActiveDay, recentPace })
    let data: unknown = null
    try { data = JSON.parse(row.data) } catch { data = null }
    return ok({ data, updatedAt: row.updated_at, lastActiveDay, recentPace })
  } catch (e) {
    return fail('读取失败: ' + (e as Error).message, 500)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1（DB）', 500)
    await ensureTable(env)
    const body = await request.json() as { studentId?: string; data?: unknown }
    const sid = (body.studentId || '').trim()
    if (!ID_RE.test(sid)) return fail('非法 studentId', 400)
    if (!body.data || typeof body.data !== 'object') return fail('缺少 data')
    const json = JSON.stringify(body.data)
    if (json.length > 2_000_000) return fail('快照过大', 413)
    await env.DB.prepare(
      `INSERT INTO progress_snapshots (student_id, data, updated_at) VALUES (?,?,?)
       ON CONFLICT(student_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(sid, json, Date.now()).run()

    /*
     * 顺带把「今天变动过的词」落到 word_state。
     *
     * /api/day 只在**结算**时推词状态，而且改之前只推本场碰过的词。
     * 孩子一天分三场做、第二场没点结算就退出，那一场的词就只活在
     * progress_snapshots 的 JSON 里，家长后台（读 word_state 表）查不到——
     * 2026-10-31 的 duckling / go away / swan 就是这么丢的。
     *
     * 快照本来就每 15 秒推一次全量 JSON，顺手把今天动过的词写一遍，
     * 成本是几十条 upsert（D1 免费额度远够）。只写「at 是今天」的词，
     * 避免每次快照把 300 多个历史词全刷一遍。
     *
     * 两条硬约束（2026-10-31 踩过）：
     *  ① 必须按 at 从新到旧取，不能简单 slice(0,120)——词一多就会漏掉一半，
     *     漏掉的词留在表里是旧值，看起来像「数据没同步」。
     *  ② 必须带 WHERE excluded.updated_at >= word_state.updated_at。
     *     每台设备的快照进度不一样，旧设备一推就等于把表回退；
     *     加了这条件之后只有「更新的快照」能覆盖，晚到的旧快照自动作废。
     */
    const ws = (body.data as { wordState?: Record<string, WordRow> }).wordState
    if (ws) {
      const today = bjDay(Date.now())
      const rows = Object.entries(ws)
        .filter(([, v]) => v && v.due && Number(v.at) > 0 && bjDay(Number(v.at)) === today)
        .sort((a, b) => Number(b[1].at) - Number(a[1].at))
        .slice(0, 300)
      for (let i = 0; i < rows.length; i += 90) {
        const stmts = rows.slice(i, i + 90).map(([word, v]) =>
          env.DB.prepare(
            `INSERT INTO word_state
               (student_id, word, s, due_day, lapses, streak, master, ok_n, all_n, rt, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(student_id, word) DO UPDATE SET
               s = excluded.s, due_day = excluded.due_day, lapses = excluded.lapses,
               streak = excluded.streak, master = excluded.master,
               ok_n = excluded.ok_n, all_n = excluded.all_n,
               -- rt 是「上次重教是哪天」，不是这一条的值。设备没带就保留表里原来的，
               -- 否则一次普通复习就能把 3 天冷却洗掉，同一批词会被反复当新的教。
               rt = COALESCE(excluded.rt, word_state.rt),
               updated_at = excluded.updated_at
             WHERE excluded.updated_at >= word_state.updated_at`
          ).bind(
            sid, word,
            Number.isFinite(v.S) ? Number(v.S) : 1, v.due,
            Math.max(0, v.lapses || 0), Math.max(0, v.streak || 0),
            Math.max(0, Math.min(2, v.master || 0)),
            Math.max(0, v.ok || 0), Math.max(0, v.n || 0),
            v.rt || null, Number(v.at) || Date.now()
          )
        )
        if (stmts.length) await env.DB.batch(stmts)
      }
    }

    return ok({ studentId: sid })
  } catch (e) {
    return fail('保存失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
