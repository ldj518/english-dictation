/**
 * 每日 5/10 词包（2026-12-19）。
 *
 * 家长定的节奏：
 *   · 周一–周五：5 词/天，一次做完；
 *   · 周六/周日：10 词/天，同一批 10 词上午、下午两轮，每轮内部独立乱序；
 *   · 词从哪来：昨天没做完 / 昨天写错的先占位；周末再从旧单元的错词里抽 2 个回炉；
 *     剩下的用当前学校单元（U6）没学过的词补，再补 5 单元、1–4 单元。
 *   · 之前的单元不每天铺开，只走「错词占位 / 周末回炉」，避免 385 个到期词永远清不完。
 *
 * 本文件全是纯函数（rng 可注入），有单测；不碰 D1。
 */
import type { GradeRow } from './_gradeCore'

export const TEACH_UNIT_IDS = ['unit01', 'unit02', 'unit03', 'unit04', 'unit05', 'unit06']
export const SCHOOL_UNIT = 'unit06'
export const DAILY_N_WEEKDAY = 5
export const DAILY_N_WEEKEND = 10

export interface CoreWord {
  word: string
  cn: string
  unit: string
  sy: string
  f?: { k: string; v: string }[]
  ex?: string
  exc?: string
}

export interface CoreState {
  S?: number
  due?: string
  lapses?: number
  master?: number
}

export interface DailyRound {
  round: number
  code: string
  /** 听音写的出题顺序：下标指向 words[] */
  listen: number[]
  /** 看中文写的题号顺序：下标指向 words[] */
  zh: number[]
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function isWeekendDay(day: string): boolean {
  const d = new Date(day + 'T00:00:00Z')
  const w = d.getUTCDay()
  return w === 0 || w === 6
}

export function nextDayOf(day: string): string {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export function prevDayOf(day: string): string {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** 稳定的字符串→[0,1) 伪随机（同一输入永远一样，用来做「周末回炉」的稳定抽签） */
export function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100000) / 100000
}

export function shuffleIdx(n: number, rng: () => number = Math.random): number[] {
  const a = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const t = a[i]; a[i] = a[j]; a[j] = t
  }
  return a
}

function sameArr(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

function uniqShuffle(n: number, rng: () => number, avoid: number[][]): number[] {
  let arr: number[] = []
  for (let k = 0; k < 24; k++) {
    arr = shuffleIdx(n, rng)
    if (!avoid.some(a => sameArr(a, arr))) return arr
  }
  return arr
}

function randCode(rng: () => number = Math.random): string {
  let s = ''
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(rng() * CODE_CHARS.length)]
  return s
}

/**
 * 生成当天词包（纯函数）。
 * @param meta  全量词元数据（word → {cn,unit,sy,...}）
 * @param state 云端 word_state 摘要（word → {S,due,lapses,master}）
 * @param day   北京日 yyyy-mm-dd
 * @param weekend 是否周末
 * @param extraCarry 额外优先词（昨天没交卷/昨天没过的词）
 * @param rng   随机源（默认 Math.random，测试可注入）
 */
export function pickDailyWords(
  meta: Record<string, Omit<CoreWord, 'word'>>,
  state: Record<string, CoreState>,
  day: string,
  weekend: boolean,
  extraCarry: string[] = [],
  rng: () => number = Math.random,
): CoreWord[] {
  const n = weekend ? DAILY_N_WEEKEND : DAILY_N_WEEKDAY
  const inScope = (w: string) => {
    const m = meta[w]
    return !!m && TEACH_UNIT_IDS.includes(m.unit)
  }
  const wordOf = (w: string): CoreWord => ({ word: w, ...meta[w] })
  const picked: string[] = []
  const add = (w: string) => {
    if (picked.length >= n || picked.includes(w) || !inScope(w)) return false
    picked.push(w); return true
  }

  // ① 昨天没做完的（主包）先补回来
  for (const w of extraCarry) add(w)

  // ② 昨天/以前写错、今天到期的词（due = 今天且 lapses>0）
  const carry = Object.keys(state)
    .filter(w => inScope(w) && (state[w].lapses || 0) > 0 && state[w].master !== 2 && state[w].due === day)
    .sort((a, b) => (state[b].lapses || 0) - (state[a].lapses || 0) || a.localeCompare(b))
  for (const w of carry) add(w)

  // ③ 周末：从「旧单元（非当前 U6）错过的词」里稳定抽 2 个回炉
  if (weekend) {
    const oldWrong = Object.keys(state)
      .filter(w => {
        if (!inScope(w) || picked.includes(w)) return false
        const m = meta[w]
        return m.unit !== SCHOOL_UNIT && (state[w].lapses || 0) > 0 && state[w].master !== 2
      })
      .sort((a, b) => {
        const ha = hash01(day + '|' + a) + (state[a].lapses || 0) * 0.15
        const hb = hash01(day + '|' + b) + (state[b].lapses || 0) * 0.15
        return hb - ha || a.localeCompare(b)
      })
    let k = 0
    for (const w of oldWrong) {
      if (k >= 2) break
      if (add(w)) k++
    }
  }

  // ④ 新词：当前学校单元（U6）→ U5 → U4..U1，没出现在 word_state 里的
  const order = ['unit06', 'unit05', 'unit04', 'unit03', 'unit02', 'unit01']
  for (const u of order) {
    if (picked.length >= n) break
    const fresh = Object.keys(meta)
      .filter(w => meta[w].unit === u && !state[w] && !picked.includes(w))
    for (const w of fresh) {
      if (picked.length >= n) break
      add(w)
    }
  }

  // ⑤ 还没满：从已学但最弱的词里补（S 低、lapses 高优先）
  if (picked.length < n) {
    const weak = Object.keys(state)
      .filter(w => inScope(w) && !picked.includes(w) && state[w].master !== 2)
      .sort((a, b) => (Number(state[a].S) || 0) - (Number(state[b].S) || 0)
        || (state[b].lapses || 0) - (state[a].lapses || 0)
        || a.localeCompare(b))
    for (const w of weak) {
      if (picked.length >= n) break
      add(w)
    }
  }
  // ⑥ 极端兜底：词表里范围词全用完了，还差就保持现状（不凑范围外的词）
  return picked.map(wordOf)
}

/**
 * 每轮：一个 4 位当日码 + 听音顺序 + 看中文顺序（各自独立，且互不重复）。
 * weekday 1 轮；weekend 2 轮（同一批词、顺序都不同）。
 */
export function makeRounds(n: number, weekend: boolean, rng: () => number = Math.random): DailyRound[] {
  const rounds = weekend ? 2 : 1
  const out: DailyRound[] = []
  const usedListen: number[][] = []
  const usedZh: number[][] = []
  const usedCodes = new Set<string>()
  for (let r = 0; r < rounds; r++) {
    const listen = uniqShuffle(n, rng, usedListen)
    usedListen.push(listen)
    const zh = uniqShuffle(n, rng, [...usedZh, listen])
    usedZh.push(zh)
    let code = randCode(rng)
    while (usedCodes.has(code)) code = randCode(rng)
    usedCodes.add(code)
    out.push({ round: r, code, listen, zh })
  }
  return out
}

/** 听音/中文题号：听音 1..n，看中文 n+1..2n（纸面题号连续，AI 一次判完） */
export function buildRowItems(words: CoreWord[], round: DailyRound): { no: number; word: string; section: 'listen' | 'zh'; idx: number }[] {
  const n = words.length
  const rows: { no: number; word: string; section: 'listen' | 'zh'; idx: number }[] = []
  round.listen.forEach((wi, k) => rows.push({ no: k + 1, word: words[wi].word, section: 'listen', idx: wi }))
  round.zh.forEach((wi, k) => rows.push({ no: n + k + 1, word: words[wi].word, section: 'zh', idx: wi }))
  return rows
}


export function addDays(day: string, n: number): string {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export interface DailyWordStatus {
  word: string
  cn: string
  listenOk: boolean
  zhOk: boolean
  bothOk: boolean
  listenGot: string
  zhGot: string
  listenLegible: boolean
  zhLegible: boolean
  penalty: number
  reason: string
}

/** 把 2n 行判题结果折叠成 n 个词的「听音 / 看中文 / 两向都过」 */
export function mapDailyGrade(words: CoreWord[], round: DailyRound, rows: GradeRow[]): {
  wordStatus: DailyWordStatus[]
  bothOkN: number
  listenOkN: number
  zhOkN: number
  penalties: { word: string; times: number; reason: string }[]
  penaltyTotal: number
} {
  const n = words.length
  const byNo = new Map<number, GradeRow>()
  for (const r of rows) byNo.set(Number(r.no), r)
  const blank = (): GradeRow => ({ no: 0, word: '', got: '', ok: false, legible: false, neat: null, penalty: 0, reason: '没写' })
  const out: DailyWordStatus[] = []
  for (let i = 0; i < n; i++) {
    const lk = round.listen.indexOf(i)
    const zk = round.zh.indexOf(i)
    const lr = lk >= 0 ? (byNo.get(lk + 1) || blank()) : blank()
    const zr = zk >= 0 ? (byNo.get(n + zk + 1) || blank()) : blank()
    const listenOk = !!lr.ok
    const zhOk = !!zr.ok
    const bothOk = listenOk && zhOk
    // 同一个词两个方向都错：按一次罚写（取较大的那遍数），不叠加成 10 多遍
    const penalty = bothOk ? 0 : Math.max(lr.penalty || 0, zr.penalty || 0)
    let reason = ''
    if (!bothOk) {
      if (!listenOk && !zhOk) reason = '听音、看中文都错'
      else if (!listenOk) reason = '听音写错'
      else reason = '看中文写错'
      if ((!lr.legible && lr.got && lr.got !== '') || (!zr.legible && zr.got && zr.got !== '')) reason += '·看不清'
      if ((!lr.got && !listenOk) || (!zr.got && !zhOk)) reason += '·空白'
    }
    out.push({
      word: words[i].word, cn: words[i].cn,
      listenOk, zhOk, bothOk,
      listenGot: lr.got || '', zhGot: zr.got || '',
      listenLegible: !!lr.legible, zhLegible: !!zr.legible,
      penalty, reason,
    })
  }
  const penalties = out.filter(x => !x.bothOk).map(x => ({ word: x.word, times: x.penalty, reason: x.reason }))
  return {
    wordStatus: out,
    bothOkN: out.filter(x => x.bothOk).length,
    listenOkN: out.filter(x => x.listenOk).length,
    zhOkN: out.filter(x => x.zhOk).length,
    penalties,
    penaltyTotal: penalties.reduce((a, b) => a + b.times, 0),
  }
}
