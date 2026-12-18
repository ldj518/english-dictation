/**
 * 一天的「范围口径」——首页主卡和 /today 必须共用这一份。
 *
 * 2026-11-17 的坑：首页写着「必做 27、约 15 分钟、清账档、每天学 4 个新词」，
 * 点进去是另外一场（48 词、30 分钟、零新词、没有纸笔段）。
 * 原因是 examLock / paperOff / dueN 只加在了 Today.tsx，TodayCard.tsx 还在自己算一套。
 * 家长在首页看到 27，就以为十分钟能完事——这种数字对不上，比数字难看更伤。
 *
 * 规矩：范围与题量的判断只许从这里出，页面里不许再写日期字面量。
 *
 * 2026-11-21 改法：原来锁的是「考试窗口」（11-15～11-22），到期自动放开。
 * 期中已经考完，放开就会把 U5 那 43 个词全放进池子——而学校还没教 U5，
 * 那 43 个词至今一个都没写过、S 全是 1，等于每天一半时间在练不会考的东西。
 * 改成**跟教学进度锁**：教过的单元写死在 TEACH_UNITS 里，学校讲到 U5 了才改一行。
 * 不再用日期，因为「什么时候教完」不是日历能推出来的事。
 */

import { dueWordList } from './memory'
import { cnOf, unitOf } from './qbank'
import { BASE_WORDS_ORDER } from './data'
import { bjDiffDays } from './bj'

/**
 * 学校已经教过的单元。改这一行就等于「学校讲到下一单元了」。
 *
 * 现在是第 1–4 单元（2026-11-18 期中范围）。U5 及以后不进池子：
 * 不进到期复习、不出新词、不进基础词通道。
 */
/*
 * 2026-12-18 家长告知：学校已讲完第 6 单元，这周的 50 分卷考的就是 U6
 * （句子填空 + 写单词为主），他只考了 2 分。此前这里锁在 1–4（11-18 期中范围），
 * U6 的 54 个词里系统只碰过 1 个（U5 那 44 条是 11 月日期锁漏进来的）——
 * 课堂在考的东西，系统压根没教。放开到 U6。
 */
export const TEACH_UNITS = ['unit01', 'unit02', 'unit03', 'unit04', 'unit05', 'unit06']

/**
 * 纸笔段总开关（2026-11-26 关）。
 *
 * 原来写的是「停到 11-19 自动恢复」，恢复之后 19 天里一张照片都没交
 * （paper_shots 最后一条是 11-07）。
 *
 * 后果不是「少练三个词」这么简单：纸笔段的 3 道题算在必做里，
 * 他不做 → 必做永远差 3 题 → dayLog.done 永远 0 → 系统每天都在告诉他
 * 「你今天没完成」。他从头到尾没见过一次「完成」，于是对策就是
 * 把选择题按快点、把题量刷上去（11-23 到 11-26：78 → 107 → 163 题，
 * 四选一从 2.8 秒掉到 1.9 秒）。这一段不是在练词，是在制造挫败。
 *
 * 改成常量开关，不再用日期——日期到点会自己放开，而「他会不会动笔」
 * 不是日历能推出来的事。要恢复就把这里改成 true（并且先解决拍照）。
 */
const PAPER_ON = false

const TEACH_SET = new Set(TEACH_UNITS)

export interface DayScope {
  /** 是否限定在教过的单元内（恒 true；留着字段是为了调用点读得懂语义） */
  lock: boolean
  /** 允许的单元 */
  units: Set<string>
  /** 纸笔段是否停用 */
  paperOff: boolean
}

export function dayScopeOf(day: string): DayScope {
  void day
  return { lock: true, units: TEACH_SET, paperOff: !PAPER_ON }
}

/** 这个词在不在当前教学进度里。U5–U7 与 extra 一律 false */
export function inTeachScope(word: string): boolean {
  return TEACH_SET.has(unitOf(word))
}

/** 到期池按范围过滤。调用方拿到的就是这一场真正要用的池子 */
export function duePoolOf(pg: Parameters<typeof dueWordList>[0], day: string) {
  return dueWordList(pg, day, cnOf).filter(x => inTeachScope(x.word))
}

/**
 * 新词池：只从教过的单元里出，且必须是从没学过（wordState 里没有）的词。
 *
 * 旧写法是 `WORDS.filter(w => !state[w.word])`——全库取，U5 会排在 U1 前面
 * （词表按单元顺序排），于是「学校讲到 U4、App 却在教 U5」。
 * 范围口径必须和到期池同源。
 */
export function freshPoolOf<T extends { word: string }>(
  words: T[],
  learned: Record<string, unknown> | undefined
): T[] {
  return words.filter(w => !learned?.[w.word] && inTeachScope(w.word))
}

/**
 * 这一场取多少个到期词。
 *
 * 2026-11-21 起不再按考试窗口给 40/48：那是「几天之内清完一遍」的临时量，
 * 期中已过，回到可持续的日常量。真正的闸仍是时长（见 minMinOf），
 * 这里给池子全长，让 capByTime 按 22 分钟算出 15 个词。
 */
export function dueTargetOf(_day: string, poolLen: number, _autoDue: number): number {
  return poolLen
}

/** 有没学过的词就可以上新课（范围已在 freshPoolOf 里锁过） */
export function hasNewOf(_day: string, freshCount: number): boolean {
  return freshCount > 0
}

/**
 * 这一场排多少分钟。
 *
 * 2026-11-17 晚的坑：把那天的 dueN 从 8 抬到 48，题量一点没变——还是 27 题 13 分钟。
 * 因为 buildPlan 里 `dueToday = min(dueN, capByTime)`，capByTime 是按分钟数反推的
 * （分钟 × 0.42 / 单题 1.8 倍）。**dueN 只是上限，时长才是真正的闸**。
 *
 * 2026-11-21：从 13 分钟抬到 22。账是 U1–U4 到期 177 个词、其中 164 个写不出来，
 * 到期末约 33 个有效学习日，每天 5 个新词才勉强过一轮。
 * 22 分钟排出 15 个到期词 + 5 个基础词 + 5 个新词，45 题上下。
 * 13 分钟只排 9 个词，164 个要跑两个半月，赶不上期末。
 */
/*
 * 22 → 15（2026-12-09，家长定）。
 *
 * 22 是按「164 个到期词、33 个有效学习日、每天 5 个新词」倒推的：一轮 15 个到期词正好。
 * 但那个账漏了一件事——**他做得慢**。加了 3 秒锁和挡回之后单题从 3.4 秒涨到 26 秒，
 * 22 分钟排出 35 个词，做完要 21 分钟，错 21 个。清得快不等于清得掉。
 *
 * 15 分钟对应 17 个到期词 + 5 个基础词（见 plan.ts 的 settlePerDay），
 * 一场 22 个词、13 分钟上下，他做得完，错的数量也压得下来。
 * 清一轮从 6 天变 11 天——这个代价家长认了：清完真会，比清完还不会强。
 */
const MIN_MIN_WORK = 15

export function minMinOf(_day: string, base: number): number {
  return Math.max(base, MIN_MIN_WORK)
}

/** 每天几个基础词。234 个词跑 47 天，期末前能过 165 个 */
export const BASE_PER_DAY = 5

/**
 * 今天该做哪几个基础词（小学高频，v12）。
 *
 * 三条规则，顺序就是优先级：
 *  1. 写错过的、已经到期的 → 先回炉（这是「错了就重做直至会了」在这一段的落地）
 *  2. 从没学过的基础词 → 按表序往前推（表是按类别交错排的，
 *     前 165 个覆盖动词/形容词/物品/食物/人/身体/动物，不会「只学到数字」）
 *  3. 学过但还没到期的 → 只在上面两批都不够 5 个时才补位
 *
 * 固定每天 5 个：234 个词跑 47 天，期末前能过 165 个。
 * 量再大就变成「过一遍什么都没记住」，这一段的意义是一次过 5 个、每个都写对。
 */
export function basePickOf(
  pg: Parameters<typeof dueWordList>[0],
  day: string,
  n = BASE_PER_DAY
): { word: string; cn: string }[] {
  const st = pg.wordState || {}
  const due: string[] = []
  const later: string[] = []
  const fresh: string[] = []

  for (const w of BASE_WORDS_ORDER) {
    const s = st[w]
    if (!s) { fresh.push(w); continue }
    if (s.master === 2) continue          // 已经过关，不再出现
    if (bjDiffDays(s.due, day) <= 0) due.push(w)
    else later.push(w)
  }

  const picked = [...due, ...fresh, ...later].slice(0, n)
  return picked.map(w => ({ word: w, cn: cnOf(w) }))
}
