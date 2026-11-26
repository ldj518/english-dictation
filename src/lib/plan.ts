/**
 * 今日计划引擎（v4 P2）。
 *
 * 唯一入口 buildPlan()。全站「今天做什么」只许从这里出，别处不许自己算
 * 段数/题数/分钟数——三处各算一次必然对不上（旧版的用时口径就是这么乱的）。
 *
 * 核心翻转（相对旧版）：
 *  旧：固定 5 关，30 分钟是**上限**，做完就结束。
 *  新：30′/60′ 是**下限**，题量按手速倒推，不足用变式重复补满。
 *
 * 档位判定顺序（不能换，命中即停）：
 *   ① 断档 ≥7 天   → restart  先重学旧词，新词冻结一周
 *   ② 到期 >45     → settle   清账期，零新词，每天 26 词（**不看断档**，见 tierOf 注释）
 *   ③ 断档 2–6 天  → recover  恢复期，零新词
 *   ④ 其余          → normal
 */

import { bjAddDays, bjDiffDays, bjDayStart, bjDow, bjIsWeekend, bjShort } from './bj'
import type { Progress } from '../types'

export type Tier = 'normal' | 'settle' | 'recover' | 'restart' | 'sat' | 'sun'

export type SegKind =
  | 'warm'    // 热身闪卡（不判分）
  | 'learn'   // 新词教学卡（不判分）
  | 'review'  // 到期复习（拼写，判分）
  | 'recall'  // 新词提取（拼写，判分）
  | 'choice'  // 听音选义（判分，两步确认）
  | 'spell'   // 拼写（判分）
  | 'base'    // 基础词（小学高频，只考写，不占教材词的配额）
  | 'drill'   // 变式重复（同词换题型，填充池）
  | 'paper'   // 纸笔（判分）
  | 'sent'    // 句子拼装（意群块，判分）
  | 'mean'    // 句意选择（整句英文四选一，判分）
  | 'test'    // 周测/单元测（判分）
  | 'wrap'    // 结算收尾

export interface PlanSeg {
  k: SegKind
  label: string
  /** 预计分钟 */
  min: number
  /** 涉及词数 */
  words: number
  /** 预计交互次数（题数） */
  q: number
}

export interface StudyConfig {
  /** 工作日目标时长（分钟）：只用来**排版题量**，不再当完成闸门 */
  minMinWork: number
  /** 周末目标时长 */
  minMinWeekend: number
  /** 工作日封顶（防磨洋工） */
  maxMinWork: number
  /** 周末封顶 */
  maxMinWeekend: number
  /**
   * 配置版本号。云端快照里存着旧版 studyCfg，
   * 旧版本号一律丢弃、回落到当前默认值——否则改完默认值，
   * 孩子浏览器里那份老三十分钟的配置会把新值盖回来。
   */
  cfgRev?: number
  /** 新词上限（引擎还会按遗忘率下调） */
  newWordCap: number
  /** 清账期每天清多少词 */
  settlePerDay: number
  /** 到期词超过这个数且断档≥2 天 → 进清账档 */
  settleThreshold: number
  /** 单题速答阈值（毫秒） */
  fastMs: number
  /** 空闲间隔（毫秒）：两次操作间隔超过这个值，那段时间不算有效学习 */
  idleGapMs: number
  /** 填充池上限（防注水） */
  fillMax: number
  /**
   * 学校单元每天保底几个新词。
   *
   * 之前清账档是「零新词」的硬规则，结果 p1 卡在清 unit01–03 的旧账里，
   * 学校讲到 unit04（64 词只碰过 29 个），App 一个 unit04 的词都不给。
   * 课堂进度不能等旧账清完，所以清账/恢复档也留一个小口子。
   */
  schoolNewPerDay: number
  /** 是否启用三周爬坡（18→24→30）。家长想一步到位就关掉 */
  rampOn: boolean
  /** 切换日：这之前的天按老口径算打卡，之后按新口径 */
  cutoverDay: string
}

/**
 * 默认配置（2026-10-29 按真实数据重定）。
 *
 * 旧值 30 / 60 / 45 / 80 是从「家长希望他每天学半小时」推出来的，
 * 但 p1 的 19 天真实记录是：工作日 2.5–10 分钟、周末 28–35 分钟、秒/题中位 12–14 秒。
 * 拿 30 分钟当闸门的结果是：他每天都只坐 10 分钟，于是**每天都被判未完成**，
 * 断档天数一路涨，档位越滑越重（恢复档→清账档），题量反而越堆越大。
 * 现在的口径：
 *   - minMin 只是「排多少题」的目标，不是完成条件（见 gateCheck）；
 *   - 完成 = 必做题做完 + 看答案不超 40%；
 *   - maxMin 才是有牙齿的那条：到点强制收尾。
 * 爬坡（18→24→30）一并关掉——基线本来就该是他做到的 13 分钟，不是三周后爬到 30。
 */
export const DEFAULT_CFG: StudyConfig = {
  // v4：settleThreshold 45→80。旧 cfgRev=3 的云端快照会被 migrateStudyCfg 丢掉，
  // 否则家长后台里存着的 45 会把新默认顶回来
  cfgRev: 4,
  minMinWork: 13,
  minMinWeekend: 30,
  maxMinWork: 30,
  maxMinWeekend: 50,
  newWordCap: 6,
  /*
   * 清账期每天清多少题（不是词）。
   *
   * 16 → 30（2026-11-21）。16 是「每词一天只碰一遍」时代的数，
   * 折算下来 review 段 8 个词 16 题，一天只碰 8 个到期词——
   * 而 U1–U4 有 164 个写不出来的词，一天 8 个要 20 天才过一遍，期末前跑不完两轮。
   * 30 题在 reviewWordsOf 里折成 15 个词、每词 2 遍：认一遍、写一遍，
   * 正是「每天 15 个词，每个词过两关」。
   */
  settlePerDay: 30,
  // 45 → 80（2026-10-31）。45 这个数是在「每词一天只碰一遍」的前提下定的：
  // 池子超过 45 说明清不动。但那个前提本身是错的——S 卡在 1 是因为答错后再答对
  // 不记账，不是因为词多。记账修好之后，80 以内正常档也清得动，
  // 阈值压太低只会让清账档一年到头挂着，周末档和周测永远排不上。
  settleThreshold: 80,
  fastMs: 1500,
  idleGapMs: 60000,
  fillMax: 40,
  schoolNewPerDay: 4,
  rampOn: false,
  cutoverDay: '',
}

/** 爬坡三周的下限（分钟）。默认 cfg.rampOn=false，这套只在家长手动打开时生效。 */
export const RAMP_MIN = [18, 24, 30] as const

/** 第几周（0 起），按 rampStart 到今天的自然日差 ÷ 7，最多 2 周 */
export function rampWeekOf(rampStart: string, dayKey: string): number {
  if (!rampStart) return 2
  const d = bjDiffDays(dayKey, rampStart)
  if (d <= 0) return 0
  return Math.min(2, Math.floor(d / 7))
}

/** 爬坡后的下限：取「目标」和「本周值」的小者，目标低于 18 就按目标 */
export function rampMinOf(target: number, week: number): number {
  const w = RAMP_MIN[Math.max(0, Math.min(2, Math.round(week)))]
  return Math.min(target, w)
}

export interface PlanInput {
  dayKey: string
  /** 距上次有效学习的自然日差；0 = 今天学过/首次使用 */
  gapDays: number
  /** 今天到期词数 */
  dueN: number
  /** 未掌握词数（S < 4） */
  weakN: number
  /** 钉子词数（lapses ≥ 4） */
  nailN: number
  /**
   * 手上有几个「拼写没过」的词（v11）。
   *
   * 只有它 > 0，工作日与清账档才排纸笔段——原来排不排只看 «今天有没有到期词»。
   * 到期池迟早会被清空，可拼写错词是另一条独立的线：词到期复习时
   * 只用选择题就能答对，S 涨到 4 之后拼写关才会再考它，那时候早就忘了。
   * 这一段的存在理由是「写」，理由在就不该被到期数关掉。
   */
  paperN?: number
  /**
   * 临时停掉纸笔段。
   *
   * 2026-11-09 起停一周：11-08、11-09 连续两天 0 张照片，这一段的实际作用
   * 已经只剩「给他一个跳过按钮」——他进段、不拍、走人，账面还留 3 个必做，
   * 结算页反复劝他补拍，他一次都没补。等能盯住动笔了再放回来。
   */
  paperOff?: boolean
  /**
   * 今天排几个基础词（小学高频词，只考写）。
   *
   * 2026-11-21 加的独立通道：教材词那 164 个写不出来的洞要靠日常复习补，
   * 但小学的底子（apple / table / water）是另一个洞，混在主池里会被
   * 「钉子词优先」挤到永远轮不到。所以单开一段、固定 5 个，
   * 只考写，不参与主池的到期排序。
   */
  baseN?: number
  /** 近 7 天遗忘率 0–1 */
  forgetRate: number
  /** 近 7 天单题中位耗时（秒），没有历史用 20 */
  perItemSec: number
  /** 本单元是否还有没学的新词（可教学） */
  hasNew: boolean
  /** 学校正在讲的单元还剩几个没学过的词（没有则 0） */
  schoolLeft?: number
  /** 爬坡第几周（0/1/2）。不传 = 不爬坡，按下限原值 */
  rampWeek?: number
  cfg?: Partial<StudyConfig>
}

export interface DayPlan {
  dayKey: string
  tier: Tier
  /** 给人看的一句话档位说明 */
  tierNote: string
  gapDays: number
  /** 有效时间下限 / 封顶（分钟） */
  minMin: number
  maxMin: number
  /** 目标交互次数（由下限和手速倒推） */
  targetQ: number
  /** 本次用的单题耗时（秒），实测值或 20 兜底 */
  perItemSec: number
  /** 爬坡第几周（0/1/2）；不爬坡时为 2 */
  rampWeek: number
  /** 今天该清的到期词数（可能小于 dueN，剩下的顺延不丢） */
  dueN: number
  /** 今天该学的新词数（含学校单元保底词） */
  newN: number
  /** 其中属于学校单元的有几个（0 = 今天没排学校词） */
  schoolN: number
  /** 今天排了几个基础词 */
  baseN: number
  segs: PlanSeg[]
  /** 段预计总时长 */
  estMin: number
  /** 是否周末（决定段结构） */
  weekend: boolean
  dow: number
}

/** 合并配置（家长后台可覆盖任意字段） */
export function mergeCfg(part?: Partial<StudyConfig>): StudyConfig {
  return { ...DEFAULT_CFG, ...(part || {}) }
}

/**
 * 旧版配置作废。
 *
 * 云端快照和 localStorage 里存着 v1 的 studyCfg（30/60/45/80、rampOn=true）。
 * 那份配置会在同步时盖回本地，把新默认值顶掉——死锁会原样复活。
 * 所以加载时检查 cfgRev：版本对不上就整份丢掉，回落到当前默认值。
 * 家长之后在后台改的参数都会带 cfgRev（见 setStudyCfg），不会被误伤。
 */
export function migrateStudyCfg(sc?: Partial<StudyConfig>): Partial<StudyConfig> | undefined {
  if (!sc) return undefined
  const rev = Number(sc.cfgRev || 0)
  if (rev === DEFAULT_CFG.cfgRev) return sc
  // 只有确实带了旧值的才丢；空对象留着无害
  return Object.keys(sc).length ? undefined : sc
}

/** 新词额度：看近 7 天遗忘率，不是固定数 */
export function newAllowOf(forgetRate: number, cfg: StudyConfig, hasNew: boolean): number {
  if (!hasNew) return 0
  const cap = Math.max(0, Math.round(cfg.newWordCap))
  if (forgetRate > 0.30) return Math.min(cap, 3)
  if (forgetRate < 0.15) return Math.min(cap, 8)
  return cap
}

/**
 * 判定档位（顺序不能换）。
 *
 * 清账档**不再要求断档 ≥2 天**：原来写 `dueN > 45 且 gapDays >= 2`，结果是
 * 上线首日清账、第 2 天孩子昨天刚学过（gap=1）就落回 normal，新词额度恢复，
 * 150 个到期词还没清完又开始欠新债。到期堆着就是清账，清到 45 以下自动退出。
 *
 * 断档阈值也放宽了（2026-10-29）：原来 2 天就恢复档、7 天就重启档。
 * 但 p1 的实际节奏是一周里有 1–2 天不开（10-19~10-25 缺 23 号），
 * 断两天在他是常态，不是事故。所以：
 *   - 断 3 天以上才算「恢复档」
 *   - 断 10 天以上才算「重启档」（重启档要冻结新词、重学 12 个旧词，代价很大）
 */
export function tierOf(gapDays: number, dueN: number, cfg: StudyConfig, dayKey: string): Tier {
  if (gapDays >= 10) return 'restart'
  /*
   * 积压到阈值两倍（默认 160）就压过一切，包括断档恢复和周末。
   * 这个量级已经不是「有点多」，再不集中清就永远追不上。
   */
  if (dueN > cfg.settleThreshold * 2) return 'settle'
  // 断了 3 天先恢复：新词冻结、只复习。这一步排在清账之前，
  // 因为断档回来第一天塞满到期词只会让人第二天不打开（见「时间死锁」那条教训）。
  if (gapDays >= 3) return 'recover'
  /*
   * 周末档排到普通清账之前（2026-10-31）。
   *
   * 原来清账判定在周末之前，而 p1 的到期池常年在 100 以上，
   * 结果是周六周日连着走清账模板：周测、拼句、纸笔这三段整个周末都排不上。
   * 他那两天才有整块时间，恰恰是最该做周测和拼句的时候。
   *
   * 周末不是不清账——周末模板里本身就有「到期复习」段，只是词数少。
   */
  if (bjIsWeekend(dayKey)) return bjDow(dayKey) === 0 ? 'sun' : 'sat'
  if (dueN > cfg.settleThreshold) return 'settle'
  return 'normal'
}

const TIER_NOTE: Record<Tier, string> = {
  normal: '正常工作档',
  settle: '清账档：积压太多，先集中清到期词，暂不学新词',
  recover: '恢复档：刚断了几天，先复习不学新词',
  restart: '重启档：断了 10 天以上，先重学旧词，新词冻结',
  sat: '周六：清账 + 书写',
  sun: '周日：周测 + 讲卷',
}

/**
 * 档位说明。清账档要分两套措辞：
 * 写死「暂不学新词」但实际排了 4 个课本新词，孩子和家长都会觉得系统在说假话。
 */
function tierNoteOf(tier: Tier, schoolN: number): string {
  if (tier === 'settle' && schoolN > 0) {
    return `清账档：到期词积压，先集中清，每天另外跟课本学 ${schoolN} 个新词`
  }
  return TIER_NOTE[tier]
}

/** 段规格表：每段的「人均耗时」用于估算（秒/题） */
const SEG_SEC: Record<SegKind, number> = {
  warm: 8, learn: 25, review: 20, recall: 22, choice: 9,
  spell: 24, drill: 14, paper: 40, sent: 45, mean: 30, test: 16, wrap: 30,
  // 基础词只考写，和拼写同价：一个词真写出来约 24 秒
  base: 24,
}

function seg(k: SegKind, label: string, words: number, q: number): PlanSeg {
  const min = Math.max(0.5, Math.round(((q * SEG_SEC[k]) / 60) * 10) / 10)
  return { k, label, words, q, min }
}

/**
 * 到期复习段该排几个词。
 *
 * 题数由时长定，词数压到题数的一半（最少 6 个）——平均每词 2 遍。
 * 2026-10-31 之前 words === q，一个词一天只碰一遍：首遍答错就停 S=1，
 * 第二天照样到期，到期池从 56 涨到 108，清账档天天触发。
 * 多复现一遍不是加量（题数没变），是把同样的时间用在同一个词上。
 */
function reviewWordsOf(q: number): number {
  // 到期池空了（当天已经清完）就别再占位：留 6 个词 + 0 题会让题库
  // 按「词数」出满 6 道，计划的时长估算和实际题数对不上
  if (q <= 0) return 0
  return Math.max(6, Math.ceil(q / 2))
}

/**
 * 生成今日计划。纯函数——同样的输入永远得到同样的计划，
 * 所以刷新页面不会换题，也不会因为重算导致「昨天做了 5 段今天变 3 段」。
 */
export function buildPlan(inp: PlanInput): DayPlan {
  const cfg = mergeCfg(inp.cfg)
  const weekend = bjIsWeekend(inp.dayKey)
  const baseMin = weekend ? cfg.minMinWeekend : cfg.minMinWork
  // 三周爬坡只作用在工作日：周末本来就有 60 分钟，不存在「突然翻倍」的落差
  const minMin = (!weekend && cfg.rampOn && typeof inp.rampWeek === 'number')
    ? rampMinOf(baseMin, inp.rampWeek)
    : baseMin
  const maxMin = weekend ? cfg.maxMinWeekend : cfg.maxMinWork
  const tier = tierOf(inp.gapDays, inp.dueN, cfg, inp.dayKey)
  const paperN = inp.paperN || 0

  /*
   * 目标交互次数：时间下限 ÷ 单题耗时。手快 → 题多，手慢 → 题少，时间一样。
   *
   * 下限从 6 秒提到 18 秒（2026-11-21）。
   * 6 秒这个下限是按「四选一乱点」的实测定的：11-19 那一场 42 题、4.2 分钟，
   * 单题 6 秒。按 6 秒反推，22 分钟能排 220 题——数字很漂亮，实际是点过去的。
   * 现在四选一答错必须写出来（见 Today 的重做分支），一个词从认到写至少 15–20 秒，
   * 6 秒的手速已经不是「快」，是「没做」。18 秒是「真的写一遍」的下限，
   * 低于它的实测值不采信——否则历史脏数据会一直把题量顶到做不完。
   */
  const perItem = Math.min(60, Math.max(18, inp.perItemSec || 20))
  const targetQ = Math.round((minMin * 60) / perItem)

  // 重启档不给新词：文案写的是「新词冻结」，代码也得真冻。
  // 之前把 restart 也算进 newAllowOf，结果「本单元重学 12 题」里塞的是 6 个
  // 从没见过的词（教学卡池 fresh 优先），标签和行为对不上：
  // 断档一周回来的孩子该先补旧的，不该一边说冻结一边上新课。
  const newN = tier === 'normal' ? newAllowOf(inp.forgetRate, cfg, inp.hasNew) : 0

  /**
   * 学校单元保底词。
   *
   * 旧规则是「清账期零新词」，本意是别一边欠旧账一边加新债。但 p1 的实账是：
   * 到期 127 个、里面 122 个 S=1，照这个规则要清三四周；而学校已经讲到 unit04，
   * 64 个词只碰过 29 个。也就是说课堂每天在推进，App 一个月不给他一个新词。
   * 所以清账/恢复/周末也留一个小口子，每天 schoolNewPerDay 个。
   * 唯一例外是重启档（断 10 天以上）：回来先补旧账，不上新课。
   */
  const schoolLeft = Math.max(0, inp.schoolLeft || 0)
  const schoolN = tier === 'restart'
    ? 0
    : (tier === 'normal' ? Math.min(schoolLeft, newN) : Math.min(schoolLeft, cfg.schoolNewPerDay))
  /** 教学段只排一批：正常档就是新词额度，其他档就是学校保底词 */
  const teachN = tier === 'restart' ? 0 : Math.max(schoolN, newN)

  // 今天能处理多少到期词：按「每词 2 轮（拼写 + 选义）」估容量
  const reviewMin = Math.max(3, Math.round(minMin * 0.42))
  const capByTime = Math.floor((reviewMin * 60) / (perItem * 1.8))
  let dueToday = Math.min(inp.dueN, Math.max(6, capByTime))
  if (tier === 'settle') dueToday = Math.min(inp.dueN, cfg.settlePerDay)
  if (tier === 'restart') dueToday = Math.min(inp.dueN, 12)

  const segs: PlanSeg[] = []

  /*
   * ── 预习：先听一遍、看一遍，再去考同一批词（不判分）──
   *
   * 2026-11-02 从 3 个扩到 8 个。当天 D1 的实账：到期 118 个词，S 最高只有 2.3
   * （1.0 有 59 个、1.5 有 40 个），一个都没爬过 3。首答正确率 37%，而答错一次
   * S 就归 1——一个 S=1 的词要连续 4 次答对才够到拼写门槛（canSpell 要 S≥4），
   * 概率 1.9%，等于这批词永远不会被写、永远不会涨。池子每天到期 59 个、只清 16 个，
   * 差额补不上，只会越堆越大。
   *
   * 37% 是裸考的正确率：小学词几乎忘光、音形对不上，冷启动只能瞎猜。
   * 同一场里先给一遍再看，正确率才起得来——这是唯一能把 S 从 1.5 抬出去的杠杆。
   *
   * 成本很低：flash 卡每个约 8 秒，8 个多花 40 秒，且不判分、不计入必做。
   */
  const previewN = tier === 'restart' ? 0 : Math.min(8, inp.dueN)
  if (previewN > 0) segs.push(seg('warm', `预习 ${previewN} 个词`, previewN, previewN))

  /*
   * 基础词段（v12）——紧跟在预习后面。
   *
   * 位置有讲究：这一段全是小学词（go / big / school / apple），他大概率会写，
   * 开局先给 5 道「我会」的题，比一上来就是 15 个错的词更坐得住。
   * 也绝不能排到后面：工作日一场 45 题，排在第 35 题等于没排
   * （11-01 纸笔段排在周测后面、0 词 0 照片，就是同一个死法）。
   *
   * 基础词不进到期池，所以预习卡露不出来——泄题的口子在这里是关的。
   */
  const baseN = Math.max(0, Math.min(8, inp.baseN || 0))
  if (baseN > 0) segs.push(seg('base', `基础词 ${baseN} 个`, baseN, baseN))

  // ── 教学段统一放热身之后：趁还没疲劳把新课过一遍，教完立刻提取 ──
  if (teachN > 0) {
    segs.push(seg('learn', `新课 ${teachN} 个词`, teachN, teachN))
    segs.push(seg('recall', '刚教的写一遍', teachN, teachN))
  }

  if (tier === 'restart') {
    // 先重学旧词：教学卡为主，不判分；末尾少量判分确认
    // 教的和考的是同一批到期词（qbank 里 taught 传给下一段），所以标签写清楚，
    // 别再说「本单元」——到期词是按风险排的，跨单元，本来就不是「本单元」。
    const n = 12
    segs.push(seg('learn', '重学 12 个旧词', n, n))
    segs.push(seg('review', '拼出刚教的 8 个', 8, 8))
    // 重启档只拼已经学过词的老句子，不引新句
    segs.push(seg('sent', '拼两句老句子', 2, 2))
  } else if (tier === 'settle' || tier === 'recover') {
    // 只清到期。清账要清得多，恢复只清一半
    /*
     * 选义段从「到期数的一半」收到「四分之一」，最少 4 题（2026-11-02）。
     *
     * 理由不是省时间，是这一段和「到期复习」撞题型：到期池现在 118 个词
     * 全是 S<4，review 段出的本来就是听音选义（canSpell 要 S≥4 才给拼写）。
     * 同一批词、同一个题型，前后各来一遍，第二遍纯属重复劳动——
     * 而这 6 题省下来刚好换 8 个词的预习（预览）。
     *
     * 留 4 题的作用是「换一批词」：review 段吃前 8 个，选义段往后取，
     * 让当天见过的词从 8 个扩到 10 个以上，而不是在原地里打转。
     */
    const half = Math.max(4, Math.floor(dueToday / 4))
    // 词数减半、题数不变：同样时间，每个词多做一遍（见 qbank 的 pushGraded）。
    // 到期池清得慢一点没关系——S 涨上去之后这些词本来就不用天天来。
    segs.push(seg('review', '到期复习', reviewWordsOf(dueToday), dueToday))
    /*
     * 纸笔紧跟到期复习，别排在选义后面。
     * 积压档一天只有 39 题，他工作日就做 20–40 题——排在第 37 题等于没排。
     * 刚复习完的词正好拿来写，是这一段最该验的东西。
     */
    if (!inp.paperOff && (dueToday > 0 || paperN > 0)) segs.push(seg('paper', '纸笔 3 词', 3, 3))
    // 钉子词从 5 词 10 题收到 3 词 6 题：错 ≥4 次的词本来就在到期池里排最前，
    // review 段第一个就考它们，这一段只是换题型的补充，不需要再来 10 道
    if (inp.nailN > 0) segs.push(seg('drill', `钉子词 ${Math.min(3, inp.nailN)} 个`, Math.min(3, inp.nailN), Math.min(3, inp.nailN) * 2))
    segs.push(seg('choice', '听音选义', half, half))
    // 积压期只读不出：读懂整句不占工作记忆，拼装会拖慢清账节奏
    if (tier === 'settle') segs.push(seg('mean', '读懂两句', 2, 2))
  } else if (tier === 'sun') {
    /*
     * 周日：先动笔，再周测。
     *
     * 纸笔原来排在第 7 段（周测、到期复习、钉子词之后）。11-01 实测：
     * 他走到周测就用完了耐心，20:40 收工，纸笔 0 词 0 张照片——
     * 最该练的「提笔写」永远轮不到。4 个词连写带拍照约 3 分钟，
     * 挪到教学段之后、周测之前，他必然遇到。
     */
    if (!inp.paperOff) segs.push(seg('paper', '纸笔 4 词', 4, 4))
    segs.push(seg('test', '周测 30 题', 30, 30))
    const sunRv = Math.max(8, Math.floor(dueToday * 0.5))
    segs.push(seg('review', '到期复习', reviewWordsOf(sunRv), sunRv))
    if (inp.nailN > 0) segs.push(seg('drill', `钉子词 ${Math.min(5, inp.nailN)} 个`, Math.min(5, inp.nailN), Math.min(5, inp.nailN) * 2))
    segs.push(seg('mean', '读懂 4 句', 4, 4))
    segs.push(seg('sent', '拼出 4 句', 4, 4))
    segs.push(seg('drill', '错题归类复盘', 0, 8))
  } else if (tier === 'sat') {
    // 周六：清账 + 书写
    const n = Math.min(dueToday, 28)
    segs.push(seg('review', '到期复习', reviewWordsOf(n), n))
    if (inp.nailN > 0) segs.push(seg('drill', `钉子词 ${Math.min(5, inp.nailN)} 个`, Math.min(5, inp.nailN), Math.min(5, inp.nailN) * 2))
    if (!inp.paperOff) segs.push(seg('paper', '纸笔 8 词', 8, 8))
    segs.push(seg('mean', '读懂 4 句', 4, 4))
    segs.push(seg('sent', '拼出 4 句', 4, 4))
    segs.push(seg('choice', '混合小测', 20, 20))
  } else {
    // 正常工作日：先认词，再读整句，最后拼句。
    // 顺序不能反：句意选择会显示整句英文，排在拼写前面就等于把答案给出去。
    segs.push(seg('review', '到期复习', reviewWordsOf(dueToday), dueToday))
    /*
     * 工作日也要动笔（v9）。
     *
     * 他的主要症状是「纸上提笔写不出来」，而改之前纸笔段只在周末和清账/重启档出现——
     * 一周动笔 2–3 次、每次 2–8 个词，工作日一个都不写。光靠选择题提不上书写。
     *
     * 位置押在「到期复习」之后：刚认过一轮就写，是对这一轮的真检验。
     * 别再往后排了——他工作日一场只坐 2.5–10 分钟（20–40 题），
     * 排在「巩固」之后是第 40 题，等于不存在（11-01 周日版纸笔 0 词就是这么来的）。
     * 3 个词连写带拍照判分约 2 分钟。到期池空的时候不排——没有词可写，qbank 会产出空段。
     */
    if (!inp.paperOff && (dueToday > 0 || paperN > 0)) segs.push(seg('paper', '纸笔 3 词', 3, 3))
    segs.push(seg('choice', '听音选义', Math.max(5, Math.min(dueToday, 10)), Math.max(5, Math.min(dueToday, 10))))
    // 段名写「巩固」不写「拼写」：这一段按词的 S 分流，
    // S 低的词出的是听音选义，写「拼写」就和实际题型对不上
    segs.push(seg('spell', '巩固', Math.max(5, Math.min(dueToday, 10)), Math.max(5, Math.min(dueToday, 10))))
    segs.push(seg('mean', '读懂 3 句', 3, 3))
    segs.push(seg('sent', '拼出 3 句', 3, 3))
  }

  // ── 缺口填充（顺序不能反）：还堆着到期词就先清到期，队列空了才做变式重复 ──
  // 旧逻辑直接补变式重复，结果清账期 182 个词到期、只清 26 个，
  // 剩下 11 分钟却拿去「同词换题型」——放着 156 个到期词不管，纯属浪费。
  let estMin = segs.reduce((s, x) => s + x.min, 0)
  let gap = minMin - estMin - 1   // 留 1 分钟收尾
  const remainingDue = inp.dueN - dueToday
  if (gap > 1 && remainingDue >= 4) {
    const byDue = Math.min(remainingDue, cfg.fillMax, Math.round((gap * 60) / SEG_SEC.review))
    if (byDue >= 3) {
      segs.push(seg('review', `继续清到期 +${byDue} 题`, reviewWordsOf(byDue), byDue))
      dueToday += byDue
      estMin += Math.round(((byDue * SEG_SEC.review) / 60) * 10) / 10
      gap = minMin - estMin - 1
    }
  }
  if (gap > 1) {
    const fillQ = Math.min(cfg.fillMax, Math.round((gap * 60) / SEG_SEC.drill))
    if (fillQ >= 4) {
      segs.push(seg('drill', `变式重复 ${fillQ} 题`, Math.ceil(fillQ / 2), fillQ))
      estMin += Math.round(((fillQ * SEG_SEC.drill) / 60) * 10) / 10
    }
  }

  segs.push(seg('wrap', '结算', 0, 1))
  estMin += segs[segs.length - 1].min

  return {
    dayKey: inp.dayKey,
    tier,
    tierNote: tierNoteOf(tier, schoolN),
    gapDays: inp.gapDays,
    minMin, maxMin, targetQ,
    perItemSec: perItem,
    rampWeek: typeof inp.rampWeek === 'number' ? inp.rampWeek : 2,
    dueN: dueToday,
    newN: teachN,
    schoolN,
    baseN,
    segs,
    estMin: Math.round(estMin),
    weekend,
    dow: bjDow(inp.dayKey),
  }
}

/**
 * 上次真正学过的一天，三个来源取最晚者：
 *  ① lastDay          —— 老页面（听写/单元测）打卡
 *  ② dayLog[k].done   —— 每日流水线结算
 *  ③ lastActiveDay    —— 云端 sessions 表里最后一条练习记录（服务端算好带回）
 *
 * 只看 lastDay 会严重误判，线上踩过两次：
 *  · 孩子 10-07 之后改用「每日计划」，那条线不写 lastDay → lastDay 冻在 10-07
 *  · 于是 10-29 被判成「断档 22 天」→ 天天重启档，新词/听音选义/句意选择全被压掉
 * 实际孩子 10-25 还在学（sessions 有 4 条记录），真实断档只有 4 天。
 * 所以 ③ 必须进判定——它是唯一能覆盖「每日计划」这条线的证据。
 */
export function lastStudyDay(p: Progress, dayKey: string): string {
  const cands: string[] = []
  if (p.lastDay) cands.push(p.lastDay)
  if (p.lastActiveDay) cands.push(p.lastActiveDay)
  for (const [k, l] of Object.entries(p.dayLog || {})) {
    if (!l?.done) continue
    cands.push(k)
  }
  // 时钟错乱的未来日不认（否则会算出负断档）
  return cands.filter(d => bjDiffDays(dayKey, d) >= 0).sort().pop() || ''
}

/** 距上次真正学习的天数；从没学过返回 0（首次使用不算断档） */
export function gapDaysOf(p: Progress, dayKey: string): number {
  const last = lastStudyDay(p, dayKey)
  return last ? Math.max(0, bjDiffDays(dayKey, last)) : 0
}

/**
 * 近几天做过的句子库 id——句子跨天去重的数据源。
 *
 * 为什么需要：一个单元只有 23–34 句（194 句 ÷ 7 单元），每天出 3–5 句，
 * **5–8 天就见底**。qbank 内部的 usedSents 只在同一批内去重，跨天零记录，
 * 所以第二周开始孩子做的全是上周的原句。家长看到「句子关 90%」，
 * 实际那是记住了选项位置，不是读懂了。
 *
 * 为什么不设时间窗：如果只取近 5 天，单元一循环就重新开始重复；
 * 取全量才能做到「先把没做过的一遍做完，再第二轮」。日账本本身是
 * 按天存的、体量很小，扫 60 天也就几十个 id。
 *
 * 不含当天：当天已经出过的句子由 qbank 内部的 usedSents 管，
 * 两边都塞进去会让「从头重做」也拿不到新句。
 */
export function recentSentsOf(p: Progress, dayKey: string, days = 60): string[] {
  const out = new Set<string>()
  for (const [k, v] of Object.entries(p.dayLog || {})) {
    if (!v?.sentIds?.length) continue
    const gap = bjDiffDays(dayKey, k)
    if (gap < 1 || gap > days) continue    // 当天 / 未来日 / 太久以前都不算
    for (const id of v.sentIds) out.add(id)
  }
  return [...out]
}

/**
 * 清账轮转：今天优先清哪个单元。
 *
 * 旧逻辑纯按 risk 跨单元乱跳（钉子词 +1000、逾期 +600、S 低 +90），
 * 结果孩子每天打开看到的是「unit01 三个 + unit03 五个 + unit04 两个」，
 * 全是陌生面孔，没有一个「这一批我好像见过」的落点。
 *
 * 按单元轮转后，今天轮 unit02 就一路清 unit02。同单元的词共享语境
 * （同一篇课文的词互相带），认出一个能带出一片，比跨单元跳着练舒服得多。
 * 取模用自然日序数，所以换天必换单元，不依赖任何随机数。
 */
export function rotateUnitOf(units: string[], dayKey: string): string {
  const list = Array.from(new Set(units.filter(Boolean))).sort()
  if (!list.length) return ''
  const ord = Math.floor(bjDayStart(dayKey) / 86400000)
  return list[((ord % list.length) + list.length) % list.length]
}

/**
 * 按单元重排到期队列：钉子词置顶 → 今天轮到的单元 → 其余按原风险序。
 *
 * 钉子词（lapses ≥ 4）不参与轮转，永远排最前：这批词不拿下会一直占着
 * 到期名额，把它们跟轮转绑定等于让队列永远清不动。
 */
export function rotateByUnit<T extends { word: string; state?: { lapses?: number } }>(
  list: T[], todayUnit: string, unitOf: (w: string) => string
): T[] {
  if (!todayUnit || list.length === 0) return list
  const nails: T[] = []
  const rest: T[] = []
  for (const x of list) {
    if ((x.state?.lapses || 0) >= 4) nails.push(x)
    else rest.push(x)
  }
  const mine = rest.filter(x => unitOf(x.word) === todayUnit)
  const others = rest.filter(x => unitOf(x.word) !== todayUnit)
  return [...nails, ...mine, ...others]
}

/**
 * 计划是否达标（2026-10-29 起只剩两条真闸门）：
 *  ① 必做（判分段）全部做完
 *  ② 看答案的题不超过 40%
 * 有效时长不计入判定——它只决定今天排多少题。详见 gateCheck。
 */
export interface GateInput {
  effSec: number
  plan: DayPlan
  mustDone: number
  mustTotal: number
  peekN: number
  qN: number
  /**
   * 今天主动跳过了纸笔段（没拍照）。
   *
   * 纸笔是唯一「不在屏幕上作答」的环节，照片是它的全部凭证——自评全对
   * 而没有照片，等于什么都没交。所以跳过了就是跳过，必做可以满，但当天不算完成。
   *
   * 注意：跳过时 mustTotal 已经把这几个词剔掉了（见 Today 的 mustAll），
   * 否则必做永远是 24/27，凑不满，孩子会卡在结算页出不去（2026-11-02 实测）。
   */
  paperSkip?: boolean
}

export interface GateResult {
  /** 是否达到目标时长。**只用于展示进度，不再是完成条件** */
  timeOk: boolean
  mustOk: boolean
  peekOk: boolean
  /** 今天跳过了纸笔段 */
  paperSkip: boolean
  done: boolean
  /** 距目标时长还差多少秒（展示用） */
  needSec: number
  /** 还差多少题 */
  needQ: number
  /** 给孩子的说明 */
  note: string
}

/**
 * 当日完成判定。
 *
 * ⚠️ 2026-10-29 拆除时间闸门。原来要求「有效时间满 minMin **且** 必做全做完」，
 * 而 p1 的真实记录是每天只坐 2.5–10 分钟（19 天里没有一天到 18 分钟）。
 * 双硬闸的后果是死锁：
 *   做 10 分钟 → 判未完成 → dayLog.done=false → 断档天数上涨
 *   → 进恢复/清账档 → 题量变大 → 更做不完 → 干脆不打开
 * 现在只留两个真闸门：必做题做完 + 看答案不超过 40%。
 * 时间降级成「今天排了多少题」的排版参数，做快了就早点收工，不额外加量。
 */
export function gateCheck(g: GateInput): GateResult {
  const mustOk = g.mustTotal > 0 && g.mustDone >= g.mustTotal
  // 看答案超过 40% 判不过（等于放弃了近一半题）
  const peekOk = g.qN === 0 || g.peekN / Math.max(1, g.qN) <= 0.4
  const timeOk = g.effSec >= g.plan.minMin * 60
  const needSec = Math.max(0, g.plan.minMin * 60 - g.effSec)
  const needQ = Math.max(0, g.mustTotal - g.mustDone)
  const paperSkip = !!g.paperSkip
  let note = ''
  if (mustOk && peekOk && paperSkip) note = '纸笔没做（没拍照），今天不算完成'
  else if (mustOk && peekOk) note = '今天完成'
  else if (!mustOk && !peekOk) note = `还有 ${needQ} 题没做完，另外看答案的题太多了`
  else if (!mustOk) note = `再做 ${needQ} 题就收工`
  else note = '看答案的题太多了，今天不算完成'
  return {
    timeOk, mustOk, peekOk, paperSkip, needSec, needQ, note,
    done: mustOk && peekOk && !paperSkip,
  }
}

/** 计划的「必做」题目总数（判分段才算） */
export function mustTotalOf(plan: DayPlan): number {
  return plan.segs
    .filter(s => MUST_SEGS.has(s.k))
    .reduce((n, s) => n + s.q, 0)
}

/**
 * 哪些段算「必做」。
 * drill（变式重复/钉子词）不计入——它是补时间的填充料，把它算进必做会让
 * 「必做 99 题」这种数字出现，孩子一看就崩，也和时间闸门重复约束。
 */
export const MUST_SEGS = new Set<SegKind>(['review', 'recall', 'choice', 'spell', 'sent', 'paper', 'test', 'base'])

/** 计划的人类可读摘要（首页一行 + 战报用） */
export function planHeadline(plan: DayPlan): string {
  const d = bjShort(plan.dayKey)
  const w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][plan.dow]
  return `${d} ${w} · ${plan.segs.filter(s => s.k !== 'wrap').length} 段 · 约 ${plan.estMin} 分钟`
}

/** 清账期还剩几天（首日 182 词 → 7 天） */
export function settleDaysLeft(dueN: number, cfg: StudyConfig): number {
  return Math.max(1, Math.ceil(dueN / Math.max(1, cfg.settlePerDay)))
}

/**
 * 手速的合理区间（秒/题）。太离谱的值（0 或 300）只可能是脏数据。
 *
 * 下限仍是 6：这里只负责清洗脏数据，**不做业务判断**。
 * 「低于 18 秒的手速不能用来排题」这条规则放在 buildPlan 的 perItem 里，
 * 因为它只影响排题量，不该改写 perItemSecOf 的返回值——
 * 家长端要看到真实的 6 秒，那正是「他在乱点」的信号，不能替它美化成 18。
 */
function clampSec(v: number): number {
  return Math.min(60, Math.max(6, Math.round(v)))
}

/**
 * 单题耗时（秒），取自近 7 天**实测**：有效时间 ÷ 作答题数。
 * 以前写死 20，结果「按手速倒推题量」成了空话——手快手慢排出来的题量一模一样。
 *
 * 两级数据源（v7）：
 *  ① 本地日账 dayLog（v5 之后才有）——最准，含分段耗时；
 *  ② 云端 sessions 近 7 天（cloudPace）——p1 的全部历史都在 sessions 里，
 *     日账是空的，只靠 ① 就永远按 20 秒算。他真实是 13 秒，
 *     题量被低估三分之一：本该 60 题的窗口只排了 40 题。
 *
 * 顺序是「本地够 10 题就不用云端」——本地含当天、含被掐掉的空转时间，
 * 云端是整场平均，用在「这块设备刚上手」的兜底更合适。
 */
export function perItemSecOf(p: Progress, dayKey: string, days = 7): number {
  const from = bjAddDays(dayKey, -(days - 1))
  let sec = 0, q = 0
  for (const [d, log] of Object.entries(p.dayLog || {})) {
    if (bjDiffDays(d, from) < 0) continue      // 比窗口还早
    if (bjDiffDays(d, dayKey) > 0) continue    // 未来（时钟错乱）
    sec += log.effSec || 0
    q += log.qN || 0
  }
  if (q >= 10 && sec > 0) return clampSec(sec / q)
  // 本地样本不足 → 用云端近 7 天。样本要求同样是 10 题，
  // 一两场 3 题的短 session 会把均值带偏。
  const c = p.cloudPace
  if (c && c.q >= 10 && c.sec > 0) return clampSec(c.sec / c.q)
  return 20
}

/**
 * 是否已到封顶（该强制收尾了）。
 * 封顶不生效的话，孩子会发现「慢慢做反而不用加」，最优策略就变成磨洋工（方案 11.5）。
 */
export function capHit(plan: DayPlan, effSec: number): boolean {
  return effSec >= plan.maxMin * 60
}

/**
 * 同一道题被重复提交时只算一道。
 *
 * 触发场景（2026-11-01 实测）：答错之后退出应用，再进来续做——续做只把
 * 「游标之前」的题锁成已判，正在做的那道会重新判一次。一天进出几次，
 * 同一道题就在流水里留几条。
 *
 * 旧算法把「提交条数」当「题数」：11-01 实际只做了 30 道题，却记成
 * 65 题 / 必做 65-65「完成」，而到期复习 21 题、纸笔 6 词、拼句 4 句
 * 一道都没做。同一天 10-31 的 287 条流水里，不同的「词+题型」只有 174 组。
 *
 * 有 qid 的按 qid 去重，保留首次出现的那条（也就是首答，正确率才对得上）；
 * 老存档里的记录没有 qid，原样保留——宁可多算，也不要把「同一段里同一个词
 * 出现两遍」这种真·两题并成一道。
 */
export function dedupeRecs<T extends { qid?: string }>(rs: T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const r of rs) {
    if (!r.qid) { out.push(r); continue }
    if (seen.has(r.qid)) continue
    seen.add(r.qid)
    out.push(r)
  }
  return out
}
