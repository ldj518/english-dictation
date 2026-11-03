/**
 * 「拼写没过」的词 —— 纸笔段的选词依据（v11）。
 *
 * 真正的账在 answers 表里（kind='spell' 的流水一条不缺），
 * 所以这里从服务端算，而不是只靠本地攒：11-03 之前那批错词
 * 本地一个字都没有，可纸笔段明天就该练它们。
 *
 * 服务端拿不到就用本地 progress.spellMiss 兜底（离线也照排）。
 */
import type { Progress } from '../types'

export interface MissItem {
  word: string
  /** 最近一次拼错的那天（北京日 yyyy-mm-dd） */
  day: string
}

/** 网络不好就快点放弃：这是一次「选词优化」，不值得让开局卡住 */
const MS = 1600

export async function fetchSpellMiss(studentId: string, days = 14): Promise<MissItem[]> {
  if (!studentId) return []
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), MS)
  try {
    const q = `studentId=${encodeURIComponent(studentId)}&days=${days}`
    const r = await fetch(`/api/spell-miss?${q}`, { signal: ac.signal })
    if (!r.ok) return []
    const j = await r.json() as { ok?: boolean; miss?: MissItem[] }
    if (!j?.ok || !Array.isArray(j.miss)) return []
    return j.miss.filter(m => m && typeof m.word === 'string' && typeof m.day === 'string')
  } catch {
    return []
  } finally {
    clearTimeout(t)
  }
}

/**
 * 合成纸笔词池：服务端的账 + 本地记的账，同一个词取更晚的那天。
 *
 * 两边的判定口径是一样的（当天首次拼写判定为错），所以并集不会打架；
 * 取更晚的日期只是为了让排序（越近越先写）说得通。
 */
export function mergeSpellMiss(
  local: Progress['spellMiss'] | undefined,
  remote: MissItem[],
): MissItem[] {
  const m = new Map<string, string>()
  for (const [w, d] of Object.entries(local || {})) m.set(w, d)
  for (const r of remote) {
    const cur = m.get(r.word)
    if (!cur || r.day > cur) m.set(r.word, r.day)
  }
  return [...m.entries()]
    .map(([word, day]) => ({ word, day }))
    .sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? 1 : -1))
}
