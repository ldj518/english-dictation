/**
 * /api/daily-grade —— 每日听写的照片 + 自己判 + 家长核对改判（2026-12-20）。
 *
 * 孩子端（不调大模型）：
 *   POST {action:'a-photo', studentId, day, attempt, image}   A 卷（听音写）拍照 → 存 R2，只回执，不给答案
 *   POST {action:'b-photo', ...}                              B 卷（看中文写）拍照 → 存 R2（必须先交过 A 卷）
 *   POST {action:'self-grade', ..., marksA:[bool], marksB:[bool]}
 *        → 孩子自己判（✓/✗ 按题号）；attempt 0（正式遍）写 word_state/快照/spellMiss（判前状态存 prev_states_json）；
 *          attempt>0（加练）只留档，不改 word_state、不计分。
 * 家长端（daily.html 家长模式解锁后调用）：
 *   POST {action:'audit', studentId, day, attempt, marksA, marksB}
 *        → 按「判前状态快照 + 最终对错」重算（对↔错翻转都从同一头算），写回 word_state/快照；记 audit_json/audit_changed
 *   GET  ?studentId=&day=  → 当天每一遍：自判/改判/照片有无/码 → 家长按日期核对
 */
import { type Env, ok, fail, preflight } from './_utils'
import { gradeSelfMarks, DAILY_MAX_ATTEMPTS, type CoreWord } from './_dailyCore'
import { readPrevStates, applyDailyResult, type StateSnap } from './_dailyStore'

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const IMG_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/
const MAX_IMG_CHARS = 7_000_000

interface PackRow { student_id: string; day_key: string; n: number; words_json: string }
interface AttemptRow {
  student_id: string; day_key: string; attempt: number
  code: string; zh_code: string
  study_order_json: string; listen_json: string; zh_json: string
  phase: string; study_at: number
  photo_a_key: string | null; photo_b_key: string | null
  self_json: string | null; self_at: number | null; prev_states_json: string | null
  official_at: number | null; audit_json: string | null; audit_at: number | null
  audit_changed: number | null
}

function parseJson<T>(s: string, fallback: T): T {
  try { const v = JSON.parse(s) as T; return v ?? fallback } catch { return fallback }
}
function boolList(v: unknown, n: number): boolean[] | null {
  if (!Array.isArray(v) || v.length !== n) return null
  return v.map(x => x === true || x === 1 || x === '1' || x === 'true')
}
function decodeDataUrl(s: string, re: RegExp): { mime: string; bytes: Uint8Array } | null {
  const m = re.exec(s)
  if (!m) return null
  try {
    const bin = atob(m[2])
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const mime = s.slice(5, s.indexOf(';base64,'))
    return { mime, bytes }
  } catch { return null }
}

async function readPack(env: Env, sid: string, day: string): Promise<PackRow | null> {
  return await env.DB.prepare(
    `SELECT student_id, day_key, n, words_json FROM daily_packs WHERE student_id = ? AND day_key = ?`
  ).bind(sid, day).first<PackRow>()
}
async function readAttempts(env: Env, sid: string, day: string): Promise<AttemptRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM daily_attempts WHERE student_id = ? AND day_key = ? ORDER BY attempt ASC`
  ).bind(sid, day).all<AttemptRow>()
  return results || []
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1', 500)
    const u = new URL(request.url)
    const sid = (u.searchParams.get('studentId') || '').trim()
    const day = (u.searchParams.get('day') || '').trim()
    if (!ID_RE.test(sid)) return fail('studentId 不对')
    if (!DAY_RE.test(day)) return fail('日期格式不对')
    const pack = await readPack(env, sid, day)
    if (!pack) return ok({ day, words: [], attempts: [] })
    const words = parseJson<CoreWord[]>(pack.words_json, [])
    const rows = await readAttempts(env, sid, day)
    return ok({
      day,
      words,
      attempts: rows.map(a => ({
        attempt: a.attempt,
        // 升级前旧版判的（没有判前状态快照）只能看不能自动改判（重算会拿已判过的状态当起点）
        canAudit: a.attempt > 0 || !!a.prev_states_json,
        code: a.code,
        zhCode: a.zh_code,
        study: parseJson<number[]>(a.study_order_json, []),
        listen: parseJson<number[]>(a.listen_json, []),
        zh: parseJson<number[]>(a.zh_json, []),
        phase: a.phase,
        studyAt: a.study_at,
        hasA: !!a.photo_a_key,
        hasB: !!a.photo_b_key,
        self: parseJson<unknown>(a.self_json || '', null),
        audit: parseJson<unknown>(a.audit_json || '', null),
        selfAt: a.self_at || null,
        auditAt: a.audit_at || null,
        auditChanged: Number(a.audit_changed) || 0,
        official: !!a.official_at,
      })),
    })
  } catch (e) {
    return fail('读取记录失败: ' + (e as Error).message, 500)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.DB) return fail('未绑定 D1', 500)
    const b = await request.json() as Record<string, unknown>
    const action = String(b.action || '')
    const sid = String(b.studentId || '').trim()
    const day = String(b.day || '').trim()
    const attempt = Number(b.attempt)
    if (!ID_RE.test(sid)) return fail('studentId 不对')
    if (!DAY_RE.test(day)) return fail('日期格式不对')
    if (!Number.isInteger(attempt) || attempt < 0 || attempt > DAILY_MAX_ATTEMPTS) return fail('轮次不对')

    const pack = await readPack(env, sid, day)
    if (!pack) return fail('今天还没有词包，先打开今天的练习页', 404)
    const words = parseJson<CoreWord[]>(pack.words_json, [])
    const n = words.length
    if (!n) return fail('词包是空的', 500)
    const attempts = await readAttempts(env, sid, day)
    const latest = attempts[attempts.length - 1] || null
    const row = attempts.find(a => a.attempt === attempt) || null
    const now = Date.now()

    /* ── 拍照（A 卷 / B 卷）：只收照片，不给任何对错/答案 ── */
    if (action === 'a-photo' || action === 'b-photo') {
      if (!latest || latest.attempt !== attempt) return fail('这一遍已不是当前遍，刷新后再试', 409)
      if (!env.BUCKET) return fail('未绑定 R2（BUCKET），照片存不了', 500)
      const image = typeof b.image === 'string' ? b.image : ''
      if (!image || image.length > MAX_IMG_CHARS) return fail('照片太大或没传上来，重拍一张', 400)
      const dec = decodeDataUrl(image, IMG_RE)
      if (!dec) return fail('照片格式不对（要 jpg/png）', 400)
      const slot = action === 'a-photo' ? 'a' : 'b'
      if (slot === 'b' && !latest.photo_a_key) return fail('先交 A 卷（听音写）的照片，再交 B 卷', 409)
      if (latest.phase === 'study') return fail('先点「开始听写」再拍照交卷', 409)
      if (latest.phase === 'done') return fail('这一遍已经判完了', 409)
      const ext = dec.mime.includes('png') ? 'png' : (dec.mime.includes('webp') ? 'webp' : 'jpg')
      const key = `daily/${sid}/${day}/${slot}-${attempt}-${now}.${ext}`
      await env.BUCKET.put(key, dec.bytes, { httpMetadata: { contentType: dec.mime } })
      await env.DB.prepare(
        slot === 'a'
          ? `UPDATE daily_attempts SET photo_a_key = ?, a_at = ?, updated_at = ? WHERE student_id = ? AND day_key = ? AND attempt = ?`
          : `UPDATE daily_attempts SET photo_b_key = ?, b_at = ?, updated_at = ? WHERE student_id = ? AND day_key = ? AND attempt = ?`
      ).bind(key, now, now, sid, day, attempt).run()
      return ok({ part: slot === 'a' ? 'listen' : 'zh', received: true, attempt })
    }

    /* ── 自己判（✓/✗）：正式遍写状态，加练只留档 ── */
    if (action === 'self-grade') {
      if (!latest || latest.attempt !== attempt) return fail('这一遍已不是当前遍，刷新后再试', 409)
      if (latest.phase === 'study') return fail('还没进入听写', 409)
      if (latest.phase === 'done' || latest.self_at) return fail('这一遍已经判过了', 409)
      if (!latest.photo_a_key || !latest.photo_b_key) return fail('先把 A 卷、B 卷都拍照交上来，再自己判对错', 409)
      const marksA = boolList(b.marksA, n)
      const marksB = boolList(b.marksB, n)
      if (!marksA || !marksB) return fail('对错没判完（每一题都要选 ✓ 或 ✗）', 400)
      const listen = parseJson<number[]>(latest.listen_json, [])
      const zh = parseJson<number[]>(latest.zh_json, [])
      const g = gradeSelfMarks(words, listen, zh, marksA, marksB)
      const payload = {
        marksA, marksB,
        wordStatus: g.wordStatus,
        bothOkN: g.bothOkN, listenOkN: g.listenOkN, zhOkN: g.zhOkN,
        penalties: g.penalties, penaltyTotal: g.penaltyTotal,
      }
      let prevStates: Record<string, StateSnap> = {}
      let saved = false, savedN = 0, nextDue = ''
      const nextDay = (() => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) })()
      if (attempt === 0) {
        prevStates = await readPrevStates(env, sid, words.map(w => w.word))
        await env.DB.prepare(
          `UPDATE daily_attempts SET self_json = ?, self_at = ?, prev_states_json = ?,
             official_at = COALESCE(official_at, ?), phase = 'done', updated_at = ?
           WHERE student_id = ? AND day_key = ? AND attempt = ?`
        ).bind(JSON.stringify(payload), now, JSON.stringify(prevStates), now, now, sid, day, attempt).run()
        const out = await applyDailyResult(env, sid, day, g.wordStatus, prevStates, now)
        saved = out.saved; savedN = out.savedN; nextDue = out.nextDue
      } else {
        await env.DB.prepare(
          `UPDATE daily_attempts SET self_json = ?, self_at = ?, phase = 'done', updated_at = ?
             WHERE student_id = ? AND day_key = ? AND attempt = ?`
        ).bind(JSON.stringify(payload), now, now, sid, day, attempt).run()
        nextDue = nextDay
      }
      const after = await readAttempts(env, sid, day)
      return ok({
        attempt, official: attempt === 0, officialDone: after.some(a => a.attempt === 0 && !!a.official_at),
        ...g, saved, savedN, nextDue,
      })
    }

    /* ── 家长核对改判 ── */
    if (action === 'audit') {
      if (!row || !row.self_at || !row.self_json) return fail('这一遍孩子还没自己判分', 409)
      if (attempt === 0 && !row.prev_states_json) {
        return fail('这一遍是升级前旧版判的（没有判前快照），不能自动重算改判；请直接对照答案人工核对，明天起新流程可改判', 409)
      }
      const marksA = boolList(b.marksA, n)
      const marksB = boolList(b.marksB, n)
      if (!marksA || !marksB) return fail('改判没交完整（每一题都要有对错）', 400)
      const listen = parseJson<number[]>(row.listen_json, [])
      const zh = parseJson<number[]>(row.zh_json, [])
      const g = gradeSelfMarks(words, listen, zh, marksA, marksB)
      const self = parseJson<{ marksA?: unknown[]; marksB?: unknown[] }>(row.self_json, {})
      const selfA = Array.isArray(self.marksA) ? self.marksA : []
      const selfB = Array.isArray(self.marksB) ? self.marksB : []
      let changed = 0
      for (let k = 0; k < n; k++) {
        if (!!selfA[k] !== !!marksA[k]) changed++
        if (!!selfB[k] !== !!marksB[k]) changed++
      }
      const payload = {
        marksA, marksB,
        wordStatus: g.wordStatus,
        bothOkN: g.bothOkN, listenOkN: g.listenOkN, zhOkN: g.zhOkN,
        penalties: g.penalties, penaltyTotal: g.penaltyTotal,
      }
      let saved = false, savedN = 0, nextDue = ''
      const nextDay = (() => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) })()
      if (attempt === 0) {
        let prev = parseJson<Record<string, StateSnap>>(row.prev_states_json || '', {})
        if (!Object.keys(prev).length) prev = await readPrevStates(env, sid, words.map(w => w.word))
        const out = await applyDailyResult(env, sid, day, g.wordStatus, prev, now)
        saved = out.saved; savedN = out.savedN; nextDue = out.nextDue
      } else {
        nextDue = nextDay
      }
      await env.DB.prepare(
        `UPDATE daily_attempts SET audit_json = ?, audit_at = ?, audit_by = ?, audit_changed = ?, updated_at = ?
           WHERE student_id = ? AND day_key = ? AND attempt = ?`
      ).bind(JSON.stringify(payload), now, String(b.auditBy || 'parent').slice(0, 20), changed, now, sid, day, attempt).run()
      return ok({
        attempt, official: attempt === 0, changed,
        ...g, saved, savedN, nextDue,
      })
    }

    return fail('未知操作')
  } catch (e) {
    return fail('保存失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
