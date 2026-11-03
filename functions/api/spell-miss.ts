/**
 * GET /api/spell-miss?studentId=p1&days=14
 *
 * 返回「拼写这一关没过」的词，供纸笔段选词（v11）。
 *
 * 为什么不只靠客户端记：孩子 11-03 之前拼错的词，本地一个字都没有
 * （那版代码还不记这个），可到期池里明明躺着这些词、`succeed in doing sth`
 * 磨了 26 秒还是错。真正的账在 answers 表里——kind='spell' 的流水一条不缺，
 * 直接算就行，不用等新版本跑一天攒出来。
 *
 * 判定用「首答」不用「最终」：
 *   一个词当天第一次拼不出来，后面照着首字母提示补对了，那是提示的功劳。
 *   纸笔段要练的是「看到中文能不能独立写出来」，所以首答错就算没过。
 *
 * 判定取「最近一个有拼写记录的那天」：
 *   昨天错了、今天首答对了 → 今天已经会写了，不该再进纸笔。
 *   今天首答错了 → 进。
 */

import { type Env, ok, fail, preflight, dayKey } from './_utils'

/** 往前看几天：再久以前的错记录已经不说明现在写不写得出来 */
const MAX_DAYS = 60

export const onRequestOptions = () => preflight()

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const sid = (url.searchParams.get('studentId') || '').trim()
  if (!sid || sid.length > 32) return fail('studentId 必填')
  const days = Math.min(MAX_DAYS, Math.max(1, Number(url.searchParams.get('days') || 14)))

  // 往前推 days 天（按北京日切，和 answers.day_key 的口径一致）
  const since = dayKey(Date.now() - days * 86400_000)

  const rs = await env.DB.prepare(
    `SELECT word, day_key, correct, at
       FROM answers
      WHERE student_id = ? AND kind = 'spell' AND day_key >= ?
      ORDER BY day_key ASC, at ASC`
  ).bind(sid, since).all<{ word: string; day_key: string; correct: number; at: number }>()

  /*
   * 纸笔判对过的词要放过，但「判对」得比「拼错」更晚才算数。
   *
   * 一开始用的是「近 3 天纸笔判对过」这么一个时间窗，是错的：
   * 窗口一过，那个词的拼写错记录还在，它就又回来了——纸上写对三天、
   * 第四天再写一遍，永远出不去。
   * 按时间戳比就干净了：先拼错、后纸笔写对 → 会写了；先纸笔写对、后拼错 → 还是不会写。
   */
  const paperOk = await env.DB.prepare(
    `SELECT word, MAX(at) AS at FROM answers
      WHERE student_id = ? AND kind = 'paper' AND correct = 1
      GROUP BY word`
  ).bind(sid).all<{ word: string; at: number }>()
  const writtenAt = new Map((paperOk.results || []).map(r => [r.word, r.at || 0]))

  const rows = rs.results || []
  /** 每个词「最近一天的首答」：word -> { day, ok, at } */
  const latest = new Map<string, { day: string; ok: boolean; at: number }>()
  const firstSeenOfDay = new Set<string>()

  for (const r of rows) {
    const k = `${r.word}|${r.day_key}`
    if (firstSeenOfDay.has(k)) continue     // 同一天只认首答
    firstSeenOfDay.add(k)
    const cur = latest.get(r.word)
    // 行是按 day_key、at 升序来的，后到的就是更近的一天
    if (!cur || r.day_key >= cur.day) {
      latest.set(r.word, { day: r.day_key, ok: !!r.correct, at: r.at || 0 })
    }
  }

  const miss = [...latest.entries()]
    // 拼错之后在纸上写对过 → 已经会写了，别再进纸笔
    .filter(([word, v]) => !v.ok && !((writtenAt.get(word) || 0) > v.at))
    .map(([word, v]) => ({ word, day: v.day }))
    // 错得越近越该练
    .sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? 1 : -1))
    .slice(0, 30)

  return ok({ miss, days, since })
}
