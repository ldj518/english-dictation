/**
 * 今天这一场排什么（2026-12-03）。
 *
 * 排课原来是 `Today.tsx` 里 build() 中间那一百来行：排多少、挑哪几个词、
 * 钉子词怎么限流，全写在页面组件里。页面函数没法单测，于是出了两个 bug：
 *
 *  · 每天按风险从头取十几个词。昨天刚练过的词今天被别的词挤到后面，
 *    `USA`、`waste` 首答写对之后就再没出现过，写对连击永远停在 1。
 *  · 一天里重开一场，基础词现算一遍就换一批——12-03 20:05 做到第 35 题重开，
 *    go / apple / family / here / head 变成 red / morning / one / come / small。
 *
 * 现在整段搬出来做成纯函数：页面只负责调用，这里能拿真实快照跑、能单测，
 * 而且要断言的是**中间态**——昨天那批进没进来、重开时额度扣没扣
 * （教训：只断言最终题数，会漏掉「上一步把状态改坏、下一步没机会跑」）。
 */

import { WORDS } from './data'
import type { Progress } from '../types'
import { bjAddDays } from './bj'
import {
  buildPlan, gapDaysOf, mergeCfg, perItemSecOf, rampWeekOf, recentSentsOf,
  rotateByUnit, rotateUnitOf, type DayPlan,
} from './plan'
import { dueBatchOf, queueHealth, needsReteach, RETEACH_PER_DAY } from './memory'
import { buildQBank, cnOf, unitOf, type QBank, type WordItem } from './qbank'
import {
  dayScopeOf, duePoolOf, dueTargetOf, hasNewOf, minMinOf, freshPoolOf, basePickOf,
  BASE_PER_DAY, inTeachScope,
} from './dayScope'
import { schoolUnitOf } from './school'
import { mergeSpellMiss, type MissItem } from './spellMiss'
import { freezeBaseWords, type DayStash } from './storage'

export interface ComposeIn {
  /** 词 → 音频文件（清单拉不到就是空 Map，题目照排、播放时再兜底） */
  fm: Map<string, string>
  /** 服务端算的「拼写没过」词表；离线时 undefined，用本地的 */
  remoteMiss?: MissItem[]
  /** 今天已经定过的东西（基础词是哪几个）；没有就是 null */
  stash?: DayStash | null
  /** 身份 id（出题的随机种子） */
  profileId: string
  /**
   * 周末第几场（0 起，2026-12-12）。
   *
   * 周末一天三场，一场十五分钟。不传 = 第 0 场。
   * 分场只影响「排多少」和「排哪些段」，选词规则完全一样。
   */
  sess?: number
  /**
   * 今天第几次进入（种子的一部分）。不传 = 现算一个（会往下数）。
   * 首页主卡只要数字不要题，传 peekEnterOf(day)，别把计数顶高。
   */
  enter?: number
}

/** 今天已经进过几次学习场。只读不写（给首页主卡用） */
export function peekEnterOf(day: string): number {
  try { return Number(sessionStorage.getItem(`eng-dict-enter:${day}`) || 0) + 1 } catch { return 1 }
}

export interface Composed {
  plan: DayPlan
  bank: QBank
  /** 学校正在讲的单元 */
  schoolUnit: string
  /** 今天到期的教材词总数（池子长度，不是今天要做多少） */
  dueTotal: number
  /** 昨天那批有几个：连击中的 + 昨天碰过今天到期的。这一批不受数量限制 */
  floor: number
  /** 今天已经判过分的教材词数（重开时从额度里扣） */
  dueDone: number
  /** 今天这一场的基础词 */
  baseNames: string[]
  /** 要存回去的当日定稿 */
  stash: DayStash
  /** 一个词都没有（到期、新词、基础词全空） */
  empty: boolean
}

/** 钉子词每天最多占几个名额。47 个钉子词轮 12 天全过一遍，剩下的名额给没见过的词 */
export const NAIL_CAP = 4

export function composeToday(pg: Progress, day: string, inp: ComposeIn): Composed {
  const state = pg.wordState || {}
  const cfg = mergeCfg(pg.studyCfg)
  const h = queueHealth(pg, day)
  const gap = gapDaysOf(pg, day)
  const sc = dayScopeOf(day)
  const dueBase = duePoolOf(pg, day)
  const perItem = perItemSecOf(pg, day)
  const fresh = freshPoolOf(WORDS, state)
  const hasNew = hasNewOf(day, fresh.length)
  /*
   * 学校单元：教过的单元里**真有没学过的词**才算数（2026-12-03 修）。
   *
   * schoolUnitOf 的规则是「第一个没学完的单元，都没有就取第一个没碰过的」。
   * U1–U4 的 222 个词全都有状态了，它于是指向 U5——而 U5 还没教、不在范围里。
   * 结果清账档每天排「新课 4 个词」，教的却是四个到期词（题库里 fresh 是空的，
   * 退回去从到期池抓），紧接着「刚教的写一遍」：二十秒前刚看过答案，
   * 这一遍「默写」却按跨天首答记进了连击。标签和行为都不对，这里一并掐掉。
   */
  const sch = schoolUnitOf(pg)
  const schoolLeft = hasNew ? fresh.filter(w => (w.unit || 'extra') === sch.unit).length : 0

  /*
   * 纸笔段优先练「拼写没过」的词。只取近两周，取 8 个（周日纸笔段的上限）。
   * 纸笔段现在是关着的，这份词表还留着两个用处：
   *  · 到期词里写错过的排到同一层的最前面（下面的 missWords）
   *  · 哪天纸笔恢复，选词规则不用重写
   */
  const missSince = bjAddDays(day, -14)
  const paperMiss = mergeSpellMiss(pg.spellMiss, inp.remoteMiss || [])
    .filter(m => m.day >= missSince && !!state[m.word])
    .slice(0, 8)
    .map(m => ({ word: m.word, cn: cnOf(m.word), S: state[m.word]?.S }))

  /*
   * 基础词一天只定一次。今天已经判过分的不再排（写对写错都是明天再见），
   * 但不补新的——重开一场时这一段就是「还剩几个做几个」。
   */
  const { base: baseNames, stash } = freezeBaseWords(
    inp.stash || null,
    day,
    () => basePickOf(pg, day, BASE_PER_DAY).map(w => w.word),
    w => state[w]?.d !== day,
  )

  /*
   * 昨天那批有几个：连击中的（昨天首答写对）+ 昨天碰过今天到期的（昨天写错的）。
   * 这是「昨天那批今天必考」的下限，排课不许按时间把它挤掉。
   */
  const yest = bjAddDays(day, -1)
  const floor = dueBase.filter(x => (x.state.ss || 0) >= 1 || x.state.d === yest).length

  /*
   * 今天已经判过分的教材词。重开一场时从额度里扣：
   * 原计划 22 个、做过 10 个，新的一场只剩 12 个，不是又一份 22 个。
   */
  let dueDone = 0
  for (const [w, s] of Object.entries(state)) {
    if (s?.d === day && inTeachScope(w)) dueDone++
  }

  const plan = buildPlan({
    dayKey: day,
    gapDays: gap,
    dueN: dueTargetOf(day, dueBase.length, h.due),
    weakN: h.weak,
    nailN: h.nails,
    forgetRate: h.forgetRate,
    perItemSec: perItem,
    hasNew,
    schoolLeft,
    baseN: baseNames.length,
    paperN: paperMiss.length,
    paperOff: sc.paperOff,
    rampWeek: rampWeekOf(pg.rampFrom || day, day),
    cfg: { ...pg.studyCfg, minMinWork: minMinOf(day, cfg.minMinWork) },
    dueFloor: floor,
    dueDone,
    sess: inp.sess || 0,
    sessN: cfg.weekendSessions,
  })

  /*
   * 这一场**真排了新词**才算在学这个单元（2026-12-03 再修一次）。
   * 隔十来天回来的「重启档」把新词冻住了（plan.newN = 0），可 hasNew 是真的——
   * 照 hasNew 传下去，句子关就按一个本场一个词都没有的单元挑句子。
   */
  const schoolUnit = plan.newN > 0 ? sch.unit : ''

  /*
   * 到期词：今天轮到哪个单元就一路清，再按「昨天那批 → 其余」取一批。
   * dueBatchOf 的三层见 memory.ts；这里只定两件事——今天要几个（plan.dueN）、
   * 钉子词在「其余」里最多占几个名额。
   */
  const dueUnits = Array.from(new Set(dueBase.map(x => unitOf(x.word))))
  const rotated = rotateByUnit(dueBase, rotateUnitOf(dueUnits, day), unitOf)
  const missWords = new Set(paperMiss.map(m => m.word))

  /*
   * 重教通道（2026-12-07）：错到没救的几个词，今天先教一遍再考。
   *
   * 不放进 dueBatchOf 一起排——那个函数会按「连击 / 昨天碰过 / 其余」重新分层，
   * 教完的词会散到中段去，孩子做一半才碰到它。这里直接拼在 batch 最前面：
   * 每场开头先处理这 2–3 个最硬的词，脑子清醒的时候学，比排在疲劳段强。
   *
   * 它们占 dueN 的名额（一个词多一张教学卡，题量只多 3 道），
   * 但不占用钉子词的额度——本来 dueBatchOf 里钉子词要限流，这批不能挤掉它。
   */
  const retPool = dueBase
    .filter(x => needsReteach(x.state, day))
    .sort((a, b) => (b.state.lapses || 0) - (a.state.lapses || 0))
    .slice(0, RETEACH_PER_DAY)
  const retSet = new Set(retPool.map(x => x.word))
  const batchRest = dueBatchOf(
    rotated.filter(x => !retSet.has(x.word)),
    day,
    { miss: missWords, cap: Math.max(0, plan.dueN - retPool.length), nailCap: NAIL_CAP },
  )
  const batch = [...retPool, ...batchRest]
  const due: WordItem[] = batch.map(x => ({
    word: x.word, cn: x.cn, S: x.state.S,
    reteach: retSet.has(x.word) || undefined,
  }))
  const nails: WordItem[] = dueBase
    .filter(x => (x.state.lapses || 0) >= 4)
    .slice(0, 10)
    .map(x => ({ word: x.word, cn: x.cn, S: x.state.S }))

  // 新词：学校单元优先（跟课堂走），其余按词表顺序补
  const freshSorted = [
    ...fresh.filter(w => (w.unit || 'extra') === schoolUnit),
    ...fresh.filter(w => (w.unit || 'extra') !== schoolUnit),
  ]
  const newWords = freshSorted.slice(0, plan.newN).map(w => ({ word: w.word, cn: cnOf(w.word) }))
  const baseWords = baseNames.map(w => ({ word: w, cn: cnOf(w) }))

  const empty = !due.length && !newWords.length && !paperMiss.length && !baseWords.length
  // 没有新词就不指定单元：句子关按到期词所在的单元挑（见 qbank 的 unitOfSent）
  const bank = empty
    ? { qs: [], segStart: [], enter: 1, dayKey: day, sentIds: [] } as unknown as QBank
    : buildQBank({
      plan, dueWords: due, newWords, nailWords: nails, baseWords,
      unit: schoolUnit || undefined, fileMap: inp.fm, profileId: inp.profileId, paperMiss,
      enter: inp.enter,
      recentSents: recentSentsOf(pg, day),
    })

  return { plan, bank, schoolUnit, dueTotal: dueBase.length, floor, dueDone, baseNames, stash, empty }
}

/**
 * 断点里的题缺音频文件 → 用现在的清单补上，而不是把整份存档作废。
 *
 * 以前的做法（staleAudio）：题目该有 file 却没有 → 丢断点、重排一场。
 * 本意是「补音频之前的旧存档别让他接着做没声音的题」，可它有一个没想到的触发方式：
 * 清单那一下没拉下来（`loadAudioIndex` 失败时把空结果永久缓存了）→ 整场题 file 全是 null
 * → 他做了 35 题 → 下次重开时清单到了 → 每道题都判成「旧存档」→ 从头来。
 * 12-03 的 7 次「重开从头来、基础词换一批」，最像的解释就是它。
 *
 * 修法：缺的补上就行，题不用动。真正没有录音的词 fm 里查不到，保持 null。
 */
export function fillMissingAudio(bank: QBank, fm: Map<string, string>): { bank: QBank; patched: number } {
  let patched = 0
  const need = new Set(['spell', 'pick', 'flash', 'teach'])
  const qs = bank.qs.map(q => {
    if (q.file || !need.has(q.kind)) return q
    const f = fm.get(q.word)
    if (!f) return q
    patched++
    return { ...q, file: f }
  })
  return patched ? { bank: { ...bank, qs }, patched } : { bank, patched }
}
