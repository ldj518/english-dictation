/**
 * /api/reading —— 「看中文读英文」录音（2026-12-20）。
 *
 * POST { studentId, day, word, audio, ms? }  audio = dataURL(audio/webm|ogg|mp4|mpeg|wav;base64,...)
 *      → 存 R2（reading/<sid>/<day>/<词>-<uid>.<ext>）+ D1 daily_reads（同天同词覆盖：只留最后一段）；
 *        词必须在当天词包里（防乱传）。
 * GET  ?studentId=&day=  → { day, items:[{word, ms, at}] }
 * 音频本体由 /api/daily-media?studentId=&day=&word= 读（R2 → 浏览器 <audio>）。
 */
import { type Env, ok, fail, preflight, uid } from './_utils'

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const AUDIO_RE = /^data:audio\/(webm|ogg|mp4|mpeg|wav)(;codecs=[a-zA-Z0-9.,"\-]+)?;base64,([A-Za-z0-9+/=]+)$/
const MAX_AUDIO_CHARS = 2_400_000

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1', 500)
    const u = new URL(request.url)
    const sid = (u.searchParams.get('studentId') || '').trim()
    const day = (u.searchParams.get('day') || '').trim()
    if (!ID_RE.test(sid)) return fail('studentId 不对')
    if (!DAY_RE.test(day)) return fail('日期格式不对')
    const { results } = await env.DB.prepare(
      `SELECT word, ms, at FROM daily_reads WHERE student_id = ? AND day_key = ? ORDER BY at ASC`
    ).bind(sid, day).all<{ word: string; ms: number | null; at: number }>()
    return ok({ day, items: (results || []).map(r => ({ word: r.word, ms: r.ms || 0, at: r.at })) })
  } catch (e) {
    return fail('读取录音列表失败: ' + (e as Error).message, 500)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1', 500)
    if (!env.BUCKET) return fail('未绑定 R2（BUCKET）', 500)
    const b = await request.json() as { studentId?: string; day?: string; word?: string; audio?: string; ms?: number }
    const sid = String(b.studentId || '').trim()
    const day = String(b.day || '').trim()
    const word = String(b.word || '').trim()
    const audio = String(b.audio || '')
    if (!ID_RE.test(sid)) return fail('studentId 不对')
    if (!DAY_RE.test(day)) return fail('日期格式不对')
    if (!word || word.length > 60) return fail('词不对')
    if (!audio || audio.length > MAX_AUDIO_CHARS) return fail('录音太大或没有声音，重录一次', 400)
    const m = AUDIO_RE.exec(audio)
    if (!m) return fail('录音格式不支持', 400)
    const pack = await env.DB.prepare(
      `SELECT words_json FROM daily_packs WHERE student_id = ? AND day_key = ?`
    ).bind(sid, day).first<{ words_json: string }>()
    if (!pack) return fail('今天还没有词包', 404)
    let okWord = false
    try {
      const ws = JSON.parse(pack.words_json) as { word: string }[]
      okWord = ws.some(w => w.word === word)
    } catch { /* ignore */ }
    if (!okWord) return fail('这个词不在今天的词包里', 400)

    const kind = m[1]
    const ext = kind === 'mpeg' ? 'mp3' : (kind === 'mp4' ? 'm4a' : kind)
    const b64 = m[3]
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const mime = 'audio/' + kind
    const safe = word.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 30) + '-' + uid('r_')
    const key = `reading/${sid}/${day}/${safe}.${ext}`
    await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: mime } })
    const ms = Math.max(0, Math.min(60000, Math.round(Number(b.ms) || 0)))
    const now = Date.now()
    await env.DB.prepare(
      `INSERT INTO daily_reads (student_id, day_key, word, r2_key, mime, ms, at)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(student_id, day_key, word) DO UPDATE SET
         r2_key = excluded.r2_key, mime = excluded.mime, ms = excluded.ms, at = excluded.at`
    ).bind(sid, day, word, key, mime, ms, now).run()
    return ok({ saved: true, word, ms, at: now })
  } catch (e) {
    return fail('保存录音失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
