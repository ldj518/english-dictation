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
