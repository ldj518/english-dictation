/**
 * 词级记忆强度引擎（v4 P1）。
 *
 * 取代 reviewQueue.ts 的固定档位 [1,2,4,7,15,30]。
 *
 * 为什么换：固定档位里「错 20 次」和「错 1 次」对系统是同一件事——都退回第 0 档，
 * 然后永远走 6 档出不去。孩子错 28 次对 8 次的 look forward to 卡在 stage 0
 * 整整 20 天，根因就在这。S 是连续量，答对翻倍（间隔越来越长）、答错归 1
 * （明天必到），失误次数另记在 lapses 里决定「怎么练」而不是「什么时候练」。
 *
 * 五条规则（全部纯函数，单测在 core 里）：
 *  1. 答对：S × 2，封顶 60 天
 *  2. 有提示（hinted）或速答（fast）：S × 1.5，封顶 60 ——「看一眼就会」不算真会
 *  3. 答错：S = 1，lapses + 1，明天必到
 *  4. 毕业：S ≥ 32 且连续 3 次无提示答对 → master = 2（退出日常队列，只进月测）
 *  5. 复习档位：3 = 已掌握（S≥4）/ 2 = 学习中 / 1 = 未掌握 / 0 = 从未答对
 */

import type { Progress } from '../types'
import { bjDayKey, bjAddDays, bjDiffDays, bjDayStart } from './bj'

/** 一个词的记忆状态 */
export interface WordState {
  /** 记忆强度，单位天。决定下次到期日 */
  S: number
  /** 下次到期日 yyyy-mm-dd（北京日） */
  due: string
  /** 累计答错次数。≥4 进钉子词清单，改走多通道 */
  lapses: number
  /** 连续无提示答对次数。达到 3 且 S≥32 毕业 */
  streak: number
  /** 0 学习中 / 1 已掌握(S≥4) / 2 已毕业 */
  master: number
  /** 最近一次作答时间戳 */
  at: number
  /** 累计答对次数 */
  ok: number
  /** 累计作答次数 */
  n: number
  /**
   * 「写对连击」——跨天、首答、真从零写对的连续次数（v12，2026-11-21）。
   *
   * 为什么另开一个计数器，不复用 streak：
   *  streak 只认「S≥32 且连续 3 次」才毕业。可一个错了 28 次的词要连续答对
   *  5 天 S 才从 1 爬到 32（1→2→4→8→16→32），中途错一次全归零。
   *  brightly 就是这样：错 28 次、对 20 次，两个半月还在池子里，
   *  每天排第一屏，每天首答错——它付出了最多的练习时间，却永远出不了本。
   *
   *  ss 的出口更短：连续 3 天首答写对 → 进 7 天观察期 → 再考对一次就毕业。
   *  这不是给钉子词开后门，是把「反复出现」换成「有终点」：
   *  3 次跨天写对已经能证明他不是当天记住的，7 天后再验一次是防侥幸。
   */
  ss?: number
  /**
   * 观察期到期日（yyyy-mm-dd）。有值 = 这个词已经连对 3 天，
   * 7 天后回考一次，对了毕业，错了从头攒。
   */
  watch?: string
  /**
   * 当日计分的最后一天（北京日）与当天已计分的次数（v10）。
   *
   * 为什么需要：`gradedRef` 的去重只在**同一轮**里有效，退出重进就清零。
   * 于是「做完一轮把答案全看完 → 退出 → 再进来做一遍」每一题都算「当天首次」，
   * S 照常翻倍，第二天就不来了。2026-10-31 晚上他用 13 分钟刷了 83 题，
   * 纸笔段 8 个词全判对、一张照片都没有，就是这么过的。
   */
  d?: string
  dn?: number
  /**
   * 最后一次进「重教通道」的北京日（2026-12-07）。
   *
   * 为什么需要：`lapses ≥ 8` 的词教过一次之后 lapses 不会变小，
   * 不加冷却它每天都会被选中重教，等于永远在教、永远不考。
   * 有它就变成「教 → 考三天 → 再教」，中间那几天是真正的测验。
   */
  rt?: string
}

export const S_MAX = 60
export const S_MASTER = 32
export const MASTER_STREAK = 3
export const LAPSES_NAIL = 4

/**
 * 重教通道（2026-12-07）。
 *
 * 家长问「他不会的词，不乱敲了咋办」——查出来的账是：
 *   stay in 错 21/35、such 20/37、freezing 15/25、painting 12/21、
 *   emperor 5/6、die 5/5（一次都没写对过）。
 * 这 6 个词吃掉 78 次失误，几乎是每天半小时里一大半的时间。
 *
 * 现在的循环是「到期 → 考 → 错 → 照着答案补做 → S 归 1 → 明天再考」。
 * 同一个词在同一个条件下提取失败 20 次，这条路就被练废了——越考越不会。
 * 有效的顺序是「先重新编码（看形、拆音节）→ 低负荷提取 → 逐步加难」，
 * 而系统原来只有后两步，缺第一步。
 *
 * 所以：错到一定程度的词今天**不出听写题**，出「先看再遮住打」的教学卡，
 * 这一遍不计分、不进错词本，明天才真考。
 *
 * 阈值 8 次是这个班子的实账：钉子词门槛是 4，4–7 次的词再考几次还有救；
 * 8 次以上、正确率不到一半的，继续裸考等于每天重演一次失败。
 */
export const RETEACH_MIN_LAPSES = 8
/** 正确率（ok/n）低于这个值才算「没学会」。蒙对率 25%，加上认得档，0.5 是分界 */
export const RETEACH_MAX_RATE = 0.5
/** 教过之后隔几天才允许再教。中间那几天的考试才是验证 */
export const RETEACH_GAP_DAYS = 3
/** 一天最多几个。多了这一段就把整场撑爆，他反而做不到该做的部分 */
export const RETEACH_PER_DAY = 3

/**
 * 这个词今天该不该走重教通道（纯函数）。
 *
 * 三个条件：错够多（lapses）、确实没学会（ok/n）、不在冷却期（rt）。
 * 四选一蒙对会把这个词的正确率抬高，所以正确率用全通道的 ok/n，
 * 不用只看拼写——宁可漏掉一个，也不要把他真会的词当成不会来教。
 */
export function needsReteach(s: WordState | undefined, day: string): boolean {
  if (!s) return false
  if ((s.lapses || 0) < RETEACH_MIN_LAPSES) return false
  if ((s.n || 0) < 5) return false
  if ((s.ok || 0) / s.n > RETEACH_MAX_RATE) return false
  if (s.rt && bjDiffDays(day, s.rt) < RETEACH_GAP_DAYS) return false
  return true
}

/**
 * 同一天同一个词最多记几次分（v10）。
 *
 * 第 3 次起只进流水（answers 表，家长能看），**不再动记忆状态**。
 *
 * 为什么是 2 而不是 1：当天「答错 → 重做答对」是正常学习，实测他一天里
 * feather / fisherman / fishing 都是错一两次再对。只认首答会把这种正常
 * 改正也一起打死，当天学会的词永远停在 S=1。
 *
 * 为什么必须封顶：答案在一轮里就全部暴露了（答错即显示正确写法），
 * 退出重进做第二遍等于照着答案抄。不封顶的话，一天刷 5 遍就能把
 * 一个 S=1 的词推到毕业，间隔重复整个机制失效。
 */
export const DAY_GRADE_CAP = 2

/**
 * 错词出本的门槛（v12）。
 *
 * 连续 3 天、每天首答、真从零写对 → 进 7 天观察期 → 再考对一次就毕业。
 * 为什么不是 5 次：S 从 1 翻到 32 要连对 5 天，中途错一次全归零，
 * 一个错了 28 次的词几乎不可能做到（brightly 实测两个半月没过）。
 * 3 次跨天已经能排除「当天短时记忆」，7 天后再验一次排除「这几天刚好在背」。
 */
export const SPELL_GOAL = 3

/** 观察期天数：连对 3 天之后再隔一周回考 */
export const WATCH_DAYS = 7

/** 新建一个词状态（首次答对） */
export function newState(now = Date.now()): WordState {
  return { S: 1, due: bjAddDays(bjDayKey(now), 1), lapses: 0, streak: 0, master: 0, at: now, ok: 0, n: 0 }
}

/**
 * 作答通道。决定「答对」到底算什么会了。
 *
 *  认得档：pick（听音选义）/ sent（句子拼装）/ mean（句意选择）
 *    这几关的正确答案就摆在眼前，选对了只能说明「认得」，
 *    不能证明会写。所以 S 最多推到 4（刚好跨进「已掌握」的门槛），
 *    不进连续答对，永远不可能靠选择题毕业。
 *
 *  产出档：spell（拼写）/ paper（纸笔）/ dict（整句听写）
 *    从零写出来才算真会，正常翻倍、正常累计 streak、能毕业。
 *
 * 为什么必须分：原来只有一个入口，且同一个词当天只判一次（gradedRef 去重）。
 * 如果当天的识别题排在拼写题前面，这个词的记忆状态就由那一次选择题定下来了，
 * 后面真正写出来的那次反而不记——「会选被记成会写」，实测已经攒了 449 条脏数据。
 */
export type Channel = 'pick' | 'sent' | 'mean' | 'spell' | 'paper' | 'dict'

/** 认得档通道：答对只推到这个强度，不进 streak */
const RECOGNIZE_CAP = 4

function isRecognize(ch?: Channel): boolean {
  return ch === 'pick' || ch === 'sent' || ch === 'mean'
}

export interface GradeOpts {
  /** 用了提示（首字母/音节/看答案后重做）→ 只涨 1.5 倍 */
  hinted?: boolean
  /** 速答（<1.5 秒）→ 只涨 1.5 倍，不进 streak */
  fast?: boolean
  /** 作答通道，不传按产出档处理（兼容老调用点） */
  channel?: Channel
  /** 覆写当前时间（单测用） */
  now?: number
  /**
   * 当天封顶：同一天做错后反复重做时，S 不许超过这个值（防反复点同一题刷强度）。
   *
   * 只压上限、不压下限——一个 S=10 的词今天重做一次答对，不能被压回 4。
   * 不传 = 不封顶（首次判定走正常翻倍）。
   */
  capS?: number
}

/**
 * 同一天「做错 → 重做答对」能涨到的最高强度。
 *
 * 为什么是 4：S=4 正好是 RECOGNIZE_CAP，也是「已掌握」的门槛。
 * 当天补救最多把他推到「明天不用再来」，再往上是明天以后的事——
 * 否则一个词当天连点五次确定就能从 1 刷到 32，毕业变得毫无意义。
 */
export const RETRY_CAP = 4

/** 把 S 限制在 [原值, capS] 之间；capS 缺省时不动 */
function capS_(cur: WordState, prevS: number, capS?: number) {
  if (capS == null) return
  cur.S = Math.max(prevS, Math.min(cur.S, Math.max(1, capS)))
}

/**
 * 判一次词，返回新状态（不改入参）。
 * 纯函数——store 里拿返回值覆盖，单测可直接对拍。
 */
export function gradeWord(prev: WordState | undefined, correct: boolean, opts: GradeOpts = {}): WordState {
  const now = opts.now ?? Date.now()
  const today = bjDayKey(now)

  /*
   * 当日计分封顶：同一天同一个词答对满 2 次之后，原样返回，S / due / lapses 全不动。
   * 流水（answers 表）照写，家长端能看到他做了多少遍，只是不再算进记忆强度。
   *
   * 两条豁免：
   *  · 答错不占名额 —— 答错本来就把 S 归 1，限制它没有收益，反而会把
   *    「错一次 → 改对」这条正常路径一起堵死。
   *  · 带 capS 的补救不占名额 —— 那是同一场里「答错后重做」，本来就封顶 4，
   *    刷不出东西。真正要挡的是「退出重进、整轮重来」，那走的是无 capS 的首次判定。
   */
  const dayN = prev && prev.d === today ? (prev.dn || 0) : 0
  if (prev && correct && opts.capS == null && dayN >= DAY_GRADE_CAP) return prev

  const cur = prev ? { ...prev } : newState(now)
  const prevS = prev?.S ?? 0
  cur.at = now
  cur.n += 1
  cur.d = today
  cur.dn = dayN + 1

  if (!correct) {
    cur.S = 1
    cur.lapses += 1
    cur.streak = 0
    cur.master = 0
    /*
     * 写错就断连击（v12）。但只有「写」错才算：选义答错说明意思没记住，
     * 不代表一个字都写不出——已经连对两天、第三天在四选一上点错，
     * 不该把那两天清零。这条区分是「认得」和「写得出」的分界，不能混。
     */
    if (!isRecognize(opts.channel)) {
      cur.ss = 0
      cur.watch = undefined
    }
    cur.due = bjAddDays(bjDayKey(now), 1)
    return cur
  }

  cur.ok += 1

  if (isRecognize(opts.channel)) {
    // 认得档：往 4 推，但绝不往下拉。
    // 已经练到 S=8 的词，某天被选择题答对一次，不能因此降回 4——
    // 那不是「学得少了」，只是换了个通道考。
    const bump = Math.max(cur.S, Math.min(RECOGNIZE_CAP, cur.S * 1.5))
    cur.S = Math.min(S_MAX, Math.max(1, Math.round(bump * 10) / 10))
    // streak / master 只升不降：
    //  - streak 不重置，否则一个快毕业的词做了一道选择题就被打回原点，纯属冤
    //  - streak 也不递增，认得不能算独立答对，否则靠选择题就能毕业
    //  - master 跟着 S 走，但只往上抬（S≥4 算已掌握），不会被选择题抬到毕业
    if (cur.S >= 4 && cur.master < 1) cur.master = 1
    capS_(cur, prevS, opts.capS)
    cur.due = bjAddDays(bjDayKey(now), Math.max(1, Math.round(cur.S)))
    return cur
  }

  /*
   * v10：纸笔从「产出档」降为「提示档」。
   *
   * 纸笔是孩子自己判的：能跳过拍照、答案就摆在屏幕上。给翻倍等于给最不可信
   * 的数据最高的权重。改成 ×1.5 且不进 streak —— 仍然承认「他动笔了」，
   * 但不让他靠自评把词推到毕业。想拿翻倍只有一条路：拼写关卡里真写出来。
   */
  const soft = !!opts.hinted || !!opts.fast || opts.channel === 'paper'
  const next = soft ? cur.S * 1.5 : cur.S * 2
  cur.S = Math.min(S_MAX, Math.max(1, Math.round(next * 10) / 10))
  // 当天封顶要落在 master 判定之前，否则会先判成「已掌握」再被压下来
  capS_(cur, prevS, opts.capS)

  if (!soft) cur.streak += 1
  else cur.streak = 0

  // 毕业判定：强度够了 + 连续独立答对 3 次
  if (cur.S >= S_MASTER && cur.streak >= MASTER_STREAK) cur.master = 2
  else if (cur.S >= 4 && cur.master < 1) cur.master = 1

  cur.due = bjAddDays(bjDayKey(now), Math.max(1, Math.round(cur.S)))

  /*
   * ── 错词出本（v12）──
   *
   * 这是「错了就重做直至会了为止」真正缺的那一环：原来错词只会「明天优先出现」，
   * 没有出口。brightly 错 28 次、stay in 17 次、such 16 次，三个词每天都在池子里，
   * 每天首答错、每天归 1、每天排第一屏——它们占掉了最多的练习时间，却永远过不了。
   *
   * solidWrite 三个条件缺一不可：
   *   · 真写（spell / dict），不是四选一，也不是自评的纸笔
   *   · 没用提示、不是速答（hinted / fast）
   *   · capS 为空，即当天首次判定（不是答错后的补救重做）
   */
  const solidWrite = !soft && opts.capS == null
  const wasWatching = !!prev?.watch && prev.watch <= today

  if (wasWatching) {
    if (solidWrite) {
      // 观察期回考通过：这次不是当晚背下来的，是真记住了
      cur.master = 2
      cur.watch = undefined
      cur.due = bjAddDays(bjDayKey(now), 30)
      return cur
    }
    // 观察期回考没过（看了提示、或当天补救）：从头攒，不保留之前的连击
    cur.watch = undefined
    cur.ss = 0
  }

  if (solidWrite && prev?.d !== today) {
    cur.ss = (prev?.ss || 0) + 1
    if (cur.ss >= SPELL_GOAL) {
      cur.watch = bjAddDays(today, WATCH_DAYS)
      // 到期日跟观察期走：7 天后回考，不按 S 排（S 这时可能已经 8~16）
      cur.due = cur.watch
    } else {
      /*
       * 连击没满，明天必须再考一次（2026-11-26）。
       *
       * 这是个真 bug，不是调参：上面第 250 行已经把 due 按 S 排到了
       * `今天 + round(S)`。第一次写对 S=2 → due 是后天，「连续 3 天」
       * 从物理上就凑不齐，ss 永远停在 1。
       *
       * 这就是 11 月零个新词毕业的第二个原因（第一个是当天补救计分，
       * 它让 due 直接跳到 4 天后）。两个加起来，ss 从来没有机会到 3。
       *
       * 规律：连击进行中不适用「间隔扩张」——扩张是为了长期记忆，
       * 而 ss 要做的是「短期内确认他真的能写出来」，验证窗口必须连续。
       * 满 3 次就进 7 天观察期，自然不会天天黏着。
       */
      cur.due = bjAddDays(today, 1)
    }
  }

  /*
   * 当天第二次判定，不许把词往后推（2026-11-27）。
   *
   * 11-27 的账：quickly / lay / go away / bored 四个词当天首答错，
   * 错的那一下按 S=1 排到明天，本来是对的；可紧接着「照着写一遍」（带提示判对）
   * 把 S 推到 1.5，上面按 round(1.5)=2 又把它排到了后天——**越补救越远**。
   * 当天一共 30 个词，这 4 个就这么躲过了第二天。
   *
   * 规律：补救只说明「他看过答案了」，从来不说明「记住了」。看答案后的成绩
   * 不该换来更长的间隔；当天已经被判过的词，到期日最多明天，明天必须再见一次。
   * 只拦「往后推」，不动 solidWrite——那条路的 7 天观察期是有意放长的。
   */
  if (!solidWrite && prev?.d === today && cur.due > bjAddDays(today, 1)) {
    cur.due = bjAddDays(today, 1)
  }
  /*
   * 连击进行中（ss 1–2）的词，到期日不许超过明天（2026-12-03）。
   *
   * 上面那条只管「当天补救」。还有一条漏网：同一天重开一场，今天已经写对过的词
   * 又被考了一次（DAY_GRADE_CAP 是 2，第二次照常翻倍：2 → 4），due 跟着排到 4 天后。
   * ss 还停在 1，可词 4 天后才回来——「连续 3 天」又断了。
   * 连击期只认「明天」，别的都往后排不上。
   */
  if ((cur.ss || 0) >= 1 && (cur.ss || 0) < SPELL_GOAL && !cur.watch && cur.due > bjAddDays(today, 1)) {
    cur.due = bjAddDays(today, 1)
  }
  return cur
}

/** 是否是钉子词（错太多次，必须换练法） */
export function isNail(w: WordState | undefined): boolean {
  return !!w && w.lapses >= LAPSES_NAIL
}

/** 词状态表（Progress 上懒初始化，老数据没有这个字段） */
export function stateMap(p: Progress): Record<string, WordState> {
  return p.wordState || {}
}

/** 取某词状态 */
export function stateOf(p: Progress, word: string): WordState | undefined {
  return p.wordState?.[word]
}

export interface DueItem {
  word: string
  cn: string
  state: WordState
  /** 逾期天数（0 = 正好今天到期） */
  overdue: number
  /** 风险分：越高越该今天做 */
  risk: number
}

/**
 * 今天到期的词，按风险排序。
 *
 * 排序规则（方案里定的，逐条有理由）：
 *  1. 钉子词优先（lapses ≥ 4）——这批最顽固，早清早解脱
 *  2. 逾期越久越优先——放久了等于没学过
 *  3. S 越小越优先——强度低的词漏一天损失最大
 *
 * @param cnOf 词 → 中文（由调用方注入，避免循环 import words.json）
 */
export function dueWordList(
  p: Progress,
  dayKey: string,
  cnOf: (w: string) => string
): DueItem[] {
  const out: DueItem[] = []
  for (const [word, s] of Object.entries(p.wordState || {})) {
    if (s.master === 2) continue            // 毕业词不进日常队列
    // 到期 = 到期日 ≤ 今天。写成 bjDiffDays(s.due, dayKey) < 0 会把「已到期」全跳过、
    // 只留下未来到期的那些词——方向反了，队列会整个错位（实测 182 个到期只认出 46 个）。
    if (bjDiffDays(s.due, dayKey) > 0) continue   // 还没到期
    const overdue = bjDiffDays(dayKey, s.due)
    const risk =
      (isNail(s) ? 1000 : 0) +
      Math.min(overdue, 30) * 20 +
      Math.max(0, 32 - s.S) * 3 +
      s.lapses * 5
    out.push({ word, cn: cnOf(word), state: s, overdue, risk })
  }
  return out.sort((a, b) => b.risk - a.risk || a.word.localeCompare(b.word))
}

/**
 * 今天这一批到期词（2026-12-03）：先接昨天的，再往后补。
 *
 * 病：到期池里堆着约 97 个词，每天按风险从头取十几个。昨天练过的词今天
 * 被别的词挤到后面——`USA`（11-27 首答写对）、`waste`（11-30 首答写对）
 * 之后再没出现过，写对连击停在 1。每天都见的词才学得会（`school`
 * 连错三天后连对两天），隔三天再见等于从头学。
 *
 * 三层，顺序就是优先级：
 *  ① 连击中（ss ≥ 1 且今天到期）——昨天首答写对，今天必须再考，一个都不能漏
 *  ② 昨天碰过、今天到期——昨天写错的（due 被压到明天）全在这里
 *  ③ 其余按传进来的顺序（风险 + 单元轮转），钉子词限流
 *
 * ①② 是承诺，不受 cap 限制；cap 只管 ③。所以「一批」的上限就是
 * 昨天那批的规模（排课每天最多给二十几个），不会越滚越大。
 * miss（拼写错过）在同一层里排最前。
 */
export function dueBatchOf<T extends { word: string; state: WordState }>(
  list: T[],
  day: string,
  opts: { miss?: Set<string>; cap?: number; nailCap?: number } = {},
): T[] {
  const miss = opts.miss || new Set<string>()
  const cap = opts.cap ?? 24
  const nailCap = opts.nailCap ?? 4
  const yest = bjAddDays(day, -1)
  const hot: T[] = []
  const yday: T[] = []
  const rest: T[] = []
  const seen = new Set<string>()
  for (const x of list) {
    if (!x?.word || seen.has(x.word)) continue
    seen.add(x.word)
    const s = x.state
    if ((s.ss || 0) >= 1) hot.push(x)
    else if (s.d === yest) yday.push(x)
    else rest.push(x)
  }
  const missFirst = (a: T[]) => [...a.filter(x => miss.has(x.word)), ...a.filter(x => !miss.has(x.word))]
  const out = [...missFirst(hot), ...missFirst(yday)]
  let nails = 0
  // 「其余」这一层里写错过的也排最前（单测查出来的：第一版漏了这一层，w00 排在了错词前面）
  for (const x of missFirst(rest)) {
    if (out.length >= cap) break
    if (!miss.has(x.word) && (x.state.lapses || 0) >= LAPSES_NAIL) {
      if (nails >= nailCap) continue
      nails++
    }
    out.push(x)
  }
  return out
}

/** 未来 N 天每天到期的词数（后台柱图用） */
export function dueForecast(p: Progress, dayKey: string, days = 7): { day: string; n: number }[] {
  const cnt: Record<string, number> = {}
  for (const s of Object.values(p.wordState || {})) {
    if (s.master === 2) continue
    const d = bjDiffDays(s.due, dayKey)
    if (d < 0) { cnt[dayKey] = (cnt[dayKey] || 0) + 1; continue }
    if (d < days) cnt[s.due] = (cnt[s.due] || 0) + 1
  }
  return Array.from({ length: days }, (_, i) => {
    const d = bjAddDays(dayKey, i)
    return { day: d, n: cnt[d] || 0 }
  })
}

export interface QueueHealth {
  total: number
  due: number
  /** 未掌握（S < 4） */
  weak: number
  /** 已掌握（4 ≤ S < 32） */
  solid: number
  /** 已毕业 */
  master: number
  /** 钉子词数 */
  nails: number
  /** 平均强度 */
  avgS: number
  /** 近 7 天记录里的遗忘率（答错 / 总答） */
  forgetRate: number
}

/** 队列健康度（首页、家长后台、「今天该做什么」都用这一个口径） */
export function queueHealth(p: Progress, dayKey: string): QueueHealth {
  let due = 0, weak = 0, solid = 0, master = 0, nails = 0, sumS = 0, total = 0
  for (const s of Object.values(p.wordState || {})) {
    total += 1
    sumS += s.S
    if (s.master === 2) { master += 1; continue }
    if (s.S < 4) weak += 1
    else solid += 1
    if (s.lapses >= LAPSES_NAIL) nails += 1
    if (bjDiffDays(dayKey, s.due) >= 0) due += 1
  }
  return {
    total, due, weak, solid, master, nails,
    avgS: total ? Math.round((sumS / total) * 10) / 10 : 0,
    forgetRate: forgetRate(p, dayKey),
  }
}

/**
 * 近 7 天遗忘率 = 答错 / 总答（用 history 里的逐题记录算，不用 S）。
 * 用来决定新词额度：遗忘率高就减新词，低就加。
 */
export function forgetRate(p: Progress, dayKey: string, days = 7): number {
  const from = bjDayStart(bjAddDays(dayKey, -days + 1))
  let t = 0, r = 0
  for (const h of p.history || []) {
    if (h.at < from) continue
    t += h.total
    r += h.right
  }
  if (!t) return 0
  return Math.round(((t - r) / t) * 100) / 100
}

/**
 * 从旧数据反推初始 S（迁移用，纯函数，dry-run 也能跑）。
 *
 * 映射规则：
 *  - review 队列里的词：S = [1,2,4,7,15,30][stage]
 *  - 错词本里的词：S = 1，lapses = 错次数（它们本来就要重新爬）
 *  - reviewDone 里的词：master = 2，S = 32（走完全曲线的）
 * 其余学过的词不建状态——没进过任何队列 = 系统没记录过它的记忆强度，
 * 凭空给一个数会让首日队列失真。它们会在下次遇到时自然建状态。
 */
export function migrateFromLegacy(p: Progress): Record<string, WordState> {
  const STAGES = [1, 2, 4, 7, 15, 30]
  const out: Record<string, WordState> = {}
  const day = bjDayKey()

  for (const [word, r] of Object.entries(p.review || {})) {
    const S = STAGES[Math.min(STAGES.length - 1, Math.max(0, r.stage || 0))]
    out[word] = {
      S, due: bjDayKey(r.dueAt || Date.now()),
      lapses: 0, streak: 0,
      master: S >= S_MASTER ? 2 : S >= 4 ? 1 : 0,
      at: r.addedAt || Date.now(), ok: 0, n: 0,
    }
  }
  for (const [word, w] of Object.entries(p.wrong || {})) {
    const prev = out[word]
    out[word] = {
      S: 1,
      // 到期日沿用老队列里那条（可能已经逾期），没有才排到明天。
      // 原来写成「未来的就保留、否则明天」，结果是迁移时把所有逾期词集体推到明天——
      // 首日只认出 31 个到期，第二天突然冒出 136 个，把清账期整个错开一天。
      due: prev?.due || bjAddDays(day, 1),
      lapses: Math.max(1, w.count || 1),
      streak: 0, master: 0,
      at: w.lastAt || Date.now(),
      ok: w.okCount || 0, n: (w.okCount || 0) + (w.count || 0),
    }
  }
  for (const [word, at] of Object.entries(p.reviewDone || {})) {
    out[word] = {
      S: S_MASTER, due: bjAddDays(day, S_MASTER),
      lapses: out[word]?.lapses || 0, streak: MASTER_STREAK, master: 2,
      at: at || Date.now(), ok: out[word]?.ok || 0, n: out[word]?.n || 0,
    }
  }
  return out
}

/** 迁移后的一致性断言（跑完检查，不通过就别上线） */
export function assertMigration(
  p: Progress, state: Record<string, WordState>
): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  const keys = new Set([
    ...Object.keys(p.review || {}),
    ...Object.keys(p.wrong || {}),
    ...Object.keys(p.reviewDone || {}),
  ])
  for (const k of keys) {
    if (!state[k]) problems.push(`缺状态：${k}`)
    else if (!state[k].due) problems.push(`缺到期日：${k}`)
  }
  const extra = Object.keys(state).filter(k => !keys.has(k))
  if (extra.length) problems.push(`多出 ${extra.length} 个词：${extra.slice(0, 5).join(',')}`)
  return { ok: problems.length === 0, problems }
}
