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
 * 判据只抓明显的，宁可漏判不可错杀（前三条任意一条）：
 *   1. 同一个字母连打三次（aaapple）
 *   2. 单个字母占全长六成以上（uuuuu / jjjjjk / pppppp）
 *   3. 长度 ≥4 且一个元音都没有（hnnjn / jjjnn / hhhjhjjjjjjjj）
 * 真在拼的错答——aplee、famile、skool、now yourk——三条都不沾，照常判错。
 * 那是学习信号，必须留下。
 *
 * 2026-12-06 补两条（家长定的 ①）：上面三条只抓「纹理」，抓不到 `jjsyvmj`
 * 这种有元音、不重复、也不连排的东西。现在加：
 *   4. 键盘连排：qwer / asdf / zxcv 这种顺着键排按了 4 个以上（见 keyRun）
 *   5. 跟答案几乎不沾：字母重合度 < 0.5（见 overlapRatio，要有 word 才判）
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

/** 被挡回之后至少隔几秒才准再交（2026-12-06，③） */
export const MASH_GAP_SEC = 3

/** 乱敲跳过之后，下一题开局先坐几秒（2026-12-06，②） */
export const MASH_COOL_SEC = 15

/**
 * 键盘连排（2026-12-06，①）。
 *
 * 12-05 那 16 道「乱敲」里有 `qwertyuioasf`、`qwerrtyu` 这种：
 * 手顺着键盘从 q 一路划到 f，既没有重复字母、也有元音，原来三条判据一条都不沾。
 * 这里按键盘三排找「连着按了 4 个以上」的段（`qwer` / `asdf` / `zxcv`）。
 *
 * 为什么是 4 不是 3：`power` / `answer` / `were` 里都有 `wer`，
 * 三个字母的窗会把真在拼的词判死——错杀比漏判贵得多。
 */
const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']
export function keyRun(s: string): boolean {
  const t = (s || '').toLowerCase()
  if (t.length < 4) return false
  for (const row of KEY_ROWS) {
    for (let i = 0; i + 3 < row.length; i++) {
      const a = row.slice(i, i + 4)
      const b = a.split('').reverse().join('')
      if (t.includes(a) || t.includes(b)) return true
    }
  }
  return false
}

/**
 * 跟答案的字母重合度（2026-12-06，①）。
 *
 * 多重集交集 ÷ 两边较长的长度。12-05 的实账把两类分得很开：
 *   真在拼的错答：her/here .75、fok/fog .67、dackling/duckling .88、
 *                 thoughtly/through .67、at the stoo/at the start .70
 *   乱敲：jjsyvmj 0、msvei .20、qwertyuioasf .42、hbhniwnm .13、jwoa 0
 * 阈值取 0.5：真拼最低 .67，乱敲最高 .42，中间留了 0.08 的空档。
 *
 * 只在拿到答案时判（后台老流水按 input 重判时能拿到 word 列；纯函数不依赖词表）。
 * 代价是「写的完全是另一个真词」也会被挡一下——但这个场景要先错听一整个词，
 * 而且被挡只发生在首答，最多挡两次就走补做，不是死路。
 */
export function overlapRatio(input: string, word: string): number {
  const a = lettersOf(input).toLowerCase()
  const b = lettersOf(word).toLowerCase()
  if (!a || !b) return 1
  const cnt: Record<string, number> = {}
  for (const ch of b) cnt[ch] = (cnt[ch] || 0) + 1
  let hit = 0
  for (const ch of a) {
    const n = cnt[ch] || 0
    if (n > 0) { hit++; cnt[ch] = n - 1 }
  }
  return hit / Math.max(a.length, b.length)
}

/**
 * 想了这么久还写成这样，就不是乱敲了（2026-12-07，① 的收紧）。
 *
 * 12-06 按「跟答案重合度 <0.5」上线，第二天就发现它误杀了一大片：
 *   painting 66 秒写 progress×4、stay in 102 秒写 seel ive、
 *   such 74 秒写 strea、die 18.5 秒写 dar
 * —— 全是「听了、想了、但词形从他近期写过的词里捞错了」，是真在拼。
 * 12-06 + 12-07 两天 17 条 mash 记录里 11 条属于这一类。
 *
 * 真空敲那几条全在 3.2–6 秒（fhb 5.2s、hhhhhghh 3.3s、gggggggh 3.9s、
 * nnnnuuuu 6.0s、hhcguuj 3.2s）；硬拼的全在 18 秒以上。
 * 8 秒卡在中间——比任何一次真空敲都长，比任何一次硬拼都短。
 *
 * 纹理类判据（同字母连三 / 单字母六成 / 无元音 / 键盘连排）不受这条限制：
 * 停 20 秒再打 ggggggg 也还是乱敲。
 */
export const MASH_SLOW_MS = 8000

/**
 * 这一串是不是「没在拼」。
 *
 * word 给了就多一条「跟答案几乎不沾」的判据（①），不给就还是原来那三条。
 * ms 给了且这一题耗时超过 MASH_SLOW_MS，重合度这条不生效——
 * 长考之后写的错词是「不会」，不是「不写」（见 MASH_SLOW_MS）。
 *
 * 后台重判老流水：answers 表有 ms 列，一并传进来才判得准。
 */
export function isMash(input: string, word?: string, ms?: number): boolean {
  const s = lettersOf(input).toLowerCase()
  if (s.length < 3) return false
  if (/(.)\1\1/.test(s)) return true
  const freq: Record<string, number> = {}
  for (const ch of s) freq[ch] = (freq[ch] || 0) + 1
  const top = Math.max(...Object.values(freq))
  if (top / s.length >= 0.6) return true
  if (s.length >= 4 && !/[aeiouy]/.test(s)) return true
  if (keyRun(s)) return true
  if (ms != null && ms > MASH_SLOW_MS) return false
  const w = lettersOf(word || '').toLowerCase()
  if (w.length >= 3 && overlapRatio(s, w) < 0.5) return true
  return false
}
