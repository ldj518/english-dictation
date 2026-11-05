/**
 * GET /api/spell-miss?studentId=p1&days=14
 *
 * 返回「这个孩子还写不出来的词」。两个地方用它：
 *   · 纸笔段选词（v11）——全流程唯一练「写」的地方，写谁比写几个重要
 *   · 错词补写页（v12）——一天里的第二场，纸上再写一遍
 *
 * 为什么算在服务端：孩子 11-03 之前拼错的词，客户端一个字都没有
 * （那版代码还不记这个），可 `succeed in doing sth` 磨了 26 秒还是错。
 * 真正的账在 answers 表里，直接算就行，不用等新版本跑一天攒出来。
 *
 * 判定规则（一句话）：**最后一次失败，比最后一次成功更晚**。
 *   · 失败 = 拼写关的首答错，或者纸笔判错
 *   · 成功 = 拼写关的首答对，或者纸笔判对
 *   · 拼写只认当天首答——后面照着首字母提示补对，那是提示的功劳
 *
 * 为什么用时间戳比大小、而不是「近 N 天判对过」这种时间窗：
 *   窗口一过，旧错记还在，词又回来了——纸上写对三天、第四天再写一遍，
 *   永远出不去。按先后比才干净：先错后对 → 会写了；先对后错 → 还是不会。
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
    `SELECT word, day_key, kind, correct, at
       FROM answers
      WHERE student_id = ? AND kind IN ('spell', 'paper') AND day_key >= ?
      ORDER BY day_key ASC, at ASC`
  ).bind(sid, since).all<{ word: string; day_key: string; kind: string; correct: number; at: number }>()

  const rows = rs.results || []

  /** 每个词最后一次失败的 at 与那天 */
  const lastBad = new Map<string, { at: number; day: string }>()
  /** 每个词最后一次成功的 at */
  const lastOk = new Map<string, number>()
  /** 拼写只认当天首答：同一个词同一天的第二条及以后直接跳过 */
  const spellSeen = new Set<string>()

  for (const r of rows) {
    const at = r.at || 0
    const isOk = !!r.correct

    if (r.kind === 'spell') {
      const k = `${r.word}|${r.day_key}`
      if (spellSeen.has(k)) continue
      spellSeen.add(k)
    }

    if (isOk) {
      if (at > (lastOk.get(r.word) || 0)) lastOk.set(r.word, at)
    } else {
      const cur = lastBad.get(r.word)
      // 行是按 day_key、at 升序的，后到即更近；同刻也算（同批提交）
      if (!cur || at >= cur.at) lastBad.set(r.word, { at, day: r.day_key })
    }
  }

  const miss = [...lastBad.entries()]
    .filter(([word, bad]) => bad.at > (lastOk.get(word) || 0))
    .map(([word, bad]) => ({ word, day: bad.day }))
    // 错得越近越该练
    .sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? 1 : -1))
    .slice(0, 30)

  return ok({ miss, days, since })
}
