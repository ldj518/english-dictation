/**
 * 每日 5/10 词包（2026-12-19 建，2026-12-20 改成一遍制 + 自判）。
 *
 * 家长定的节奏：
 *   · 周一–周五：5 词/天，一次做完；练习页下半加「今日不考·认读区」8 词（旧单元/错词库）把整页铺满；
 *   · 周六/周日：10 词/天，一天一遍；
 *   · 「重新开始」= 换顺序再练一遍：attempt 0 是正式遍（只认这一遍），1/2 是加练（不计分）；
 *     每次重开重新洗牌：学习词序 / A 卷听音序 / B 卷看中文序 / A、B 码。
 *   · 词从哪来：昨天没做完 / 昨天写错的先占位；周末再从旧单元的错词里抽 2 个回炉；
 *     剩下的用当前学校单元（U6）没学过的词补，再补 5 单元、1–4 单元。
 *   · 之前的单元不每天铺开，只走「错词占位 / 周末回炉」，避免 385 个到期词永远清不完。
 *   · 周末练习纸底部另有不计分的「加练区」：6 个旧错词回炉 + 3 个已学短语，
 *     由 pickWeekendPractice 选出，只打印/自测，不写 word_state，不进 A/B 卷。
 *
 * 本文件全是纯函数（rng 可注入），有单测；不碰 D1。
 */
import type { GradeRow } from './_gradeCore'

export const TEACH_UNIT_IDS = ['unit01', 'unit02', 'unit03', 'unit04', 'unit05', 'unit06']
export const SCHOOL_UNIT = 'unit06'
export const DAILY_N_WEEKDAY = 5
export const DAILY_N_WEEKEND = 10
/** 一天最多加练 2 遍（attempt 1、2）；attempt 0 是正式遍 */
export const DAILY_MAX_ATTEMPTS = 2
/** 周末练习纸：今日 10 词之外的「回炉词」上限（旧错词优先，不足用已学弱词补） */
export const WEEKEND_REWORK_N = 6
/** 周末练习纸：固定搭配「短语加练」上限（只从已学过的常用短语里抽，不额外教新短语） */
export const WEEKEND_PHRASE_N = 3

/** 自判「写错 / 看不清 / 空白」统一罚 5 遍（2026-12-20 去掉大模型后只看 ✓/✗） */
export const SELF_PENALTY_WRONG = 5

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

/** 稳定的字符串→[0,1) 伪随机（同一输入永远一样，用来做「周末回炉 / 认读区」的稳定抽签） */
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

/** 洗出一个排列，尽量不与 avoid 相同（n 太小时可能仍相同，有循环上限） */
function shuffleNot(n: number, rng: () => number, avoid?: number[]): number[] {
  let arr = shuffleIdx(n, rng)
  for (let k = 0; k < 24 && avoid && sameArr(arr, avoid); k++) arr = shuffleIdx(n, rng)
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
 * @param extraCarry 额外优先词（昨天没交卷 / 昨天没过的词，含加练错的）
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

/* ── 每一遍（attempt）的题序与码 ── */

export interface AttemptSpec {
  /** A 卷（听音写）右上角 4 位码 */
  code: string
  /** B 卷（看中文写）右上角 4 位码（与 A 码不同） */
  zhCode: string
  /** 学习 / 练习纸的词序（下标指向词包 words[]） */
  study: number[]
  /** A 卷听音题号顺序：第 k 题 = words[listen[k]] */
  listen: number[]
  /** B 卷看中文题号顺序：第 n+k 题 = words[zh[k]] */
  zh: number[]
}

/**
 * 生成一遍的题序 + A/B 码。
 * prev = 上一遍的 spec：尽量让 study / listen / zh 不与上一遍相同，码也不重复
 * （「换顺序再练一遍」不能拿上一遍的顺序和码）。
 */
export function makeAttemptOrder(n: number, prev?: AttemptSpec | null, rng: () => number = Math.random): AttemptSpec {
  const study = shuffleNot(n, rng, prev?.study)
  const listen = shuffleNot(n, rng, prev?.listen)
  let zh = shuffleNot(n, rng, prev?.zh)
  for (let k = 0; k < 12 && sameArr(zh, listen); k++) zh = shuffleNot(n, rng, prev?.zh)
  const used = new Set<string>()
  if (prev) { used.add(prev.code); used.add(prev.zhCode) }
  let code = randCode(rng)
  while (used.has(code)) code = randCode(rng)
  used.add(code)
  let zhCode = randCode(rng)
  while (used.has(zhCode) || zhCode === code) zhCode = randCode(rng)
  return { code, zhCode, study, listen, zh }
}

/* ── 自判 / 家长改判：把 A 卷、B 卷的 ✓/✗ 折算成词级结果 ── */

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

export interface SelfGradeResult {
  wordStatus: DailyWordStatus[]
  bothOkN: number
  listenOkN: number
  zhOkN: number
  penalties: { word: string; times: number; reason: string }[]
  penaltyTotal: number
}

function truthyMark(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true'
}

/**
 * marksA[k] = A 卷（听音写）第 k+1 题写对没（对应 words[listen[k]]）；
 * marksB[k] = B 卷（看中文写）第 n+k+1 题写对没（对应 words[zh[k]]）。
 * 缺的格子按错算（✗）；同一词两向都错只按一次罚写（5 遍）。
 */
export function gradeSelfMarks(
  words: CoreWord[],
  listen: number[],
  zh: number[],
  marksA: unknown[],
  marksB: unknown[],
): SelfGradeResult {
  const n = words.length
  const lOk = new Array<boolean>(n).fill(false)
  const zOk = new Array<boolean>(n).fill(false)
  for (let k = 0; k < n; k++) {
    const li = Number(listen[k])
    if (li >= 0 && li < n && truthyMark(marksA?.[k])) lOk[li] = true
    const zi = Number(zh[k])
    if (zi >= 0 && zi < n && truthyMark(marksB?.[k])) zOk[zi] = true
  }
  const out: DailyWordStatus[] = []
  for (let i = 0; i < n; i++) {
    const listenOk = lOk[i]
    const zhOk = zOk[i]
    const bothOk = listenOk && zhOk
    let reason = ''
    if (!bothOk) {
      if (!listenOk && !zhOk) reason = '听音、看中文都错'
      else if (!listenOk) reason = '听音写错'
      else reason = '看中文写错'
    }
    out.push({
      word: words[i].word, cn: words[i].cn,
      listenOk, zhOk, bothOk,
      listenGot: '', zhGot: '',
      listenLegible: true, zhLegible: true,
      penalty: bothOk ? 0 : SELF_PENALTY_WRONG,
      reason,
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

/** 旧数据（逐题行，题号 1..n 听音写、n+1..2n 看中文）折成词级结果（老数据对照用） */
export function mapDailyGrade(words: CoreWord[], listen: number[], zh: number[], rows: GradeRow[]): SelfGradeResult {
  const byNo = new Map<number, GradeRow>()
  for (const r of rows) byNo.set(Number(r.no), r)
  const n = words.length
  const mA: boolean[] = []
  const mB: boolean[] = []
  for (let k = 0; k < n; k++) mA.push(!!byNo.get(k + 1)?.ok)
  for (let k = 0; k < n; k++) mB.push(!!byNo.get(n + k + 1)?.ok)
  return gradeSelfMarks(words, listen, zh, mA, mB)
}

/* ── 练习页「今日不考 · 认读区」（工作日 5 词时把页面铺满） ── */

export interface ReviewWord { word: string; cn: string; sy?: string }

/** 周末练习纸底部的加练区（不计入 10 词正式听写；存 daily_packs.review_json） */
export interface WeekendPractice {
  version: 1
  rework: ReviewWord[]
  phrases: ReviewWord[]
}

/**
 * 短语加练候选池：只挑词库里已学过、能整块背写的常用固定搭配。
 * 顺序大致由短到长、由常用到稍难；真正抽词时还要同时满足「state 里学过、
 * 不是今天的词、没被回炉区选走」。不在这里的短语不会因为排版被硬塞进来。
 */
const PHRASE_PRACTICE_POOL = [
  'look forward to', 'take part in', 'right now', 'stay in', 'feel like',
  'get together', 'be careful with', 'take notes', 'make progress', 'clean up',
  'hang up', 'pack up', 'go shopping', 'write down', 'think of',
  'agree with', 'try on', 'meet up', 'run after', 'come out',
  'go away', 'hold on', 'work on', 'call back', 'in a hurry',
  'at the start', 'because of', 'at first', 'at the end', 'in the end',
]

/** 可作短语加练的条目：多词、全小写、不含 sb/sth/one's/省略号这类占位写法或专名 */
function usablePracticePhrase(w: string): boolean {
  return /\s/.test(w) && /^[a-z]/.test(w) && !/[A-Z]/.test(w)
    && !(/\b(?:sb|sth)\b|\.\.\.|one's/.test(w))
}

function reviewWordOf(meta: Record<string, Omit<CoreWord, 'word'>>, w: string): ReviewWord {
  const m = meta[w]
  const out: ReviewWord = { word: w, cn: m.cn }
  if (m.sy) out.sy = m.sy
  return out
}

/**
 * 周末加练区选词（纯函数，不写库、不计分）：
 *   回炉词：先选学过的旧错词（lapses>0、未掌握），错得越多/越弱/越到期越靠前；
 *           错词不足 6 个时，用已学但还没掌握的弱词补足；
 *           今天这 10 个词永远排除，避免「回炉」变相变成多抄今天的词。
 *   短语：  已学过的常用固定搭配里按需+当天稳定轮换抽，排除今天和回炉区；
 *           已学短语不足时，才用今天词包里本来就有的短语（当天再强化一次）；
 *           没有合适候选就少给或不给，宁可没有也不凑范围外内容。
 *   同一天、同一份 state 选出的结果固定；跨天会换一批。
 */
export function pickWeekendPractice(
  meta: Record<string, Omit<CoreWord, 'word'>>,
  state: Record<string, CoreState>,
  todayWords: string[],
  day: string,
  reworkN = WEEKEND_REWORK_N,
  phraseN = WEEKEND_PHRASE_N,
): WeekendPractice {
  const today = new Set(todayWords)
  const inScope = (w: string) => {
    const m = meta[w]
    return !!m && TEACH_UNIT_IDS.includes(m.unit)
  }
  const learned = Object.keys(state).filter(w => inScope(w) && !today.has(w))
  const wantRework = Math.max(0, reworkN)
  const wantPhrases = Math.max(0, phraseN)

  // ① 旧错词：lapses 次数是主序，低 S / 已到期 / 当天稳定哈希只作细化
  const errorScore = (w: string): number => {
    const st = state[w] || {}
    const s = Number(st.S) || 0
    const lapses = Math.min(40, Number(st.lapses) || 0)
    const overdue = st.due && st.due <= day ? 1 : 0
    return lapses * 10 + Math.max(0, 32 - s) * 0.4 + overdue * 8
      + hash01(day + '|rework|' + w) * 10
  }
  const errors = learned
    .filter(w => (Number(state[w].lapses) || 0) > 0 && state[w].master !== 2)
    .sort((a, b) => errorScore(b) - errorScore(a) || a.localeCompare(b))

  const reworkWords: string[] = []
  for (const w of errors) {
    if (reworkWords.length >= wantRework) break
    reworkWords.push(w)
  }

  // ② 旧错词不够：补「学过但弱」的词（S 低、过期更久优先；已掌握的毕业词不拉回来）
  if (reworkWords.length < wantRework) {
    const picked = new Set(reworkWords)
    const weakScore = (w: string): number => {
      const st = state[w] || {}
      const s = Number(st.S) || 0
      return Math.max(0, 32 - s) + (st.due && st.due <= day ? 8 : 0)
        + hash01(day + '|rework-fill|' + w) * 10
    }
    const fill = learned
      .filter(w => !picked.has(w) && state[w].master !== 2)
      .sort((a, b) => weakScore(b) - weakScore(a) || a.localeCompare(b))
    for (const w of fill) {
      if (reworkWords.length >= wantRework) break
      reworkWords.push(w)
      picked.add(w)
    }
  }

  const rework = reworkWords.map(w => reviewWordOf(meta, w))

  // ③ 短语：回炉区和今天的词都不重复
  const blocked = new Set<string>([...todayWords, ...reworkWords])
  const phraseScore = (w: string): number => {
    const st = state[w] || {}
    const s = Number(st.S) || 0
    const lapses = Number(st.lapses) || 0
    return (lapses > 0 ? 50 + Math.min(lapses, 20) * 3 : 0)
      + Math.max(0, 32 - s) * 0.3
      + (st.master === 2 ? -100 : 0)
      + hash01(day + '|phrase|' + w) * 40
  }
  const chosenPhrases: string[] = []
  const learnedPool = PHRASE_PRACTICE_POOL
    .filter(w => !!state[w] && inScope(w) && !blocked.has(w))
    .sort((a, b) => phraseScore(b) - phraseScore(a) || a.localeCompare(b))
  for (const w of learnedPool) {
    if (chosenPhrases.length >= wantPhrases) break
    chosenPhrases.push(w)
  }

  // 候选池之外的已学短语（仍要过可用性过滤），兜底补足
  if (chosenPhrases.length < wantPhrases) {
    const chosen = new Set(chosenPhrases)
    const more = Object.keys(state)
      .filter(w => !!state[w] && inScope(w) && !blocked.has(w) && !chosen.has(w) && usablePracticePhrase(w))
      .sort((a, b) => phraseScore(b) - phraseScore(a) || a.localeCompare(b))
    for (const w of more) {
      if (chosenPhrases.length >= wantPhrases) break
      chosenPhrases.push(w)
      chosen.add(w)
    }
  }

  // 已学短语还不足：今天词包里自带的短语当天再强化一次（只补空位）
  if (chosenPhrases.length < wantPhrases) {
    const chosen = new Set(chosenPhrases)
    for (const w of todayWords) {
      if (chosenPhrases.length >= wantPhrases) break
      if (chosen.has(w) || !meta[w] || !usablePracticePhrase(w)) continue
      chosenPhrases.push(w)
      chosen.add(w)
    }
  }

  return {
    version: 1,
    rework,
    phrases: chosenPhrases.map(w => reviewWordOf(meta, w)),
  }
}

/**
 * 选 8 个「今天不考、只认读抄一遍」的词：
 *   错词库（lapses>0）优先，其次快到期的 / 弱的（S 低）；同一天稳定，不同天会换。
 * 只从 TEACH_UNITS 里、已有 word_state 的词选（没学过的词不进来），排除今天要考的。
 */
export function pickReviewWords(
  meta: Record<string, Omit<CoreWord, 'word'>>,
  state: Record<string, CoreState>,
  todayWords: string[],
  day: string,
  n = 8,
): ReviewWord[] {
  const today = new Set(todayWords)
  const inScope = (w: string) => {
    const m = meta[w]
    return !!m && TEACH_UNIT_IDS.includes(m.unit)
  }
  const cands = Object.keys(state).filter(w => !today.has(w) && inScope(w))
  const score = (w: string): number => {
    const st = state[w] || {}
    const wrongPrior = (Number(st.lapses) || 0) > 0 ? 100 + Math.min(40, Number(st.lapses) || 0) : 0
    const overdue = st.due && st.due <= day ? 30 : 0
    const weak = Math.max(0, 32 - (Number(st.S) || 0)) * 0.5
    return wrongPrior + overdue + weak
  }
  const sorted = cands.slice().sort((a, b) => {
    const sa = score(a) + hash01(day + '|rev|' + a) * 50
    const sb = score(b) + hash01(day + '|rev|' + b) * 50
    return sb - sa || a.localeCompare(b)
  })
  return sorted.slice(0, n).map(w => {
    const m = meta[w]
    const out: ReviewWord = { word: w, cn: m.cn }
    if (m.sy) out.sy = m.sy
    return out
  })
}
