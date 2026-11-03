/**
 * /api/paper-shots —— 纸笔段的照片＋自评留底（v9）。
 *
 * POST 三种动作，靠 body.action 区分：
 *   （缺省）创建：{studentId, dayKey, photoKey, segIndex, words:[{word,cn}]}
 *             → 必须先于判分发生。照片和词表先落地，判分页才打开，
 *               这样他没法「看完答案改本子再拍」。
 *   marks  回写自评：{shotId, marks:[{word,ok}], rightN, totalN}
 *   audit  家长改判：{shotId, word, from, to}
 *          改判同时修正 answers 里那一条的 correct，否则家长页「分型正确率」
 *          和纸笔留底会互相打架。
 *
 * GET ?studentId=&day= 取某天的全部留底。
 */
import { type Env, ok, fail, preflight, uid, dayKey } from './_utils'

interface WordRow {
  word: string
  cn: string
  ok: boolean | null
  parentOk?: boolean | null
}

interface AuditRow {
  at: number
  word: string
  from: boolean | null
  to: boolean | null
}

const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/

/** 北京日期。due_day 全站都是 UTC+8 的 yyyy-mm-dd，别用服务器本地时区 */
function bjDay(ts: number): string {
  return new Date(ts + 8 * 3600_000).toISOString().slice(0, 10)
}

function parseJson<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string') return fallback
  try {
    const v = JSON.parse(s) as T
    return v ?? fallback
  } catch {
    return fallback
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const b = await request.json() as Record<string, unknown>
    const action = (b.action as string) || 'create'
    const now = Date.now()

    /* ── 家长改判 ── */
    if (action === 'audit') {
      const shotId = String(b.shotId || '')
      const word = String(b.word || '')
      if (!shotId || !word) return fail('缺少 shotId 或 word')
      const row = await env.DB.prepare(
        `SELECT words, audit, student_id, day_key FROM paper_shots WHERE id = ?`
      ).bind(shotId).first<{ words: string; audit: string; student_id: string; day_key: string }>()
      if (!row) return fail('记录不存在', 404)

      const words = parseJson<WordRow[]>(row.words, [])
      const audit = parseJson<AuditRow[]>(row.audit, [])
      const hit = words.find(w => w.word === word)
      if (!hit) return fail('这次纸笔里没有这个词')

      const from = hit.ok
      const to = !!b.to
      hit.parentOk = to
      audit.push({ at: now, word, from, to })

      const rightN = words.filter(w => (w.parentOk ?? w.ok) === true).length
      await env.DB.prepare(
        `UPDATE paper_shots SET words = ?, audit = ?, right_n = ? WHERE id = ?`
      ).bind(JSON.stringify(words), JSON.stringify(audit), rightN, shotId).run()

      // 分型正确率读的是 answers，不同步的话家长页两处数字对不上
      await env.DB.prepare(
        `UPDATE answers SET correct = ? WHERE student_id = ? AND day_key = ? AND word = ? AND kind = 'paper'`
      ).bind(to ? 1 : 0, row.student_id, row.day_key, word).run()

      /*
       * 改判必须落到记忆强度上，否则家长只是改了个数字：
       * 孩子自评全对 → 纸笔按产出档翻倍 → S 涨到 2.3 → 后天再考；
       * 家长看着照片上明明是错的，第二天这个词却不会复习。
       *
       * 判错：S 打回 1、明天重考、lapses+1（累计够 4 进钉子词）。
       * 判对：不加固——孩子已经按对记过分了，别让家长手一抖把 S 顶上去。
       *
       * updated_at 取 now 很关键：progress.ts 反写 word_state 带
       * `WHERE excluded.updated_at >= word_state.updated_at`，
       * 只有「更新的数据」能覆盖，孩子手机上那份旧快照晚到也不会把这刀改回去。
       */
      if (!to) {
        const due = bjDay(now + 86400_000)
        await env.DB.prepare(
          `INSERT INTO word_state
             (student_id, word, s, due_day, lapses, streak, master, ok_n, all_n, updated_at)
           VALUES (?,?,1,?,1,0,0,0,1,?)
           ON CONFLICT(student_id, word) DO UPDATE SET
             s = 1, due_day = excluded.due_day, lapses = word_state.lapses + 1,
             streak = 0, master = 0, updated_at = excluded.updated_at`
        ).bind(row.student_id, word, due, now).run()
      }

      return ok({ shotId, word, from, to, rightN, dueDay: to ? null : bjDay(now + 86400_000) })
    }

    /* ── 判完回写自评 ── */
    if (action === 'marks') {
      const shotId = String(b.shotId || '')
      if (!shotId) return fail('缺少 shotId')
      const marks = Array.isArray(b.marks) ? b.marks as { word: string; ok: boolean | null }[] : []
      const row = await env.DB.prepare(
        `SELECT words FROM paper_shots WHERE id = ?`
      ).bind(shotId).first<{ words: string }>()
      if (!row) return fail('记录不存在', 404)

      const words = parseJson<WordRow[]>(row.words, [])
      for (const w of words) {
        const m = marks.find(x => x.word === w.word)
        // 没传的词保持 null（没判），不要默认成「错」——
        // 默认成错会让「中途退出」变成一次满盘皆错的记录
        if (m) w.ok = m.ok === null || m.ok === undefined ? null : !!m.ok
      }
      const rightN = words.filter(w => w.ok === true).length
      await env.DB.prepare(
        `UPDATE paper_shots SET words = ?, right_n = ?, total_n = ?, judged_at = ? WHERE id = ?`
      ).bind(JSON.stringify(words), rightN, words.length, now, shotId).run()
      return ok({ shotId, rightN, totalN: words.length })
    }

    /* ── 创建：照片与词表先落地 ── */
    const studentId = String(b.studentId || '').trim()
    if (!ID_RE.test(studentId)) return fail('studentId 非法')
    const dk = String(b.dayKey || '').trim() || dayKey()
    const words = Array.isArray(b.words)
      ? (b.words as { word: string; cn: string }[])
        .filter(w => w && typeof w.word === 'string' && w.word)
        .map(w => ({ word: w.word, cn: String(w.cn || ''), ok: null as boolean | null }))
      : []
    if (!words.length) return fail('words 不能为空')

    const id = uid('ps_')
    await env.DB.prepare(
      `INSERT INTO paper_shots
         (id, student_id, day_key, photo_key, seg_index, words, audit, right_n, total_n, uploaded_at, judged_at)
       VALUES (?,?,?,?,?,?,'[]',0,?,?,0)`
    ).bind(
      id, studentId, dk, String(b.photoKey || ''), Math.max(0, Number(b.segIndex) || 0),
      JSON.stringify(words), words.length, now
    ).run()
    return ok({ shotId: id })
  } catch (e) {
    return fail('纸笔留底失败: ' + (e as Error).message, 500)
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const url = new URL(request.url)
    const studentId = (url.searchParams.get('studentId') || '').trim()
    const day = (url.searchParams.get('day') || '').trim()
    if (!ID_RE.test(studentId)) return fail('studentId 非法')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail('day 格式应为 yyyy-mm-dd')

    const rs = await env.DB.prepare(
      `SELECT id, photo_key, seg_index, words, audit, right_n, total_n, uploaded_at, judged_at
         FROM paper_shots WHERE student_id = ? AND day_key = ? ORDER BY seg_index, uploaded_at`
    ).bind(studentId, day).all<{
      id: string; photo_key: string; seg_index: number; words: string; audit: string
      right_n: number; total_n: number; uploaded_at: number; judged_at: number
    }>()

    const shots = (rs.results || []).map(r => ({
      id: r.id,
      photoKey: r.photo_key || '',
      segIndex: r.seg_index || 0,
      words: parseJson<WordRow[]>(r.words, []),
      audit: parseJson<AuditRow[]>(r.audit, []),
      rightN: r.right_n || 0,
      totalN: r.total_n || 0,
      uploadedAt: r.uploaded_at || 0,
      judgedAt: r.judged_at || 0,
    }))
    return ok({ shots })
  } catch (e) {
    return fail('读取纸笔留底失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
