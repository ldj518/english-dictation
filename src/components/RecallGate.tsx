import { useEffect, useState } from 'react'
import LetterKeyboard from './LetterKeyboard'
import { RECALL_SHOW_MS, RECALL_TRIES } from '../lib/keyGate'

/**
 * 答错之后的出口：先看 5 秒答案，然后遮住，凭记忆打一遍。
 *
 * 取代「把正确答案摆在眼前、照着抄一遍」。
 *
 * 为什么要换：11-09～11-11 三天的数据一致指向同一件事——
 * 抄写在屏幕上是假动作。眼睛盯着答案描，描完只记得词长什么样；
 * 11-11 的 `brightly` 一晚上考了三遍（4.4s 错 / 10.7s 错 / 35.7s 错），
 * 每次中间都「抄」过一遍，第三遍还是错。抄过了不等于记住了。
 *
 * 现在改成闭卷：看 5 秒 → 遮住 → 自己打。打得出来才算过。
 * 这个不需要纸、不需要家长在旁边，而且骗不了——打不出来就是没记住。
 *
 * 看答案的时长是固定的 5 秒，不是按词长算的：
 * 词长决定的是「要打几个键」，不是「要看多久」。
 *
 * 为什么不是死路：错满 3 次给一个跳过的按钮。
 * 这不是放水——跳过的词照样记进错题清单，明天回炉。
 */
export function RecallGate({ answer, len, check, onDone, skipText }: {
  answer: string
  /** 目标答案的字母数，屏幕上显示「X 个字母」用 */
  len: number
  /** 判分回调——和答题时用的是同一套 judge，允许只打后半截、双答案都对 */
  check: (s: string) => boolean
  onDone: () => void
  /** 放弃按钮的文案。默认是冲刺页的语气，日常场用它改成「跳过这个词」 */
  skipText?: string
}) {
  const SHOW_S = Math.round(RECALL_SHOW_MS / 1000)
  const [stage, setStage] = useState<'show' | 'type'>('show')
  const [left, setLeft] = useState(SHOW_S)
  const [val, setVal] = useState('')
  const [tries, setTries] = useState(0)

  useEffect(() => {
    if (stage !== 'show') return
    if (left <= 0) { setStage('type'); return }
    const id = setTimeout(() => setLeft(v => v - 1), 1000)
    return () => clearTimeout(id)
  }, [stage, left])

  const trySubmit = () => {
    if (check(val)) { onDone(); return }
    const n = tries + 1
    setTries(n)
    setVal('')
    if (n >= RECALL_TRIES) return
    setLeft(SHOW_S)
    setStage('show')
  }

  if (stage === 'show') {
    return (
      <>
        <div className="v4note bad" style={{ marginTop: 10 }}>
          正确答案 <b className="v4ans">{answer}</b>
        </div>
        <div className="sub small" style={{ marginTop: 8, lineHeight: 1.7 }}>
          看 {left} 秒。到点会遮住，然后凭记忆打一遍——今天打对也不记账，明天开场第一件事再考它。
        </div>
      </>
    )
  }

  return (
    <>
      <div className="v4note bad" style={{ marginTop: 10 }}>
        {tries > 0 ? '又不对 · ' : ''}遮住了，凭记忆打一遍
        {/* 这里不用 .v4ans：那是「答案」的红底高亮，这里是字母数，不是答案 */}
        <b style={{ marginLeft: 6 }}>{len} 个字母</b>
      </div>
      <input className="v4input" value={val} readOnly inputMode="none"
        onChange={e => setVal(e.target.value)} placeholder="凭记忆写出来" />
      <LetterKeyboard
        onKey={ch => setVal(v => v + ch)}
        onBackspace={() => setVal(v => v.slice(0, -1))}
        onSubmit={() => { if (val.trim()) trySubmit() }}
      />
      {tries >= RECALL_TRIES ? (
        <button className="btn" style={{ marginTop: 12 }} onClick={onDone}>
          {skipText || `先跳过，明天再考它 ›`}
        </button>
      ) : (
        <div className="sub small" style={{ marginTop: 10, lineHeight: 1.7, textAlign: 'center' }}>
          写错会再给你看 {SHOW_S} 秒，一共 {RECALL_TRIES} 次机会
        </div>
      )}
    </>
  )
}
