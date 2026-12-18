/**
 * 课本进度推断：学校正在讲第几单元。
 *
 * 为什么不问家长：家长报「讲到第四单元」只有一次准，两周后教材往前走，
 * 没人会天天回来改设置。而答题记录里天然有答案——从 unit01 往上排，
 * 第一个「学了但没学完」的单元就是课堂在讲的。
 *
 * 这个数直接决定两件事：
 *  ① 每天保底给几个新词（清账期也给，见 plan.schoolNewPerDay）
 *  ② 句子关从哪个单元的句库取句
 *
 * 单独放一个文件是为了让 /today 和首页 TodayCard 用同一个口径——
 * 两边各算一次的结果是首页说「6 段」、进去变「8 段」，家长会当成 bug 报上来。
 */

import { WORDS } from './data'
import type { Progress } from '../types'

export interface SchoolInfo {
  /** 学校正在讲的单元，如 unit04 */
  unit: string
  /** 该单元还没学过的词数 */
  left: number
  /** 该单元总词数 */
  total: number
  /** 已经学过的词数 */
  learned: number
}

/**
 * 学校这周讲到哪一单元（家长 2026-12-18：已讲完第 6 单元，周测考的就是 U6）。
 *
 * 为什么不全靠推断：推断规则是「第一个有进度但没满的单元」。他的 U5 有 44 条状态
 * （11 月日期锁漏进来的，不是课堂进度），U5 恰好是「有进度但没满」——
 * 推断出来的「当前单元」永远是 U5，保底新词会一直发 U5。
 * 课本进度是家长一句话的事，就写一行；改它等于「学校又往前讲了」。
 */
export const SCHOOL_UNIT = 'unit06'

export function schoolUnitOf(p: Progress, cur: string = SCHOOL_UNIT): SchoolInfo {
  const state = p.wordState || {}
  const total: Record<string, number> = {}
  const learned: Record<string, number> = {}
  for (const w of WORDS) {
    const u = w.unit || 'extra'
    if (u === 'extra') continue
    total[u] = (total[u] || 0) + 1
    if (state[w.word]) learned[u] = (learned[u] || 0) + 1
  }
  const ids = Object.keys(total).sort()
  /*
   * 显式给了单元就用它（传空串 = 走下面的推断）。
   * 推断那条留给没有课本进度信息的账号：第一个「有进度但没满」的单元
   * → 第一个没碰过的 → 最后一个。
   */
  const unit = (cur && total[cur]) ? cur
    : (ids.find(u => (learned[u] || 0) > 0 && (learned[u] || 0) < total[u])
      || ids.find(u => (learned[u] || 0) === 0)
      || ids[ids.length - 1] || 'unit04')
  return {
    unit,
    left: Math.max(0, (total[unit] || 0) - (learned[unit] || 0)),
    total: total[unit] || 0,
    learned: learned[unit] || 0,
  }
}
