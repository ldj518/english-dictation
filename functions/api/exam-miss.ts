/**
 * GET /api/exam-miss?studentId=p1&day=2026-11-05
 *
 * 那天期中冲刺里**首答就错**的默写词，按他答题的先后返回。
 *
 * 为什么要服务端：11-05 晚上第 1 档的错词只活在浏览器里，
 * 而第 2 天要在页面上把它们捡回来重考（`retryStepsOf`）。
 * 那晚的账在修好之前没有落进 localStorage，只能从 answers 表里捞。
 *
 * 口径和别处一致：同一个词同一天只认**第一条**。
 * 后面那些「对」多半是照着屏幕上的答案敲的，不算数。
 */

import { type Env, ok, fail, preflight } from './_utils'

export const onRequestOptions = () => preflight()

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const sid = (url.searchParams.get('studentId') || '').trim()
  const day = (url.searchParams.get('day') || '').trim()
  if (!sid || sid.length > 32) return fail('studentId 必填')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail('day 要 yyyy-mm-dd')

  const rs = await env.DB.prepare(
    `SELECT word, correct, at
       FROM answers
      WHERE student_id = ? AND day_key = ? AND kind = 'exam'
      ORDER BY at ASC`
  ).bind(sid, day).all<{ word: string; correct: number; at: number }>()

  const seen = new Set<string>()
  const words: string[] = []
  for (const r of rs.results || []) {
    if (!r.word || seen.has(r.word)) continue
    seen.add(r.word)
    if (!r.correct) words.push(r.word)
  }

  return ok({ day, words })
}
