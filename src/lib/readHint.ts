/**
 * 判分页的「读法提示」（v9）。
 *
 * 用途：孩子对照自己写的字判对错时，告诉他这个词错在哪——是哪个字母组合读错了。
 * 比如 weather 写成 wether，是 `ea` 读 /e/ 不是 /iː/；brightly 漏了 g，是 `igh` 读 /aɪ/。
 *
 * 为什么不用国际音标：词库里没有逐词音标，凭规则硬生成一定会错（wrong IPA 贴在
 * 判分页上比不放更害人）。这里用「音节拆分 + 拼读规则」——对写不出字的孩子来说，
 * 「ea 在这里读 /e/」比一串他看不懂的音标直接有用得多。
 *
 * 规则表来自 android-app/assets/phonics.json（15 条，与 App 端同一套）。
 */

import { syllableText } from './syllables'

interface Rule {
  chunk: string
  sound: string
  hint: string
}

/** 按长度降序匹配，避免 `ow` 抢在 `igh` 前面之类的问题 */
const RULES: Rule[] = [
  { chunk: 'igh', sound: '/aɪ/', hint: 'gh 不发音，i 读「爱」' },
  { chunk: 'sh', sound: '/ʃ/', hint: 's 和 h 一起只发一个音，像叫人安静' },
  { chunk: 'ch', sound: '/tʃ/', hint: '发「吃」的音' },
  { chunk: 'th', sound: '/θ/ 或 /ð/', hint: '舌尖轻放在上下牙之间，中文没有这个音' },
  { chunk: 'ck', sound: '/k/', hint: '两个字母发一个 k' },
  { chunk: 'oo', sound: '/uː/ 或 /ʊ/', hint: '两个 o 发一个长音' },
  { chunk: 'ee', sound: '/iː/', hint: '两个 e 发一个长「衣」音' },
  { chunk: 'ea', sound: '/iː/ 或 /e/', hint: '多数读长「衣」，但 head、bread、weather 读短 e' },
  { chunk: 'ar', sound: '/ɑː/', hint: '「啊」的长音' },
  { chunk: 'or', sound: '/ɔː/', hint: '「哦」的长音' },
  { chunk: 'er', sound: '/ə/', hint: '轻轻带过，不卷舌' },
  { chunk: 'ai', sound: '/eɪ/', hint: '和 ay 同音，都读「诶」' },
  { chunk: 'ay', sound: '/eɪ/', hint: '和 ai 同音，都读「诶」' },
  { chunk: 'ou', sound: '/aʊ/ 或 /ʌ/', hint: 'out 里读「熬」，young 里读「啊」' },
  { chunk: 'ow', sound: '/əʊ/ 或 /aʊ/', hint: 'snow 读「欧」，now 读「熬」' },
]

export interface ReadHint {
  /** 音节拆分，如 wea·ther；拆不出来就整词 */
  syll: string
  /** 命中的拼读规则（去重，最多 3 条） */
  hits: { chunk: string; sound: string; hint: string }[]
}

/**
 * 按顺序扫，长规则优先、命中即跳过该段，避免 `sh` 的字母被 `s`/`h` 重复利用。
 * 一个词最多给 3 条——多了变成语法课，孩子不会看。
 */
export function readHintOf(word: string): ReadHint {
  const w = (word || '').toLowerCase().replace(/[^a-z]/g, '')
  const hits: ReadHint['hits'] = []
  if (w) {
    const sorted = [...RULES].sort((a, b) => b.chunk.length - a.chunk.length)
    const used = new Array(w.length).fill(false)
    for (const r of sorted) {
      let from = 0
      for (;;) {
        const i = w.indexOf(r.chunk, from)
        if (i < 0) break
        let clean = true
        for (let k = i; k < i + r.chunk.length; k += 1) if (used[k]) clean = false
        if (clean) {
          for (let k = i; k < i + r.chunk.length; k += 1) used[k] = true
          if (!hits.some(h => h.chunk === r.chunk)) {
            hits.push({ chunk: r.chunk, sound: r.sound, hint: r.hint })
          }
        }
        from = i + 1
      }
      if (hits.length >= 3) break
    }
  }
  return { syll: syllableText(word || ''), hits: hits.slice(0, 3) }
}
