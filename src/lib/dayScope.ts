/**
 * 一天的「范围口径」——首页主卡和 /today 必须共用这一份。
 *
 * 2026-11-17 的坑：首页写着「必做 27、约 15 分钟、清账档、每天学 4 个新词」，
 * 点进去是另外一场（48 词、30 分钟、零新词、没有纸笔段）。
 * 原因是 examLock / paperOff / dueN 只加在了 Today.tsx，TodayCard.tsx 还在自己算一套。
 * 家长在首页看到 27，就以为十分钟能完事——这种数字对不上，比数字难看更伤。
 *
 * 规矩：范围与题量的判断只许从这里出，页面里不许再写日期字面量。
 */

import { dueWordList } from './memory'
import { cnOf, unitOf } from './qbank'

/** 期中考试窗口：11-15 之后只练考试范围，11-22 之后自动放开 */
const EXAM_FROM = '2026-11-15'
const EXAM_TO = '2026-11-22'
/** 最后一晚：范围再收到 U3+U4（U1/U2 已练透，考前一晚不浪费在这上面） */
const LAST_NIGHT_FROM = '2026-11-17'
const LAST_NIGHT_TO = '2026-11-18'
/**
 * 纸笔段停到 11-19：11-08、11-09 连续两天 0 张照片，
 * 这一段现在只起到「给他一个跳过按钮」的作用。过点自动恢复。
 */
const PAPER_OFF_UNTIL = '2026-11-19'

const U1_4 = ['unit01', 'unit02', 'unit03', 'unit04']
const U3_4 = ['unit03', 'unit04']

export interface DayScope {
  /** 考试窗口内：只出考试范围，不教新词 */
  lock: boolean
  /** 最后一晚：只出 U3+U4 */
  lastNight: boolean
  /** 允许的单元；null = 不限制 */
  units: Set<string> | null
  /** 纸笔段是否停用 */
  paperOff: boolean
}

export function dayScopeOf(day: string): DayScope {
  const lock = day >= EXAM_FROM && day <= EXAM_TO
  const lastNight = lock && day >= LAST_NIGHT_FROM && day <= LAST_NIGHT_TO
  const units = !lock ? null : new Set(lastNight ? U3_4 : U1_4)
  return { lock, lastNight, units, paperOff: day < PAPER_OFF_UNTIL }
}

/** 到期池按范围过滤。调用方拿到的就是这一场真正要用的池子 */
export function duePoolOf(pg: Parameters<typeof dueWordList>[0], day: string) {
  const raw = dueWordList(pg, day, cnOf)
  const { units } = dayScopeOf(day)
  return units ? raw.filter(x => units.has(unitOf(x.word))) : raw
}

/**
 * 这一场取多少个到期词。
 *
 * 直接传池子全长（锁范围后 150+）会把档位顶成清账档，每天只清 16 个，
 * 四天 64 个盖不住一百多个写不出来的词。40 是正常档（约 30 分钟），
 * 最后一晚给 48（这两个单元 107 个写不出来，一轮碰四成）。
 */
export function dueTargetOf(day: string, poolLen: number, autoDue: number): number {
  const { lock, lastNight } = dayScopeOf(day)
  if (!lock) return autoDue
  return Math.min(poolLen, lastNight ? 48 : 40)
}

/** 考试窗口内不教新词：U5 不考，教了白占教学段那几分钟 */
export function hasNewOf(day: string, freshCount: number): boolean {
  return !dayScopeOf(day).lock && freshCount > 0
}
