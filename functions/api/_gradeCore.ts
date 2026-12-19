/**
 * 纸面判题纯逻辑（2026-12-19）—— 跟 Cloudflare 无关，可单测。
 *
 * 输入：家长拍的听写纸 → 视觉模型「只转写」出的 JSON（不告诉它正确答案，
 * 避免它按正确答案把拼错的字改对）→ 这里做比对、工整分、罚写遍数。
 *
 * 规则（家长 2026-12-19 上午加严：错要多写、潦草严罚）：
 *   - 写对：不罚
 *   - 写错：罚写 5 遍
 *   - 看不清 / 涂改认不出：按错算，罚写 6 遍（比写错更重）
 *   - 空白：按错算，罚写 5 遍
 *   - 整卷工整分 < 78：每个错词/看不清再 +2 遍；< 60：再 +3 遍
 *   - 模型没给工整分：neatScore = null，不触发潦草加罚（没有证据不罚）
 */

export interface GradeItem {
  no: number | string
  word: string
}

export interface VisionItem {
  no?: number | string
  text?: string
  legible?: boolean
  neat?: number
}

export interface VisionResult {
  neat?: number
  items?: VisionItem[]
  /** 每日听写纸上的 4 位当日码（模型照纸面读出，服务端核对） */
  code?: string
}

export interface GradeRow {
  no: number
  word: string
  got: string
  ok: boolean
  legible: boolean
  neat: number | null
  penalty: number
  reason: string
}

export interface GradeResult {
  total: number
  rightN: number
  score: number
  neatScore: number | null
  neatLow: boolean
  items: GradeRow[]
  penalties: { no: number; word: string; got: string; times: number; reason: string }[]
  penaltyTotal: number
}

export const PENALTY_WRONG = 5
export const PENALTY_ILLEGIBLE = 6
export const NEAT_LOW = 78
export const NEAT_SEVERE = 60

/** 比对用归一化：小写、弯引号拉直、空白折叠、去首尾 */
export function normAns(s: string): string {
  return (s || '')
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function clampNeat(v: unknown): number | null {
  if (typeof v !== 'number' || !isFinite(v)) return null
  return Math.max(0, Math.min(100, Math.round(v)))
}

/** 模型标了看不清（legible=false 或转写里只有问号） */
function looksIllegible(v: VisionItem, raw: string): boolean {
  if (v.legible === false) return true
  if (/^[?？—\-_/\\|.]+$/.test(raw)) return true
  return /[?？]/.test(raw)
}

export function gradePaper(items: GradeItem[], vr: VisionResult): GradeResult {
  const map = new Map<number, VisionItem>()
  for (const it of (vr.items || [])) {
    const no = Number(it && it.no)
    if (Number.isFinite(no)) map.set(no, it)
  }
  const overallNeat = clampNeat(vr.neat)

  const base = items.map((it, idx) => {
    const no = Number(it.no != null ? it.no : idx + 1)
    const v = map.get(no) || {}
    const raw = typeof v.text === 'string' ? v.text.trim() : ''
    const hasText = raw.length > 0
    const illegible = looksIllegible(v, raw)
    const legible = !illegible && hasText
    const ok = legible && normAns(raw) === normAns(it.word)
    return { no, word: String(it.word), got: raw, ok, legible, neat: clampNeat(v.neat) }
  })

  const rightN = base.filter(x => x.ok).length
  const neatVals = base.map(x => x.neat).filter((n): n is number => n != null)
  const neatScore = overallNeat != null
    ? overallNeat
    : (neatVals.length ? Math.round(neatVals.reduce((a, b) => a + b, 0) / neatVals.length) : null)
  const neatLow = neatScore != null && neatScore < NEAT_LOW
  // 工整分越低加罚越重：<78 加 2 遍，<60 加 3 遍（家长 12-19 上午「不工整处罚严厉点」）
  const neatExtra = !neatLow || neatScore == null ? 0 : (neatScore < NEAT_SEVERE ? 3 : 2)

  const rows: GradeRow[] = base.map(x => {
    let penalty = 0
    let reason = ''
    if (!x.ok) {
      if (!x.got) {
        penalty = PENALTY_WRONG
        reason = '没写（空白）'
      } else if (!x.legible) {
        penalty = PENALTY_ILLEGIBLE
        reason = '看不清，按错算'
      } else {
        penalty = PENALTY_WRONG
        reason = '写错'
      }
      if (neatExtra > 0) {
        penalty += neatExtra
        reason += `，字迹不工整加罚 ${neatExtra} 遍`
      }
    }
    return { ...x, penalty, reason }
  })

  return {
    total: rows.length,
    rightN,
    score: rows.length ? Math.round((rightN / rows.length) * 100) : 0,
    neatScore,
    neatLow,
    items: rows,
    penalties: rows.filter(x => x.penalty > 0).map(x => ({
      no: x.no, word: x.word, got: x.got, times: x.penalty, reason: x.reason,
    })),
    penaltyTotal: rows.reduce((a, b) => a + b.penalty, 0),
  }
}
