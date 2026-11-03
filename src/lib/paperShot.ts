/**
 * 纸笔段留底：照片上传 + paper_shots 读写（v9）。
 *
 * 三件事：把手机拍的原图压到 300KB 左右、把「这次考了哪些词」先落到服务端、
 * 判完分再把结论回写。中间任何一步失败都不能卡住孩子——照片丢了可以补拍，
 * 判分卡住他今天就不做了。
 */

import { uploadPhoto } from './api'
import type { PaperShotWord } from '../types'

/** 照片上传超时给宽一点：走 VPS 反代回 CF，300KB 在晚高峰要 2–5 秒 */
const UP_MS = 25000

/**
 * 手机原图压到长边 1600 / JPEG 0.82。
 *
 * 为什么必须压：VPS 的 nginx 现在 `client_max_body_size 4m`，手机一张原图
 * 3–5MB 会直接 413；就算调大了，孩子站在客厅用流量上传也不合适。
 * 1600 长边够看清手写笔迹（A4 摊平拍，一行字约 40 像素高），再大只是浪费。
 */
export async function compressImage(file: File, maxEdge = 1600, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  // 小图不动：本来就不到 400KB，重编码只会更糊
  if (file.size < 400 * 1024) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height))
    const w = Math.round(bmp.width * scale)
    const h = Math.round(bmp.height * scale)
    const cv = document.createElement('canvas')
    cv.width = w
    cv.height = h
    const ctx = cv.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close()
    const blob = await new Promise<Blob | null>(res => cv.toBlob(res, 'image/jpeg', quality))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    // createImageBitmap 在部分老 WebView 上没有；压不了就传原图，让服务端拒了大不了重拍
    return file
  }
}

async function post<T>(path: string, body: unknown, method = 'POST'): Promise<T | null> {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), UP_MS)
  try {
    const r = await fetch('/api' + path, {
      method,
      signal: ac.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) return null
    const j = await r.json() as { ok: boolean } & T
    return j.ok ? j : null
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

/**
 * 上传照片，返回 R2 key；失败返回空串（不抛，调用方按「没拍照」处理）。
 *
 * 2026-11-02 起纸笔是硬闸门（不拍不让判分），所以上传失败不能再是「可以明天补」——
 * 那等于把孩子堵死在拍照这一步。改为重试 2 次（共 3 次），间隔 700ms／1500ms：
 * 晚高峰走 VPS 反代回 CF，实测第一次失败、第二次成功的情况很常见。
 */
export async function uploadPaperPhoto(file: File, studentId: string, tries = 2): Promise<string> {
  const small = await compressImage(file)
  let key = ''
  for (let i = 0; i <= tries && !key; i++) {
    key = (await uploadPhoto(small, studentId)) || ''
    if (!key && i < tries) await new Promise(r => setTimeout(r, i === 0 ? 700 : 1500))
  }
  return key
}

/**
 * 先落「这次考了哪些词」。
 *
 * 顺序不能反：必须照片先落地、词表先落地，判分页才打开。
 * 反过来的话（先判后拍）他可以看完答案改本子再拍，照片就成了摆设。
 */
export async function createShot(args: {
  studentId: string
  dayKey: string
  photoKey: string
  segIndex: number
  words: { word: string; cn: string }[]
}): Promise<string> {
  const r = await post<{ shotId: string }>('/paper-shots', args)
  return r?.shotId || ''
}

/* ── 判分结论的待补队列 ────────────────────────────────
 * 2026-11-03 踩的坑：孩子判完分了、答案流水也落了，可 paper_shots.judged_at
 * 还是 0——那一枪 marks 发出去没回来，`post` 把失败吞掉，页面上没有任何痕迹。
 * 后果是家长端拿到的 words 全是 ok:null，连「判得对/判错了」那块都不渲染，
 * 家长看着照片上写错的词，界面上却没有地方能改。
 *
 * 所以判分结论先落本地，发成功才删；没发成功等下次开页面补。
 * 这条队列比照片重要：照片丢了可以重拍，判分结论丢了家长就没法核对。
 */
const PENDING_KEY = 'eng-dict-papermarks'
interface PendingMarks { shotId: string; marks: { word: string; ok: boolean | null }[]; at: number }

function readPending(): PendingMarks[] {
  try {
    const raw = localStorage.getItem(PENDING_KEY)
    const list = raw ? JSON.parse(raw) as PendingMarks[] : []
    return Array.isArray(list) ? list.filter(x => x && x.shotId) : []
  } catch { return [] }
}

function writePending(list: PendingMarks[]): void {
  try {
    if (!list.length) localStorage.removeItem(PENDING_KEY)
    else localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-20)))
  } catch { /* 配额满就算了，不能因为补发队列把答题搞崩 */ }
}

function stashMarks(shotId: string, marks: { word: string; ok: boolean | null }[]): void {
  writePending([...readPending().filter(x => x.shotId !== shotId), { shotId, marks, at: Date.now() }])
}

function unmarkPending(shotId: string): void {
  writePending(readPending().filter(x => x.shotId !== shotId))
}

async function sendMarks(shotId: string, marks: { word: string; ok: boolean | null }[]): Promise<boolean> {
  const r = await post('/paper-shots', {
    shotId,
    action: 'marks',
    marks,
    rightN: marks.filter(w => w.ok === true).length,
    totalN: marks.length,
  })
  return !!r
}

/**
 * 判完分回写结论。shotId 为空就跳过（离线时服务端没落上，本地账照走）。
 *
 * 先落本地再发，发失败留在队列里。重试两次，间隔递增——
 * 晚高峰走 VPS 反代回 CF，第一次 5xx 第二次成功很常见。
 */
export async function saveMarks(shotId: string, words: PaperShotWord[], tries = 2): Promise<boolean> {
  if (!shotId) return false
  const marks = words.map(w => ({ word: w.word, ok: w.ok }))
  stashMarks(shotId, marks)
  for (let i = 0; i <= tries; i++) {
    if (await sendMarks(shotId, marks)) { unmarkPending(shotId); return true }
    if (i < tries) await new Promise(r => setTimeout(r, 600 * (i + 1)))
  }
  return false
}

/** 补发之前没送出去的判分结论。开页面、进家长端时各调一次，失败就留着下次 */
export async function flushPendingMarks(): Promise<number> {
  const list = readPending()
  if (!list.length) return 0
  let done = 0
  for (const p of list) {
    if (await sendMarks(p.shotId, p.marks)) { unmarkPending(p.shotId); done++ }
  }
  return done
}

/** 家长改判：一条一条改，每条都留痕，不覆盖孩子的原始判断 */
export async function auditWord(args: {
  shotId: string
  word: string
  from: boolean | null
  to: boolean
}): Promise<boolean> {
  const r = await post('/paper-shots', {
    shotId: args.shotId,
    action: 'audit',
    word: args.word,
    from: args.from,
    to: args.to,
  })
  return !!r
}

/** 按天取纸笔留底（家长页抽检用） */
export interface ShotRow {
  id: string
  photoKey: string
  segIndex: number
  words: PaperShotWord[]
  judgedAt: number
  uploadedAt: number
  audit: { at: number; word: string; from: boolean | null; to: boolean | null }[]
}

export async function fetchShots(studentId: string, day: string): Promise<ShotRow[] | null> {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), 15000)
  try {
    const r = await fetch(`/api/paper-shots?studentId=${encodeURIComponent(studentId)}&day=${encodeURIComponent(day)}`, { signal: ac.signal })
    if (!r.ok) return null
    const j = await r.json() as { ok: boolean; shots?: ShotRow[] }
    return j.ok ? (j.shots || []) : null
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

/** 照片地址（走服务端代理，不直连 R2） */
export function photoUrl(key: string, studentId: string): string {
  if (!key) return ''
  return `/api/paper-file?key=${encodeURIComponent(key)}&studentId=${encodeURIComponent(studentId)}`
}
