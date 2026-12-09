/**
 * 错答跟答案的第一个岔口（2026-12-09）。
 *
 * 为什么要这个东西：
 *   近 7 天 145 道拼写错答里，「开头对、后面崩」占 20%、「字母都在但顺序错」15%、
 *   「单字母错」10%。而 `here` 连续两天都写成 `hend`——同一个错字被记住了两遍。
 *   原因在判错后的界面：直接把整词摆出来，他眼睛盯答案，处理的是「这词长这样」，
 *   不是「我哪里跟它不一样」。盯着看再多遍也不会产生那个差异。
 *
 *   现在先只告诉他一个信息：**从第几个字母开始对不上、那里该是什么**。
 *   后面的部分不显示——够他改，又不至于把整词送出去。
 *
 * 只做字母级，不猜「漏了还是换了」：
 *   `litningl` 对 `lightning`，第 3 位是 t 对 g。到底是漏了 g 还是把 g 写成 t，
 *   从字符串上判断不了，硬判会把他引到更错的地方。所以文案只说「从这里开始岔开」。
 */
import { lettersOf } from './keyGate'

export interface LetterDiff {
  /** 第一个岔口（0 起，去空格后数） */
  pos: number
  /** 他写在那一位的字母；他提前结束了就是空串 */
  got: string
  /** 那一位该写的字母；他已经写完了答案还在写就是空串 */
  want: string
  /** 前面连续对上的部分（只用于显示，已经是答案的字母，不再遮） */
  okPrefix: string
  /** 他写的原样（去空格、小写）。界面第一行「你写成了 X」用它 */
  typed: string
  /** true = 答案已经结束，他还在往下写 */
  extra: boolean
}

/**
 * 算第一个岔口。一模一样、或者他根本没写，返回 null（调用方直接走回忆关）。
 *
 * 大小写和空格都归一：判分本来就是这么判的（`Stay In` 也算对），
 * 差异提示不能比判分更严，否则会出现「判对了却提示差在哪」。
 */
export function letterDiff(input: string, answer: string): LetterDiff | null {
  const a = lettersOf(answer).toLowerCase()
  const b = lettersOf(input).toLowerCase()
  if (!a || !b) return null
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] === b[i]) i++
  if (i === a.length && i === b.length) return null
  return {
    pos: i,
    got: b[i] ?? '',
    want: a[i] ?? '',
    okPrefix: a.slice(0, i),
    typed: b,
    extra: i >= a.length,
  }
}

/**
 * 一句人话。故意不写「你错了」——这时候他刚被判错，先给能用的信息。
 *
 * 位置从 1 数：孩子数位次是「第三个」，不是「下标 2」。
 */
export function diffText(d: LetterDiff): string {
  const n = d.pos + 1
  if (d.extra) return `答案到第 ${d.pos} 个字母就完了，后面多写了`
  if (!d.got) return `少字母了：第 ${n} 个该是 ${d.want}`
  return `第 ${n} 个字母开始岔开：你写的是 ${d.got}，这里该是 ${d.want}`
}
