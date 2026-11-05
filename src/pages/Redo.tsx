/**
 * 错词补写（v12）—— 一天里的第二场。
 *
 * 为什么需要这么个页面：假期想加量，但「再跑一遍 Today」几乎没用——
 * `DAY_GRADE_CAP=2` 规定同一个词当天答对满 2 次后 S 就不再涨，
 * 第二场有一半题是原地转。真正还有收益的只有「今天没写出来的那几个词」：
 * 它们首答错、S 归了 1，重做走补救通道（capS=RETRY_CAP）能推到 4，
 * 明天就不用再来一遍。
 *
 * 用法：纸上先写，再在屏幕上敲一遍。屏幕判分只负责给结论，
 * 真正练的是纸上那一遍——所以每一题都给中文、不给英文答案。
 *
 * 这一场不写 dayLog、不进必做、不动断点：它是加练，不是「今天的学习」。
 * 唯一的落库是 answers 流水（kind='spell'），家长端能看到下午做了多少。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Shell from '../components/Shell'
import LetterKeyboard from '../components/LetterKeyboard'
import { useStore } from '../lib/store'
import { bjAddDays, bjDayKey } from '../lib/bj'
import { judge, judgeWithFirst } from '../lib/storage'
import { spellHint, cnOf } from '../lib/qbank'
import { fetchSpellMiss, mergeSpellMiss } from '../lib/spellMiss'
import { newSessionId } from '../lib/api'
import { enqueueAnswer } from '../lib/answerQueue'
import { RETRY_CAP } from '../lib/memory'

interface Item {
  word: string
  cn: string
  hint: string
  len: number
}

export default function Redo() {
  const { progress, profile, gradeOne } = useStore()
  const day = bjDayKey()

  const [items, setItems] = useState<Item[] | null>(null)
  const [i, setI] = useState(0)
  const [input, setInput] = useState('')
  const [verdict, setVerdict] = useState<'' | 'ok' | 'bad'>('')
  const [recopy, setRecopy] = useState(false)
  const [copyErr, setCopyErr] = useState('')
  const [result, setResult] = useState({ n: 0, ok: 0 })
  const [done, setDone] = useState(false)

  const t0 = useRef(Date.now())
  const sid = useRef(newSessionId())

  // 词池：今天与昨天拼写没过的词。昨天的一起带上是因为今天上午很可能没碰到它们
  useEffect(() => {
    let cancel = false
    const local = progress.spellMiss || {}
    fetchSpellMiss(profile.id, 3).then(remote => {
      if (cancel) return
      const since = bjAddDays(day, -3)
      const list = mergeSpellMiss(local, remote)
        .filter(m => m.day >= since)
        .slice(0, 10)
        // 本地也记过的排前面：那是这台设备上真答错过的，最该先写
        .sort((a, b) => {
          const la = local[a.word] ? 1 : 0
          const lb = local[b.word] ? 1 : 0
          if (la !== lb) return lb - la
          return a.day === b.day ? 0 : a.day < b.day ? 1 : -1
        })
        .map(m => {
          const h = spellHint(m.word)
          return { word: m.word, cn: cnOf(m.word), hint: h.hint, len: h.len }
        })
      setItems(list)
    })
    return () => { cancel = true }
    // 词池只在进页面时定一次，中途不跟着 progress 变：
    // 写对一个词就会把它从 spellMiss 里删掉，跟着变的话列表会在脚下缩短，
    // 游标越界、题目跳着出。
  }, [profile.id, day])   // eslint-disable-line react-hooks/exhaustive-deps

  const cur = items && items[i]

  useEffect(() => { t0.current = Date.now() }, [i])

  const submit = useCallback(() => {
    if (!cur) return
    const ok = judgeWithFirst(input, cur.word) || judge(input, cur.word)
    const ms = Date.now() - t0.current
    setVerdict(ok ? 'ok' : 'bad')
    setResult(r => ({ n: r.n + 1, ok: r.ok + (ok ? 1 : 0) }))
    setInput('')

    // 补救通道：当天已经错过，这次写对最多抬到 4（够明天不重来）
    gradeOne(cur.word, ok, {
      channel: 'spell',
      hinted: recopy,
      fast: ms < 1500,
      capS: RETRY_CAP,
    })
    enqueueAnswer({
      studentId: profile.id,
      sessionId: sid.current,
      dayKey: day,
      word: cur.word,
      cn: cur.cn,
      correct: ok,
      kind: 'spell',
      seq: i + 1,
      ms,
      attempts: recopy ? 2 : 1,
      peek: false,
      fast: ms < 1500,
    })
  }, [cur, input, recopy, gradeOne, profile.id, day, i])

  const next = useCallback(() => {
    setVerdict('')
    setRecopy(false)
    setCopyErr('')
    setInput('')
    if (!items || i + 1 >= items.length) { setDone(true); return }
    setI(x => x + 1)
  }, [items, i])

  const tryCopy = useCallback(() => {
    if (!cur) return
    if (judge(input, cur.word) || judgeWithFirst(input, cur.word)) {
      setCopyErr(''); setInput(''); next()
      return
    }
    setCopyErr('还差一点，对照上面的字母再核一遍')
    setInput('')
  }, [cur, input, next])

  const total = items?.length || 0

  if (items === null) {
    return <Shell title="错词补写" back noNav><div className="card"><div className="sub">正在取词…</div></div></Shell>
  }

  if (!total) {
    return (
      <Shell title="错词补写" back noNav>
        <div className="card">
          <div className="v4prompt">今天没有拼错的词</div>
          <div className="sub" style={{ marginTop: 8, lineHeight: 1.7 }}>
            这一场专门写「拼写没过」的词。今天一个都没有，说明该练的都过关了。
            <br />明天再来看看。
          </div>
          <Link className="btn" style={{ marginTop: 14 }} to="/today">回到今天 ›</Link>
        </div>
      </Shell>
    )
  }

  if (done) {
    return (
      <Shell title="错词补写" back noNav>
        <div className="card">
          <div className="v4prompt">写完了</div>
          <div className="v4big" style={{ marginTop: 6 }}>{result.ok} / {result.n}</div>
          <div className="sub" style={{ marginTop: 8, lineHeight: 1.7 }}>
            {result.ok === result.n
              ? '全写对了。这些词明天不会再回来。'
              : `有 ${result.n - result.ok} 个还没写对，明天还会再考一遍。`}
          </div>
          <Link className="btn" style={{ marginTop: 14 }} to="/today">回到今天 ›</Link>
        </div>
      </Shell>
    )
  }

  return (
    <Shell title="错词补写" back noNav>
      <div className="card">
        <div className="between" style={{ marginBottom: 4 }}>
          <span className="sub small">第 {i + 1} / {total} 个</span>
          <span className="sub small">先在纸上写，再在这里敲一遍</span>
        </div>
        <div className="v4prompt" style={{ textAlign: 'center' }}>{cur!.cn}</div>
        <div className="v4hint">{cur!.hint}<span className="sub small"> · {cur!.len} 个字母</span></div>

        {verdict === '' && (
          <>
            <input className="v4input" value={input} readOnly inputMode="none"
              onChange={e => setInput(e.target.value)} placeholder="在这里拼出来" />
            <LetterKeyboard
              onKey={ch => setInput(v => v + ch)}
              onBackspace={() => setInput(v => v.slice(0, -1))}
              onSubmit={() => { if (input.trim()) submit() }}
            />
          </>
        )}

        {verdict === 'ok' && (
          <>
            <div className="v4note ok" style={{ marginTop: 10 }}>
              写对了 · <b className="v4ans">{cur!.word}</b>
            </div>
            <button className="btn" style={{ marginTop: 12 }} onClick={next}>
              {i + 1 >= total ? '看结果 →' : '下一个 →'}
            </button>
          </>
        )}

        {verdict === 'bad' && !recopy && (
          <div className="v4note bad" style={{ marginTop: 10 }}>
            正确拼写是 <b className="v4ans">{cur!.word}</b>
            <div className="sub small" style={{ marginTop: 4 }}>
              在纸上重写一遍，然后照着抄一次（分数已按第一次记）
            </div>
            <button className="btn" style={{ marginTop: 10 }} onClick={() => { setRecopy(true); setInput('') }}>
              抄一遍
            </button>
            <button className="btn ghost" style={{ marginTop: 8 }} onClick={next}>
              {i + 1 >= total ? '看结果 →' : '跳过这个 →'}
            </button>
          </div>
        )}

        {verdict === 'bad' && recopy && (
          <div className="v4note bad" style={{ marginTop: 10 }}>
            照着抄一遍：<b className="v4ans">{cur!.word}</b>
            <input className="v4input" value={input} readOnly inputMode="none"
              onChange={e => setInput(e.target.value)} placeholder="照着抄一遍" />
            <LetterKeyboard
              onKey={ch => { setCopyErr(''); setInput(v => v + ch) }}
              onBackspace={() => { setCopyErr(''); setInput(v => v.slice(0, -1)) }}
              onSubmit={tryCopy}
            />
            {copyErr && <div className="v4copyerr">{copyErr}</div>}
            <button className="btn ghost" style={{ marginTop: 8 }} onClick={tryCopy}>抄完了</button>
            <button className="btn ghost" style={{ marginTop: 6 }} onClick={next}>
              {i + 1 >= total ? '看结果 →' : '跳过这个 →'}
            </button>
          </div>
        )}

        <div className="sub small" style={{ marginTop: 14, textAlign: 'center' }}>
          已写 {result.n} 个 · 对了 {result.ok} 个
        </div>
      </div>
    </Shell>
  )
}
