/**
 * 期中冲刺的排期（v13）。
 *
 * 抽出来单独一个文件，是为了能单测——「五天的词有没有重、有没有漏」
 * 这种事只能靠测试兜，靠眼睛看 108 个词看不出问题。
 *
 * 这里没有任何 React，也没有 localStorage，纯函数进纯函数出。
 */

import {
  MID_WORDS, PAST_VERBS, SENT_TASKS, EXAM_DAYS,
  type MidWord, type PastVerb, type SentTask, type ExamDay,
} from '../data/midterm'
import { FLAT_BLANKS, type FlatBlank } from './examJudge'

export type Step =
  | { t: 'listen' }
  /** `retry` = 前一天没写出来的词，插在当天新词前面先过一遍 */
  | { t: 'word'; w: MidWord; n: number; tot: number; retry?: boolean }
  | { t: 'verb'; v: PastVerb; n: number; tot: number }
  | { t: 'blank'; b: FlatBlank; n: number; tot: number }
  | { t: 'sent'; items: SentTask[] }
  | { t: 'essay' }

/**
 * 昨天错了、今天开头先过一遍的词，**最多几个**。
 *
 * 11-06 和 11-07 两天实测：回炉段 12 个词，他每次做到第 7 个就走，
 * 而且这两天做的还是同样那 7 个（gun → grain → finally → terrible →
 * teach → remove → meet up），从来没往后走过。
 *
 * 原因不难猜：这 12 个他一个都不会，连着来 12 次「不会 + 看答案 + 抄 3 遍 +
 * 等倒计时」，到第 7 次就不想坐了。开局连着罚抄十几遍，谁都会跑。
 *
 * 所以只留 4 个。剩下的不会漏——它们 S=1、明天到期，常规那场照样会排到。
 */
export const RETRY_DAY_MAX = 4

/**
 * 前一天错了的词，做成第二天开头的「回炉」段。
 *
 * 为什么要有：结算页写着「明天会再考一遍」，可五天的词表是写死的切片，
 * 第 2 天只排 [12,36) 那 24 个新词，昨天错的 12 个一个都不会出现。
 * 11-05 晚上 12 个词首答全错，如果第二天不重考，这 12 个等于白错。
 *
 * 传进来的是一串答案（`gun`、`tent`……），按词表反查成原词；
 * 查不到的（过去式、填空的答案）直接丢掉——那些不是默写词。
 * 只取前 `max` 个（默认 4），多了他做不完，见 `RETRY_DAY_MAX` 的注释。
 */
export function retryStepsOf(ansList: string[], max = RETRY_DAY_MAX): Step[] {
  const byWord = new Map(MID_WORDS.map(w => [w.word, w]))
  const picked: MidWord[] = []
  for (const a of ansList) {
    const w = byWord.get(a)
    if (w && !picked.includes(w)) picked.push(w)
  }
  const cut = picked.slice(0, Math.max(0, max))
  return cut.map((w, i) => ({ t: 'word' as const, w, n: i + 1, tot: cut.length, retry: true }))
}

/**
 * 某一天的题目队列。
 *
 * 顺序是有讲究的：听力 → 默写 → 过去式 → 填空 → 写句子 → 作文。
 * 默写排最前，是因为它是这五天唯一能立刻见到效果的一块，先做有正反馈；
 * 写句子和作文排最后，因为它们要动笔十几分钟，做完就收工。
 */
export function buildSteps(d: ExamDay): Step[] {
  const s: Step[] = []
  if (d.listen) s.push({ t: 'listen' })

  const wt = d.words[1] - d.words[0]
  for (let i = 0; i < wt; i += 1) {
    s.push({ t: 'word', w: MID_WORDS[d.words[0] + i], n: i + 1, tot: wt })
  }
  const vt = d.verbs[1] - d.verbs[0]
  for (let i = 0; i < vt; i += 1) {
    s.push({ t: 'verb', v: PAST_VERBS[d.verbs[0] + i], n: i + 1, tot: vt })
  }
  const bt = d.blanks[1] - d.blanks[0]
  for (let i = 0; i < bt; i += 1) {
    s.push({ t: 'blank', b: FLAT_BLANKS[d.blanks[0] + i], n: i + 1, tot: bt })
  }
  if (d.sents[1] > d.sents[0]) s.push({ t: 'sent', items: SENT_TASKS.slice(d.sents[0], d.sents[1]) })
  if (d.essay) s.push({ t: 'essay' })
  return s
}

/** 第几题 / 共几题；听力、句子、作文这种整块的不显示计数 */
export function stepCount(s: Step): { n: number; tot: number } | null {
  return s.t === 'word' || s.t === 'verb' || s.t === 'blank' ? { n: s.n, tot: s.tot } : null
}

/** 五天里实际会被考到的词（用来查重、查漏） */
export function wordsOfDay(d: ExamDay): MidWord[] {
  return MID_WORDS.slice(d.words[0], d.words[1])
}

export function verbsOfDay(d: ExamDay): PastVerb[] {
  return PAST_VERBS.slice(d.verbs[0], d.verbs[1])
}

export { EXAM_DAYS }
