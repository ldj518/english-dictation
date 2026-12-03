/**
 * 「中断」怎么算（2026-12-03）。纯函数，后台 live 接口用，单测直接对拍。
 *
 * 为什么要这一栏：11-28 起 38 次中途切走，76% 是答错之后走的；7 次页面重开后
 * 从头开始。这些事在库里都有痕迹（逐题流水的时刻、会话 id、题号），只是没人把它
 * 拼成一句话——家长要的是三个问题：几点走的、走之前卡在哪、回来接没接上。
 *
 * 口径（每条都有理由）：
 *
 *  · 一道题答完到下一题答完，中间比「下一题的用时」多出 60 秒以上 = 走开了一次。
 *    60 秒是 idleGapMs 的同一个数（有效时长的口径），两边不打架。
 *  · 逐题流水是攒 5 条一起发的，老数据的 at 是「发送时刻」不是「答题时刻」——
 *    同一批 5 条的 at 一模一样。所以先把同一时刻的行并成一批再算：
 *    两批之间的时间，减去后一批所有题的用时，剩下的才是走开的时间。
 *    直接拿相邻两行相减，老数据每 5 题就会凭空多出一次「走开一分钟」。
 *    2026-12-03 起客户端在入队时就写 at，新数据一行一批，公式自然退化成相邻两行相减。
 *  · 回来以后怎么样，看回来后第一条作答带的进场标记（客户端上报的 re）：
 *      1 = 接着断点做；3 = 开了一场新的；5 = 他自己点了从头再来。
 *    老数据没有标记：会话 id 变了算新开一场；题号往回退算从头再来；其余算没走远。
 */

/** 多久没答下一题算走开（毫秒）。和学习端有效时长的 idleGapMs 是同一个数 */
export const BREAK_GAP_MS = 60_000

/** 同一批发送的行，at 相差不超过这个数就算同一批（服务端收 5 条是逐条写进去的） */
const SAME_BATCH_MS = 1500

export interface BreakRow {
  at: number
  session: string
  seq: number
  kind: string
  word: string
  correct: boolean
  /** 这一道题用了多久（毫秒） */
  ms: number
  seg?: number | null
  re?: number | null
}

export type Retain = 'stay' | 'resume' | 'new' | 'restart' | 'gone'

export interface Break {
  /** 走开的时刻（最后一题答完） */
  at: number
  /** 走开了多久（分钟，向下取整，最少 1） */
  awayMin: number
  /** 走之前最后答的那道题 */
  before: { word: string; kind: string; seg: number; ok: boolean; sec: number }
  /** 回来以后怎么样；gone = 到现在还没回来 */
  ret: Retain
  /** 回来后答的第一道题（没回来就没有） */
  after?: { word: string; kind: string; seg: number; ok: boolean; sec: number }
}

export interface BreakStat {
  /** 走开几次 */
  n: number
  /** 其中走之前那道题是答错的 */
  afterWrong: number
  /** 回来接着做的（没走远，或接上了断点） */
  kept: number
  /** 回来以后从头来 / 换了一场新开的 */
  reopened: number
  /** 到现在还没回来的 */
  gone: number
  /** 走开的时间合计（分钟） */
  awayMin: number
  /** 今天一共「进了几次学习场」，按进场标记分 */
  entries: { resume: number; fresh: number; restart: number }
}

const brief = (r: BreakRow) => ({
  word: r.word, kind: r.kind, seg: Number(r.seg ?? -1), ok: !!r.correct, sec: Math.round(r.ms / 1000),
})

export function breaksOf(rows: BreakRow[], now = 0): { breaks: Break[]; stat: BreakStat } {
  const rs = rows
    .filter(r => r && Number.isFinite(r.at) && r.at > 0)
    .sort((a, b) => a.at - b.at)

  const breaks: Break[] = []
  const stat: BreakStat = {
    n: 0, afterWrong: 0, kept: 0, reopened: 0, gone: 0, awayMin: 0,
    entries: { resume: 0, fresh: 0, restart: 0 },
  }
  for (const r of rs) {
    if (r.re === 1) stat.entries.resume++
    else if (r.re === 3) stat.entries.fresh++
    else if (r.re === 5) stat.entries.restart++
  }

  let i = 0
  while (i < rs.length) {
    // 这一批（同一时刻写入的行）到哪为止
    let j = i
    while (j + 1 < rs.length && Math.abs(rs[j + 1].at - rs[i].at) <= SAME_BATCH_MS) j++
    const last = rs[j]
    if (j + 1 >= rs.length) {
      // 最后一批：到现在已经过了 60 秒 = 走了还没回来
      if (now > last.at + BREAK_GAP_MS) {
        const idle = now - last.at
        breaks.push({ at: last.at, awayMin: Math.max(1, Math.floor(idle / 60000)), before: brief(last), ret: 'gone' })
        stat.gone++
        if (!last.correct) stat.afterWrong++
      }
      break
    }
    // 下一批：它的时间线覆盖到下一批的 at 为止，所以减掉它整批的用时
    let k = j + 1
    let l = k
    let work = 0
    while (l + 1 < rs.length && Math.abs(rs[l + 1].at - rs[k].at) <= SAME_BATCH_MS) l++
    for (let m = k; m <= l; m++) work += Math.max(0, rs[m].ms || 0)
    const idle = rs[k].at - last.at - work
    if (idle > BREAK_GAP_MS) {
      const ret = retainOf(rs[k], last)
      breaks.push({
        at: last.at, awayMin: Math.max(1, Math.floor(idle / 60000)), before: brief(last), ret, after: brief(rs[k]),
      })
      if (!last.correct) stat.afterWrong++
      if (ret === 'stay' || ret === 'resume') stat.kept++
      else stat.reopened++
    }
    i = j + 1
  }
  stat.n = breaks.length
  stat.awayMin = breaks.reduce((a, b) => a + b.awayMin, 0)
  return { breaks, stat }
}

function retainOf(back: BreakRow, prev: BreakRow): Retain {
  if (back.re === 1) return 'resume'
  if (back.re === 5) return 'restart'
  if (back.re === 3) return 'new'
  // 老数据没有标记：会话变了 = 开了一场新的；题号往回退 = 从头再来
  if (back.session && prev.session && back.session !== prev.session) return 'new'
  if (back.seq <= prev.seq) return 'restart'
  return 'stay'
}

/** 给后台用的一句话：走之前那道题长什么样 */
export function breakLine(b: Break): string {
  const ok = b.before.ok ? '对' : '错'
  return `${b.before.word} ${b.before.kind}${b.before.sec ? ' ' + b.before.sec + 's' : ''} ${ok}`
}
