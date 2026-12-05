/**
 * 「键盘没敲够，不准交卷」。
 *
 * 2026-11-09 查出来的洞：Midterm 和 Spell 两处提交都是 `if (!input.trim())`，
 * 敲 1 个字母就能按确认。11-07 那天 9 道拼写题 0 对，`fantastic` 用了 2 秒、
 * `such` 3 秒就交——不是不会，是「敲一个字母换一个答案」，成本几乎为零。
 *
 * 光加题量没用：11-07 的题量已经是 11-06 的两倍（44 → 82 条），
 * 净答题时间一模一样（23 → 22 分钟），正确率还从 43% 掉到 33%。
 * 他靠加快单题速度消化增量，不是多坐。
 *
 * 所以杠杆不在题数，在「一题最少要敲几下」。
 *
 * 规则按题型分：
 *   · 默写词：屏幕已经把首字母给了（spellTip.first），剩下的必须敲够 len-1
 *   · 过去式 / 填空：提示里没有答案的首字母，必须敲够全部字母
 *
 * 只数 a-zA-Z：`take part in` 的空格、`from ...to...` 的点不用敲。
 * 这样 `gun` 要 2 键、`programme` 要 8 键、`take part in` 要 10 键。
 */

/** 答错后「看答案」的时长：到点自动遮住，然后凭记忆打一遍 */
export const RECALL_SHOW_MS = 5000

/** 凭记忆重打，最多允许错几次 */
export const RECALL_TRIES = 3

export function lettersOf(s: string): string {
  return (s || '').replace(/[^a-zA-Z]/g, '')
}

/**
 * 这一题至少要敲几个字母才允许交卷。
 *
 * firstGiven：屏幕上是不是已经摆着答案的首字母。
 * 给了的话，孩子只要补后面几位——但「补几位」也得真补。
 */
export function needKeys(target: string, firstGiven: boolean): number {
  const n = lettersOf(target).length
  if (n <= 0) return 1
  return firstGiven ? Math.max(1, n - 1) : n
}

/** 够不够长。`input` 里夹的空格、撇号不算数 */
export function enoughKeys(input: string, target: string, firstGiven: boolean): boolean {
  return lettersOf(input).length >= needKeys(target, firstGiven)
}

/** 还差几个字母，用来写在提示行上——他得知道按钮为什么是灰的 */
export function stillNeed(input: string, target: string, firstGiven: boolean): number {
  return Math.max(0, needKeys(target, firstGiven) - lettersOf(input).length)
}

/**
 * 「这不是在拼，是在按键」（2026-11-27）。
 *
 * 长度门槛只数按键个数，所以乱敲也能交卷；交上去判错，系统立刻把答案摆出来。
 * 他要的正是那个答案——于是「首答」被他自己绕开了：先敲一串废字母换答案，
 * 再照着答案打一遍，看起来全做完了。
 *
 * 11-27 的账：13 道拼写里 8 道首答是废字母，而且几乎都在 2–4 秒交卷
 * （`big`→uuuuu 25.8s 那次是唯一真停了一下；`school`→hnnjn 12s；
 * `family`→jjjjjk 2.1s；`pretend`→pppppp 3.3s；`at first`→nnnnnnnn 2.4s）。
 * 判错之后紧接着的第二次输入才是真在写：aplee / famile / now yourk / at frist。
 * 换句话说，**真正的首答被这串废字母顶掉了**，成绩单上的「首答 15%」也不是他的水平。
 *
 * 判据只抓明显的，宁可漏判不可错杀（三条任意一条）：
 *   1. 同一个字母连打三次（aaapple）
 *   2. 单个字母占全长六成以上（uuuuu / jjjjjk / pppppp）
 *   3. 长度 ≥4 且一个元音都没有（hnnjn / jjjnn / hhhjhjjjjjjjj）
 * 真在拼的错答——aplee、famile、skool、now yourk——三条都不沾，照常判错。
 * 那是学习信号，必须留下。
 */
/**
 * 首答乱敲最多罚几遍（2026-12-06）。
 *
 * 第 3 次乱敲起不再「跳过」，而是把这道题以「补做」的身份重排一遍：
 * 同题、同位置，只是要多写一次。写不出来可以走 30 秒出口，
 * 但不能靠乱敲把题做过去。
 *
 * 上限 3 是为了留出口：一个词如果补了三遍还在乱敲，就不是「时间不够」，
 * 是这题对他太难——再堆题只会让他更想乱敲。那一次记错、跳过，明天再来。
 */
export const MASH_PEN_MAX = 3

/**
 * 这一下乱敲该怎么处理（纯函数，2026-12-06）。
 *
 *   block    挡回去，只说一句
 *   block-cn 再挡，同时把中文打开（得有线索才写得下去）
 *   again    记错（不计必做）+ 同一题以「补做」重排一遍
 *   skip     补满了还在乱敲：记错、跳过、一个字不给（认输好过卡死）
 *
 * mashN 是「这一屏已经被挡过几次」，pen 是「这一题已经补做过几遍」。
 * 补做的那几屏一进来 mashN 就是 2（见 Today 的复位），所以再乱敲一次直接 again，
 * 不会又白送两次机会——否则补做上又能刷两下，门槛等于没有。
 */
export type MashAct = 'block' | 'block-cn' | 'again' | 'skip'

export function mashAct(mashN: number, pen: number): MashAct {
  const n = Math.max(0, Math.floor(mashN || 0))
  const p = Math.max(0, Math.floor(pen || 0))
  if (n < 1) return 'block'
  if (n < 2) return 'block-cn'
  return p < MASH_PEN_MAX ? 'again' : 'skip'
}

export function isMash(input: string): boolean {
  const s = lettersOf(input).toLowerCase()
  if (s.length < 3) return false
  if (/(.)\1\1/.test(s)) return true
  const freq: Record<string, number> = {}
  for (const ch of s) freq[ch] = (freq[ch] || 0) + 1
  const top = Math.max(...Object.values(freq))
  if (top / s.length >= 0.6) return true
  if (s.length >= 4 && !/[aeiouy]/.test(s)) return true
  return false
}
