/**
 * GET /api/daily-media —— 从 R2 读每日听写的照片 / 录音（家长核对、回放用）。
 *   ?studentId=&day=&attempt=0&slot=a|b   → 该遍 A/B 卷照片
 *   ?studentId=&day=&word=xxx             → 该词朗读录音
 */
import { type Env, fail, preflight } from './_utils'

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

function bad(msg: string, status = 400) {
  return new Response(JSON.stringify({ ok: false, error: msg }), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB || !env.BUCKET) return fail('未绑定 D1/R2', 500)
    const u = new URL(request.url)
    const sid = (u.searchParams.get('studentId') || '').trim()
    const day = (u.searchParams.get('day') || '').trim()
    if (!ID_RE.test(sid)) return fail('studentId 不对')
    if (!DAY_RE.test(day)) return fail('日期格式不对')
    const word = (u.searchParams.get('word') || '').trim()
    let key = ''
    let type = ''
    if (word) {
      const r = await env.DB.prepare(
        `SELECT r2_key, mime FROM daily_reads WHERE student_id = ? AND day_key = ? AND word = ?`
      ).bind(sid, day, word).first<{ r2_key: string; mime: string | null }>()
      if (!r) return bad('没有这段录音', 404)
      key = r.r2_key
      type = r.mime || 'audio/webm'
    } else {
      const attempt = Number(u.searchParams.get('attempt'))
      const slot = u.searchParams.get('slot') === 'b' ? 'b' : 'a'
      if (!Number.isInteger(attempt) || attempt < 0 || attempt > 9) return bad('attempt 不对')
      const r = await env.DB.prepare(
        `SELECT photo_a_key, photo_b_key FROM daily_attempts WHERE student_id = ? AND day_key = ? AND attempt = ?`
      ).bind(sid, day, attempt).first<{ photo_a_key: string | null; photo_b_key: string | null }>()
      if (!r) return bad('没有这一遍', 404)
      key = (slot === 'b' ? r.photo_b_key : r.photo_a_key) || ''
      type = 'image/jpeg'
      if (!key) return bad('没有照片', 404)
    }
    const obj = await env.BUCKET.get(key)
    if (!obj) return bad('文件不存在', 404)
    const headers = new Headers()
    headers.set('Content-Type', (obj as unknown as { httpMetadata?: { contentType?: string } }).httpMetadata?.contentType || type)
    headers.set('Cache-Control', 'private, max-age=3600')
    return new Response(obj.body as unknown as BodyInit, { status: 200, headers })
  } catch (e) {
    return fail('读取文件失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
