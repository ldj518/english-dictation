/**
 * 期中冲刺的判分（v13）。
 *
 * 单独一个文件是为了能单测——这里的规则比「拼写关」松一档，
 * 但每一条松的理由都得写清楚，否则下次改的人不知道边界在哪。
 *
 * 一条全局纪律：这个文件里没有任何「把答案提前露出来」的接口。
 * 屏幕上的提示只由 spellTip() 给（首字母 + 字母数），答案只在判完之后才出现。
 */

import { judge, judgeWithFirst } from './storage'
import { BLANK_TASKS, type MidWord, type PastVerb } from '../data/midterm'

/** 只留字母，用于「过去式」这种不看空格和斜杠的比较（was / were） */
const squash = (s: string) => s.trim().toLowerCase().replace(/[^a-z]/g, '')

/**
 * 默写词判分。
 *
 * 屏幕上已经给了首字母（考卷就是「给首字母 v______」这个形式），
 * 所以这里用 judgeWithFirst：他敲整词、或只敲首字母后面那几位，都算对。
 * 这跟拼写关的口径一致，不为这一页另立规矩。
 *
 * 带省略号的词组（from ...to...）键盘打不出来，判分按 typeAs 走。
 */
export function judgeWord(input: string, w: Pick<MidWord, 'word' | 'typeAs'>): boolean {
  const ans = w.typeAs || w.word
  if (!input.trim()) return false
  return judge(input, ans) || judgeWithFirst(input, ans)
}

/**
 * 过去式判分。原型是屏幕上给的（考卷也是「I ___(meet)」），
 * 他只要写变形后的那个词。
 *
 * learn 有 learned / learnt 两种写法，两个都算对——老师那份表上两种都给。
 * be 是 was / were，拆成 past + alt 两个字段，写哪个都算对；
 * 不拆的话答案里带着斜杠，他照着敲都敲不出来。
 */
export function judgePast(input: string, v: Pick<PastVerb, 'past' | 'alt'>): boolean {
  const a = squash(input)
  if (!a) return false
  if (a === squash(v.past)) return true
  return !!v.alt && a === squash(v.alt)
}

/** 填空判分：一个空一个词，严格一点，大小写和标点不管 */
export function judgeBlank(input: string, ans: string): boolean {
  if (!input.trim()) return false
  return judge(input, ans)
}

export interface FlatBlank {
  /** 整句原文，___ 是空格占位 */
  text: string
  /** 按 ___ 切开的片段，长度 = 空格数 + 1 */
  parts: string[]
  /** 这是第几个空（从 0 起） */
  k: number
  total: number
  /** 括号里给的提示词 */
  hint: string
  ans: string
}

/**
 * 把 19 句填空摊平成「一个空一题」。
 *
 * 不按句出题是因为一句话里有三个空时，孩子要一口气敲三遍整句，
 * 一是慢，二是第一个空卡住就看不到后面。摊平之后是「一屏一个空」，
 * 句子照旧完整显示在屏幕上，他有上下文。
 */
export const FLAT_BLANKS: FlatBlank[] = (() => {
  const out: FlatBlank[] = []
  for (const t of BLANK_TASKS) {
    const parts = t.text.split('___')
    for (let k = 0; k < t.ans.length; k += 1) {
      out.push({ text: t.text, parts, k, total: t.ans.length, hint: t.hint[k] || '', ans: t.ans[k] })
    }
  }
  return out
})()

/**
 * 把句子渲染成「第 k 个空是空的、其余空已经填好」的样子。
 * 已经判过的空传 filled，没填的按 ______ 显示。
 */
export function renderBlank(b: FlatBlank, filled: Record<number, string>): string {
  let s = ''
  for (let i = 0; i < b.parts.length; i += 1) {
    s += b.parts[i]
    if (i < b.parts.length - 1) {
      const v = filled[i]
      // 当前这个空用下划线标出来，其余空如果填过就直接显示
      s += v ? ` ${v} ` : (i === b.k ? ' ______ ' : ' ______ ')
    }
  }
  return s.replace(/\s+/g, ' ').trim()
}
