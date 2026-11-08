/**
 * 期中冲刺（v13）—— 11-05 到 11-09 五天。
 *
 * 为什么要有这个页面，而不是把五天的东西塞进 Today：
 * Today 是「按到期池排课」，这套是「按考卷排」。期中考范围是 U1–U4，
 * 但孩子的强度分布是 U1 21.3 / U2 7.1 / U3 1.58 / U4 2.19 —— 到期池
 * 一天只清 16 个，五天天天满负荷也清不完 U3+U4 这 108 个词。
 * 考试不等到期，所以这五天得有一条独立的线。
 *
 * 路由用 /midterm 不是 /exam：/exam/:id 是早就有的「期末模考」（整卷连续作答），
 * 两件事不一样，别混。
 *
 * 三条设计上的硬规矩（都是被他的实际行为逼出来的）：
 *
 * 1. **屏幕上绝不出现英文答案**。老师那份默写卷他是直接抄的，
 *    抄了一个月，拼写正确率还是 23%。所以这一页只给中文、词性、
 *    首字母、字母数——没有可抄的东西。
 *
 * 2. **答错才给答案，给了就得抄三遍**。抄的成本必须高于回忆的成本，
 *    否则他一定选抄。这是唯一能让「乱点」变成亏本买卖的办法。
 *
 * 3. **一屏一件事，只有一个出口**。他「一顿点」的根源是界面上有一堆
 *    看起来能点的东西；这一页进来只有一句话和「开始」，
 *    答题时只有键盘和提交，判完只有「下一个」。
 *
 * 一天最多一张照片：错的词抄完、句子写完，最后一起拍。
 * 拍完这张照片就是家长端的入口，也是他今天真的动过笔的证据。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Shell from '../components/Shell'
import LetterKeyboard from '../components/LetterKeyboard'
import { useStore } from '../lib/store'
import { bjDayKey, fmtSec } from '../lib/bj'
import { newSessionId } from '../lib/api'
import { enqueueAnswer } from '../lib/answerQueue'
import { RETRY_CAP } from '../lib/memory'
import { compressImage, uploadPaperPhoto, createShot, photoUrl } from '../lib/paperShot'
import { ESSAY, EXAM_DAYS, RULE_LABEL, spellTip } from '../data/midterm'
import { judgeWord, judgePast, judgeBlank } from '../lib/examJudge'
import { buildSteps, stepCount, retryStepsOf, type Step } from '../lib/examPlan'
import { addWrongOnce, markSecond, type Wrong } from '../lib/examGate'
import { RECALL_SHOW_MS, RECALL_TRIES, enoughKeys, stillNeed, lettersOf, needKeys } from '../lib/keyGate'

type Phase = 'list' | 'run' | 'paper' | 'wrap'


const RK = 'eng-dict-exam-v1'

/**
 * 取某天期中冲刺「首答就错」的默写词。
 *
 * 只在一处用：第 2 天开头想回炉昨天的词，但本地没有账
 * （11-05 那晚是修好之前，错词没落进 localStorage）。
 * 拉不到就返回空——宁可少一段回炉，也不能把这一档搞成空壳。
 */
async function fetchExamMiss(studentId: string, day: string): Promise<string[]> {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), 2500)
  try {
    const r = await fetch(
      `/api/exam-miss?studentId=${encodeURIComponent(studentId)}&day=${encodeURIComponent(day)}`,
      { signal: ac.signal },
    )
    if (!r.ok) return []
    const j = await r.json() as { ok?: boolean; words?: string[] }
    return j.ok && Array.isArray(j.words) ? j.words : []
  } catch {
    return []
  } finally {
    clearTimeout(t)
  }
}

interface Resume {
  date: string
  qi: number
  wrong: Wrong[]
  right: number
  /** 题已经答完、卡在拍照那一步。回头进来直接回到拍照，不用重答 */
  paper?: boolean
  /**
   * 答错、正在抄：这一题卡住，倒计时到 `until` 为止。
   *
   * 11-05 晚上实测出来的口子——原来答错只在内存里改了 verdict，
   * 一刷新 `qi` 还是这道题，但 verdict 回到空、键盘又冒出来，
   * 他照着刚给的答案敲一遍就记「对」。12 个词首答全错，账面 11 对。
   * 现在把这个状态落盘：没到点就还是「答案 + 倒计时」，键盘不出现。
   */
  gate?: { qi: number; ans: string; until: number }
  /**
   * 这道题第一次答错了，正在第二次尝试（还没给答案）。
   *
   * 和 `gate` 是先后两步：
   *   1. 第一次错 → `retry`：不给答案，多给一点提示，再拼一次
   *   2. 第二次还错 → `gate`：这时候才给答案，看 5 秒后遮住，凭记忆打一遍
   *
   * 也要落盘。不落的话他一刷新就回到第一次尝试，等于无限次试错；
   * 而且屏幕上不会有任何提示告诉他已经错了一次。
   */
  retry?: { qi: number }
}
interface Save {
  cur?: Resume
  done: string[]
  /**
   * 每天收工时留下的错词清单。
   *
   * 为什么不能只靠 `cur.wrong`：那一份在结算时就清掉了，
   * 第二天想「把昨天错的词先过一遍」就没有账可查。
   * 单独存一份，第 2 天开头才能真的重考（`retryStepsOf`）。
   */
  wrongByDay?: Record<string, Wrong[]>
}

function loadSave(): Save {
  try {
    const raw = localStorage.getItem(RK)
    const o = raw ? JSON.parse(raw) as Save : null
    return {
      cur: o?.cur,
      done: Array.isArray(o?.done) ? o!.done : [],
      wrongByDay: o?.wrongByDay && typeof o.wrongByDay === 'object' ? o.wrongByDay : {},
    }
  } catch {
    return { done: [], wrongByDay: {} }
  }
}
function putSave(s: Save) {
  try { localStorage.setItem(RK, JSON.stringify(s)) } catch { /* 无痕模式忽略 */ }
}

/**
 * 答错之后的出口：先看 5 秒答案，然后遮住，凭记忆打一遍。
 *
 * 取代原来那个「抄 3 遍 + 倒计时 12–30 秒」。
 *
 * 为什么要换：11-09 的结论是「抄 3 遍」在屏幕上是假动作。
 * 一是他根本不动笔（纸笔段 11-08 一张照片都没传），
 * 二是抄的时候眼睛盯着屏幕上的答案描，描完只记得词长什么样——
 * 11-06、11-07 两天加起来 45 分钟里有 23 分钟在抄，正确率从 45% 掉到 33%。
 *
 * 现在改成闭卷：看 5 秒 → 遮住 → 自己打。打得出来才算过。
 * 这个不需要纸、不需要家长在旁边，而且骗不了——打不出来就是没记住。
 *
 * 看答案的时长是固定的 5 秒，不是按词长算的：
 * 词长决定的是「要打几个键」，不是「要看多久」。
 *
 * 为什么不是死路：错满 3 次给一个「先跳过」的按钮。
 * 这不是放水——跳过的词照样记进错题清单，明天回炉。
 */
function RecallGate({ answer, len, check, onDone }: {
  answer: string
  /** 目标答案的字母数，屏幕上显示「X 个字母」用 */
  len: number
  /** 判分回调——和答题时用的是同一套 judge，允许只打后半截、双答案都对 */
  check: (s: string) => boolean
  onDone: () => void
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
          看 {left} 秒。到点会遮住，然后你得凭记忆把它打出来——打得出来才算过。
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
          先跳过，明天再考它 ›
        </button>
      ) : (
        <div className="sub small" style={{ marginTop: 10, lineHeight: 1.7, textAlign: 'center' }}>
          写错会再给你看 {SHOW_S} 秒，一共 {RECALL_TRIES} 次机会
        </div>
      )}
    </>
  )
}

/**
 * 退出这一档的小字出口。
 *
 * 「一屏一件事、只有一个出口」这条规矩说的是**答题**这一屏——不给第二个更省事的路。
 * 但整个一档不能没有出口：万一他打开错了、或者想先看看五天怎么排的，得有路回去。
 * 所以放一行灰字，点一下还要二次确认，不会误触。
 *
 * 退出不丢进度：断点在每答完一题就落了盘，回来接着做。
 */
function QuitLink({ onQuit }: { onQuit: () => void }) {
  return (
    <button
      style={{
        display: 'block', width: '100%', marginTop: 18, padding: 12, background: 'none',
        border: 'none', color: 'var(--sub)', fontSize: 13, textAlign: 'center',
      }}
      onClick={() => {
        if (window.confirm('今天这一档先放下？做到哪儿会记住，回头点同一个格子接着做。')) onQuit()
      }}
    >
      今天先不做了，回去看五天的安排 ›
    </button>
  )
}

export default function Midterm() {
  const { profile, gradeOne } = useStore()
  const today = bjDayKey()

  const [save, setSave] = useState<Save>(() => loadSave())
  const [phase, setPhase] = useState<Phase>('list')
  const [di, setDi] = useState(-1)
  const [qi, setQi] = useState(0)
  const [steps, setSteps] = useState<Step[]>([])
  const [input, setInput] = useState('')
  /**
   * '' 还没答 · 'ok' 对 · 'retry' 第一次错、再试一次 · 'bad' 两次都错、给答案
   *
   * 'retry' 这个状态是 11-08 加的。原来第一次错就直接给答案，
   * 结果三天数据摆在那儿：选项题中位 4 秒、拼写 0/9、
   * 同一个词当场考第二遍还是错——他根本没在「想」，只是等着看答案然后抄。
   */
  const [verdict, setVerdict] = useState<'' | 'ok' | 'retry' | 'bad'>('')
  /** 这是第几次尝试：1 = 首答，2 = 不给答案的再试。落盘在 Resume.retry 里 */
  const [attempt, setAttempt] = useState(1)
  /** 这一次答错要卡到什么时候（绝对时刻）。0 = 没卡 */
  const [gateUntil, setGateUntil] = useState(0)
  const [wrong, setWrong] = useState<Wrong[]>([])
  const [right, setRight] = useState(0)
  const [filled, setFilled] = useState<Record<string, Record<number, string>>>({})
  const [took, setTook] = useState(0)

  const [photoKey, setPhotoKey] = useState('')
  const [shotId, setShotId] = useState('')
  const [busy, setBusy] = useState(false)
  const [photoErr, setPhotoErr] = useState('')

  const t0 = useRef(Date.now())
  const started = useRef(Date.now())
  const sid = useRef(newSessionId())
  const opened = useRef(false)
  /** openDay 里那个异步补拉要用最新的 qi 判断「是不是还没开始答」 */
  const qiRef = useRef(0)
  useEffect(() => { qiRef.current = qi }, [qi])

  // 本机测试身份可以提前打开后面的档：验收和「家长先看一眼」都要用。
  // 生产身份（p1）拿不到这个口子，孩子没法跳着做。
  const canPeek = profile.id === 'dev'

  const todayIdx = EXAM_DAYS.findIndex(d => d.date === today)
  const curDay = di >= 0 ? EXAM_DAYS[di] : null

  /** 进某一天。断点如果正好是这一天，接着上次的题号往下走 */
  const openDay = useCallback((idx: number) => {
    const d = EXAM_DAYS[idx]
    const s = loadSave()
    // 前一天没写出来的词，开头先过一遍。
    // 结算页写着「明天会再考一遍」——五天的词表是写死的切片，
    // 不主动捡回来，第 2 天就只有 24 个新词，昨天错的 12 个再也不出现。
    const prevDate = idx > 0 ? EXAM_DAYS[idx - 1].date : ''
    const cached = prevDate ? (s.wrongByDay?.[prevDate] || []) : []
    const retry = retryStepsOf(cached.map(w => w.ans))
    const list = [...retry, ...buildSteps(d)]
    setDi(idx)
    setSteps(list)
    setTook(0)
    started.current = Date.now()
    const same = s.cur && s.cur.date === d.date
    /** 上次答错没抄完，回来接着卡在这一题 */
    let gateUntil = 0
    /** 上次第一次答错、还没试第二次：回来还是「再想一次」，键盘照常，但不给答案 */
    let retryNow = false
    if (same && s.cur!.paper) {
      // 上次答完题、卡在拍照那一步就退出了：直接回拍照，不让他重答一遍
      setQi(list.length - 1)
      setWrong(s.cur!.wrong || [])
      setRight(s.cur!.right || 0)
    } else if (same && s.cur!.qi < list.length) {
      setQi(s.cur!.qi)
      setWrong(s.cur!.wrong || [])
      setRight(s.cur!.right || 0)
      // 这一题答错过、还没抄完：恢复「答案 + 倒计时」，绝不让键盘再出现。
      // 就算倒计时早过了也照样恢复——按钮是亮的，点一下就走，
      // 但「重敲一遍算对」这条路从此没有。
      const g = s.cur!.gate
      if (g && g.qi === s.cur!.qi) gateUntil = g.until
      // 只错了一次、还没给答案：回到第二次尝试。这条不需要倒计时，
      // 因为屏幕上根本不给答案，重来多少次都得自己想。
      const rt = s.cur!.retry
      if (!gateUntil && rt && rt.qi === s.cur!.qi) retryNow = true
    } else {
      setQi(0)
      setWrong([])
      setRight(0)
    }
    setInput('')
    setFilled({})
    setGateUntil(gateUntil)
    setAttempt(retryNow ? 2 : 1)
    setVerdict(gateUntil ? 'bad' : retryNow ? 'retry' : '')
    setPhotoKey('')
    setShotId('')
    setPhase(same && s.cur!.paper ? 'paper' : 'run')

    // 本地没有昨天的账（11-05 那晚是修好之前记的），问一次服务端。
    // 只在“还一道题都没答”的时候插进去——答到一半再插，
    // 题号整体后移，会把他甩回刚做完的那道。
    if (prevDate && !cached.length) {
      void fetchExamMiss(profile.id, prevDate).then(words => {
        if (!words.length) return
        const s2 = loadSave()
        s2.wrongByDay = {
          ...(s2.wrongByDay || {}),
          [prevDate]: words.map(a => ({ cn: '', ans: a })),
        }
        putSave(s2)
        setSave(s2)
        const extra = retryStepsOf(words)
        if (!extra.length) return
        setSteps(cur => (cur.length === list.length && qiRef.current === 0 ? [...extra, ...cur] : cur))
      })
    }
  }, [profile.id])

  // 打开就进今天那一档：他不需要选，页面上只有一件事
  useEffect(() => {
    if (opened.current) return
    if (todayIdx >= 0) { opened.current = true; openDay(todayIdx) }
    else if (canPeek) { opened.current = true; openDay(0) }
  }, [todayIdx, openDay, canPeek])

  useEffect(() => { t0.current = Date.now() }, [qi])

  const step: Step | undefined = steps[qi]

  /** 存断点。只在答题阶段存，结算了就清掉 */
  const persist = useCallback((nextQi: number, w: Wrong[], r: number) => {
    if (di < 0) return
    const s = loadSave()
    s.cur = { date: EXAM_DAYS[di].date, qi: nextQi, wrong: w, right: r }
    putSave(s)
    setSave(s)
  }, [di])

  /**
   * 真正把这一天记成「完成」。
   *
   * 为什么要单独一个函数：原来答完最后一题就记完成、然后才进拍照页——
   * 结果他在拍照页直接退出，这一天照样打钩，等于「不拍照也算做完」。
   * 跟纸笔段那个「这次不拍，直接判」是同一类漏洞。
   * 现在只有两条路会走到这里：不需要拍照，或者照片已经传上去了。
   */
  const completeDay = useCallback(() => {
    const s = loadSave()
    s.cur = undefined
    if (di >= 0) {
      const date = EXAM_DAYS[di].date
      if (!s.done.includes(date)) s.done = [...s.done, date]
      // 把今天的错词留一份：明天开头要拿它们回炉。
      // 之前只存在 cur.wrong 里，结算一清就没了，第 2 天只能排新词。
      s.wrongByDay = { ...(s.wrongByDay || {}), [date]: wrong }
    }
    putSave(s)
    setSave(s)
    setPhase('wrap')
  }, [di, wrong])

  const finish = useCallback((w: Wrong[], r: number) => {
    setTook(Math.round((Date.now() - started.current) / 1000))
    const d = di >= 0 ? EXAM_DAYS[di] : null
    const needPaper = w.length > 0 || !!d?.essay || (d ? d.sents[1] > d.sents[0] : false)
    if (!needPaper) { completeDay(); return }
    // 卡在拍照这一步也要留断点：题都答完了，别让他回头再答一遍
    const s = loadSave()
    if (di >= 0) s.cur = { date: EXAM_DAYS[di].date, qi: 9999, wrong: w, right: r, paper: true }
    putSave(s)
    setSave(s)
    setPhase('paper')
  }, [di, completeDay])

  const advance = useCallback(() => {
    setVerdict('')
    setInput('')
    setGateUntil(0)
    setAttempt(1)
    const nextQi = qi + 1
    if (nextQi >= steps.length) { finish(wrong, right); return }
    setQi(nextQi)
    persist(nextQi, wrong, right)
  }, [qi, steps.length, wrong, right, finish, persist])

  /** 退出当前档：断点已经落盘，回总览不丢进度 */
  const quit = useCallback(() => { setPhase('list'); setDi(-1) }, [])

  /** 判一题：三种题型各自有判分函数，判定之后统一记账 */
  const submit = useCallback(() => {
    if (!step) return
    if (!input.trim()) return
    const ms = Date.now() - t0.current

    let ok = false
    let ans = ''
    let cn = ''
    let kind = ''
    let word = ''

    if (step.t === 'word') {
      ok = judgeWord(input, step.w)
      ans = step.w.word
      cn = step.w.cn
      word = step.w.word
      kind = 'exam'
    } else if (step.t === 'verb') {
      ok = judgePast(input, step.v)
      ans = step.v.alt ? `${step.v.past} / ${step.v.alt}` : step.v.past
      cn = step.v.cn
      word = step.v.base
      kind = 'verb'
    } else if (step.t === 'blank') {
      ok = judgeBlank(input, step.b.ans)
      ans = step.b.ans
      cn = step.b.hint
      word = step.b.ans
      kind = 'blank'
    } else {
      return
    }

    /**
     * 这是第几次尝试。
     *
     * 第一次错了先不给答案，只多给一点提示，让他再拼一次——这是 11-08 改的核心。
     * 11-06 到 11-07 三天的数据：选项题中位 4 秒、拼写 9 题 0 对、
     * 同一个词当场考第二遍还是错。原因不是题太难，是「点错就有答案」，
     * 于是他根本不用想，点错了看答案、抄 3 遍、下一题，22 分钟全耗在罚抄上。
     *
     * 现在点错拿不到答案，只能自己想。第二次还写不出来，才给答案（看 5 秒就遮住），
     * 然后凭记忆打一遍——打得出来才算过。
     */
    const second = attempt >= 2

    if (ok) {
      setVerdict('ok')
      // 首答对才算「对」。第二次才写出来的，仍然记首答错——账不能虚高。
      if (!second) setRight(r => r + 1)
      else {
        // 但要把「他想起来了」这件事记下来：照片上只需要抄 1 遍，不是 3 遍
        const marked = markSecond(wrong, ans)
        setWrong(marked)
        if (di >= 0) {
          const s = loadSave()
          s.cur = { date: EXAM_DAYS[di].date, qi, wrong: marked, right }
          putSave(s)
          setSave(s)
        }
      }
    } else if (!second) {
      // ── 第一次错：不给答案 ──
      // 错词照样入账（首答错是唯一可信的指标），然后落盘成「正在再试」。
      // 刷新回来还是这一屏，屏幕上没有答案可抄。
      const next = addWrongOnce(wrong, { cn, ans })
      setWrong(next)
      setVerdict('retry')
      setAttempt(2)
      setInput('')
      if (di >= 0) {
        const s = loadSave()
        s.cur = { date: EXAM_DAYS[di].date, qi, wrong: next, right, retry: { qi } }
        putSave(s)
        setSave(s)
      }
    } else {
      // ── 第二次还错：这时候才给答案。先看 5 秒，然后遮住凭记忆打一遍 ──
      setVerdict('bad')
      const until = Date.now() + RECALL_SHOW_MS
      setGateUntil(until)
      if (di >= 0) {
        const s = loadSave()
        s.cur = { date: EXAM_DAYS[di].date, qi, wrong, right, gate: { qi, ans, until } }
        putSave(s)
        setSave(s)
      }
    }

    // 填空只在给答案那一步落进句子里；第一次错的时候句子不能变，
    // 变了就等于把答案摆在上面了。
    if (step.t === 'blank' && !ok && second) {
      setFilled(f => ({ ...f, [step.b.text]: { ...(f[step.b.text] || {}), [step.b.k]: ans } }))
    }

    // 默写词写进记忆引擎（明天正常排课会复习到）；
    // 过去式和填空不算——那是「变形」的功课，不该改动这个词本身的强度。
    //
    // 只在首答记：第二次不管对错都不再调，否则一个词一趟会降两回强度。
    if (step.t === 'word' && !second) {
      gradeOne(step.w.word, ok, { channel: 'spell', capS: RETRY_CAP, fast: ms < 1500 })
    }

    // 第二次答错不再写一条：首答那条已经记着 false 了，
    // 再写一条只会让同一个词在同一天出现两遍错账。
    if (!second || ok) {
      enqueueAnswer({
        studentId: profile.id,
        sessionId: sid.current,
        dayKey: today,
        word,
        cn,
        correct: ok,
        kind,
        seq: qi + 1,
        ms,
        attempts: attempt,
        peek: false,
        fast: ms < 1500,
      })
    }
  }, [step, input, gradeOne, profile.id, today, qi, attempt, wrong, right, di])

  const upPhoto = useCallback(async (f: File) => {
    setPhotoErr('')
    setBusy(true)
    try {
      const small = await compressImage(f)
      const key = await uploadPaperPhoto(small, profile.id)
      if (!key) { setPhotoErr('没传上去，再试一次'); return }
      setPhotoKey(key)
      // 拍第二张（重拍/换相册）不再建新记录：
      // 11-05 晚上他连拍两次，家长端就多出一条「只抄了 tent」的空账。
      if (!shotId) {
        const id = await createShot({
          studentId: profile.id, dayKey: today, photoKey: key,
          // 90 + 天数：避开排课里的段号，家长端按段号排也不会跟纸笔段打架
          segIndex: 90 + (di >= 0 ? di : 0),
          words: wrong.map(w => ({ word: w.ans, cn: w.cn })),
        })
        setShotId(id)
      }
    } catch {
      setPhotoErr('没传上去，再试一次')
    } finally {
      setBusy(false)
    }
  }, [profile.id, today, wrong, di])

  /* ────────────────────────── 结算 ────────────────────────── */

  if (phase === 'wrap') {
    const total = right + wrong.length
    const pct = total ? Math.round((right / total) * 100) : 0
    /** 第二次（不给答案）自己想起来的：账仍算错，但只抄 1 遍 */
    const secondN = wrong.filter(w => w.second).length
    return (
      <Shell title="期中冲刺" back noNav>
        <div className="card">
          <div className="exprompt">今天做完了</div>
          <div className="exbig" style={{ marginTop: 4 }}>{right} / {total}</div>
          <div className="sub" style={{ marginTop: 6 }}>
            用时 {fmtSec(took)} · 首答正确率 {pct}%
          </div>
          {wrong.length > 0 ? (
            <>
              <div className="sub" style={{ marginTop: 14, fontWeight: 700 }}>
                这 {wrong.length} 个第一次都没写出来
                {secondN > 0 ? `，其中 ${secondN} 个第二次想起来了` : ''}
                ，明天会再考一遍
              </div>
              <div style={{ marginTop: 8 }}>
                {wrong.map((w, i) => (
                  <div key={i} className="between" style={{ gap: 8, padding: '5px 0', borderBottom: '1px solid var(--line)' }}>
                    <span className="small" style={{ minWidth: 0 }}>
                      {w.cn}
                      {w.second && <span className="sub small"> · 第二次写出来了</span>}
                    </span>
                    <b className="v4ans" style={{ flex: 'none' }}>{w.ans}</b>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="sub" style={{ marginTop: 14 }}>
              全对。这一档的词可以放过去了，明天再看新的。
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 18 }}>
            <button className="btn" style={{ flex: 1 }} onClick={() => { setPhase('list'); setDi(-1) }}>
              看这五天
            </button>
            <Link className="btn ghost" style={{ flex: 1 }} to="/">回首页</Link>
          </div>
        </div>
      </Shell>
    )
  }

  /* ────────────────────────── 拍照 ────────────────────────── */

  if (phase === 'paper') {
    const d = curDay
    const hasSent = !!d && d.sents[1] > d.sents[0]
    const hasEssay = !!d?.essay
    const full = wrong.filter(w => !w.second)
    const half = wrong.filter(w => w.second)
    const what = [
      full.length ? `两次都没写出来的 ${full.length} 个词（纸上各写 3 遍）` : '',
      half.length ? `想了两次才写出来的 ${half.length} 个词（纸上各写 1 遍）` : '',
      hasSent ? '看图写话那几句' : '',
      hasEssay ? '作文' : '',
    ].filter(Boolean).join(' + ')

    return (
      <Shell title="拍一张" back={false} noNav>
        <div className="card">
          <div className="exprompt">最后一步：拍张照</div>
          <div className="sub" style={{ marginTop: 8, lineHeight: 1.75 }}>
            把纸上写的{what}拍一张。这张照片是给家长看的——<b>拍不了就没法往下走</b>。
          </div>

          {!photoKey ? (
            <>
              <div className="row" style={{ gap: 8, marginTop: 16 }}>
                <label className="btn" style={{ flex: 1.4, textAlign: 'center' }}>
                  📷 拍一张
                  <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
                    onChange={e => { const f = e.target.files?.[0]; if (f) void upPhoto(f); e.currentTarget.value = '' }} />
                </label>
                <label className="btn ghost" style={{ flex: 1, textAlign: 'center' }}>
                  相册
                  <input type="file" accept="image/*" style={{ display: 'none' }}
                    onChange={e => { const f = e.target.files?.[0]; if (f) void upPhoto(f); e.currentTarget.value = '' }} />
                </label>
              </div>
              {busy && <div className="sub" style={{ marginTop: 10 }}>正在上传…</div>}
              {photoErr && <div className="v4note bad" style={{ marginTop: 10 }}>{photoErr}</div>}
              <button
                style={{
                  display: 'block', width: '100%', marginTop: 16, padding: 12, background: 'none',
                  border: 'none', color: 'var(--sub)', fontSize: 13, textAlign: 'center',
                }}
                onClick={() => {
                  if (window.confirm('这次先不拍？题已经做完了，回头点同一档会回到这一步。\n今天不算完成。')) quit()
                }}
              >
                先不拍了，今天不算完成 ›
              </button>
            </>
          ) : (
            <>
              <div className="v4shotbar" style={{ marginTop: 14 }}>
                <img src={photoUrl(photoKey, profile.id)} alt="今天写的" />
                <span>已上传</span>
              </div>
              <button className="btn" style={{ marginTop: 16 }} onClick={completeDay}>
                拍好了，今天结束 ›
              </button>
              <div className="sub small" style={{ marginTop: 8 }}>
                {shotId ? '家长手机上能看到这张。' : '照片传上去了，记录稍后补。'}
              </div>
            </>
          )}
        </div>
      </Shell>
    )
  }

  /* ────────────────────────── 五天总览 ────────────────────────── */

  if (phase === 'list' || !step) {
    return (
      <Shell title="期中冲刺" back noNav>
        <div className="card">
          <div className="exprompt" style={{ fontSize: 20, textAlign: 'left' }}>五天一档，一天一件事</div>
          <div className="sub" style={{ marginTop: 8, lineHeight: 1.75 }}>
            U3、U4 一共 108 个词，加上 50 个过去式和 31 个空。
            每天 15–25 分钟，跟周末一样长。
          </div>
        </div>

        {EXAM_DAYS.map((d, i) => {
          const open = d.date <= today || canPeek
          const done = save.done.includes(d.date)
          const nw = d.words[1] - d.words[0]
          const nv = d.verbs[1] - d.verbs[0]
          const nb = d.blanks[1] - d.blanks[0]
          const extra = [
            nv ? `${nv} 个过去式` : '',
            nb ? `${nb} 个空` : '',
            d.sents[1] > d.sents[0] ? '看图写话' : '',
            d.essay ? '作文' : '',
            d.listen ? '听力' : '',
          ].filter(Boolean).join(' · ')
          return (
            <div className="card" key={d.d} style={{ opacity: open ? 1 : 0.55 }}>
              <div className="between">
                <b>第 {d.d} 天 · {d.name}</b>
                <span className="sub small">{d.date.slice(5)}</span>
              </div>
              <div className="sub small" style={{ marginTop: 6, lineHeight: 1.7 }}>
                {nw} 个词{extra ? ' · ' + extra : ''} · 约 {d.min} 分钟
              </div>
              {done ? (
                <div className="sub small" style={{ marginTop: 8 }}>✓ 已完成</div>
              ) : open ? (
                <button className="btn" style={{ marginTop: 10 }} onClick={() => openDay(i)}>
                  {d.date === today ? '开始今天 ›' : d.date < today ? '补做 ›' : '提前看 ›'}
                </button>
              ) : (
                <div className="sub small" style={{ marginTop: 8 }}>{d.date.slice(5)} 才开</div>
              )}
            </div>
          )
        })}
      </Shell>
    )
  }

  /* ────────────────────────── 答题 ────────────────────────── */

  const cnt = stepCount(step)
  /** 前一天错的词插在开头先过一遍，标题上要说清楚是哪一段 */
  const isRetry = step.t === 'word' && !!step.retry
  const head = (
    <div className="between" style={{ marginBottom: 6 }}>
      <span className="sub small">
        {isRetry ? `昨天错的 · 回炉` : (curDay ? `第 ${curDay.d} 天` : '')}
        {cnt ? ` · ${cnt.n}/${cnt.tot}` : ''}
      </span>
      <span className="sub small">{right} 对 · {wrong.length} 错</span>
    </div>
  )

  /* 听力只给一张指令卡：音频在课本上，这一页造不出来 */
  if (step.t === 'listen') {
    return (
      <Shell title="期中冲刺" back={false} noNav>
        {head}
        <div className="card">
          <div className="exprompt">先做听力</div>
          <div className="sub" style={{ marginTop: 10, lineHeight: 1.8 }}>
            听力 20 分，占卷子五分之一，而且是<b>唯一不用写一个字</b>的一块。
            这也是这五天最容易拿分的。
          </div>
          <div className="card" style={{ background: 'var(--gold-soft)', marginTop: 14 }}>
            <div className="small" style={{ lineHeight: 1.9 }}>
              用课本配套音频（每个单元 Section A/B 的 2d、3a），或者老师发的听力材料。
              <br />· 手机外放，<b>先看选项</b>再开始听
              <br />· 每段听两遍，听完不要回头改
              <br />· 答案写在纸上，最后和抄写一起拍照
            </div>
          </div>
          <button className="btn" style={{ marginTop: 16 }} onClick={advance}>
            听完了，接着默写 ›
          </button>
          <QuitLink onQuit={quit} />
        </div>
      </Shell>
    )
  }

  const photoPicker = (
    <>
      <div className="row" style={{ gap: 8, marginTop: 16 }}>
        <label className="btn" style={{ flex: 1.4, textAlign: 'center' }}>
          📷 写完了，拍一张
          <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) void upPhoto(f); e.currentTarget.value = '' }} />
        </label>
        <label className="btn ghost" style={{ flex: 1, textAlign: 'center' }}>
          相册
          <input type="file" accept="image/*" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) void upPhoto(f); e.currentTarget.value = '' }} />
        </label>
      </div>
      {busy && <div className="sub" style={{ marginTop: 10 }}>正在上传…</div>}
      {photoErr && <div className="v4note bad" style={{ marginTop: 10 }}>{photoErr}</div>}
    </>
  )

  /* 看图写话：纸上写整句，拍完照再给答案 */
  if (step.t === 'sent') {
    return (
      <Shell title="期中冲刺" back={false} noNav>
        {head}
        <div className="card">
          <div className="exprompt" style={{ fontSize: 20 }}>看图写话 · {step.items.length} 句</div>
          <div className="sub" style={{ marginTop: 8, lineHeight: 1.75 }}>
            在纸上把这 {step.items.length} 句写成完整的英文句子，写完拍照。答案拍完才给。
          </div>
          {step.items.map((s, i) => (
            <div key={i} style={{ marginTop: 12, padding: 10, borderRadius: 10, background: 'var(--bg)' }}>
              <div className="small" style={{ fontWeight: 700 }}>{i + 1}. {s.cn}</div>
              <div className="sub small" style={{ marginTop: 4 }}>提示词：{s.tip}</div>
            </div>
          ))}
          {!photoKey
            ? photoPicker
            : <button className="btn" style={{ marginTop: 16 }} onClick={advance}>拍好了，看答案 ›</button>}
          <QuitLink onQuit={quit} />
        </div>
        {photoKey && (
          <div className="card">
            <div className="sub" style={{ fontWeight: 700 }}>参考答案</div>
            {step.items.map((s, i) => (
              <div key={i} style={{ marginTop: 10 }}>
                <div className="small">{i + 1}. <b className="v4ans">{s.ans}</b></div>
                <div className="sub small">{s.cn}</div>
              </div>
            ))}
          </div>
        )}
      </Shell>
    )
  }

  /* 作文：同上，先写后给范文 */
  if (step.t === 'essay') {
    return (
      <Shell title="期中冲刺" back={false} noNav>
        {head}
        <div className="card">
          <div className="exprompt" style={{ fontSize: 20 }}>作文 · 10 分</div>
          <div className="small" style={{ marginTop: 10, lineHeight: 1.8 }}>{ESSAY.title}</div>
          <div className="sub small" style={{ marginTop: 6 }}>{ESSAY.req}</div>
          <div className="card" style={{ background: 'var(--gold-soft)', marginTop: 14 }}>
            <div className="small" style={{ lineHeight: 1.9 }}>
              背模板就够，考场上改三处：
              <br />· 地点：Qingdao → 题目给的
              <br />· 天气：sunny and hot → 题目给的
              <br />· 人名：Frank → 题目给的
            </div>
          </div>
          {!photoKey
            ? photoPicker
            : <button className="btn" style={{ marginTop: 16 }} onClick={advance}>拍好了，看范文 ›</button>}
          <QuitLink onQuit={quit} />
        </div>
        {photoKey && (
          <div className="card">
            <div className="sub" style={{ fontWeight: 700 }}>范文（CD 层，80 词）</div>
            <div className="small" style={{ marginTop: 10, whiteSpace: 'pre-wrap', lineHeight: 1.9 }}>{ESSAY.en}</div>
            <div className="sub small" style={{ marginTop: 12, whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>{ESSAY.cn}</div>
          </div>
        )}
      </Shell>
    )
  }

  /* 默写词 / 过去式 / 填空：一屏一题 */
  const isWord = step.t === 'word'
  const isVerb = step.t === 'verb'

  let prompt = ''
  let hint = ''
  if (step.t === 'word') {
    const t = spellTip(step.w.typeAs || step.w.word)
    prompt = step.w.cn
    hint = `${step.w.pos ? step.w.pos + ' · ' : ''}首字母 ${t.first} · ${t.len} 个字母${t.words > 1 ? ` · ${t.words} 个词` : ''}`
  } else if (step.t === 'verb') {
    prompt = step.v.cn
    hint = `原形 ${step.v.base} → 过去式`
  } else {
    hint = `这个空填 (${step.b.hint})`
  }

  const answer = step.t === 'word' ? step.w.word
    : step.t === 'verb' ? (step.v.alt ? `${step.v.past} / ${step.v.alt}` : step.v.past)
      : step.b.ans

  /**
   * 第二次尝试时多给的那一点提示。
   *
   * 只多给「开头两个字母」，而且只在 5 个字母以上才给——
   * 3、4 个字母的词给两个等于给了一半，那就成泄题了。
   * 短词还是只说字母数，让他自己想。
   */
  const retryHint = (() => {
    const raw = step.t === 'word' ? (step.w.typeAs || step.w.word)
      : step.t === 'verb' ? step.v.past
        : step.b.ans
    const letters = raw.replace(/[^a-zA-Z]/g, '')
    if (letters.length >= 5) {
      return `开头两个字母是 ${letters.slice(0, 2).toLowerCase()}，一共 ${letters.length} 个字母`
    }
    return `一共 ${letters.length} 个字母，再想一次`
  })()

  /**
   * 键盘要敲够多少才能交卷。
   *
   * 默写词的屏幕上摆着首字母（`首字母 g · 3 个字母`），所以他只要补后面几位；
   * 过去式和填空没有给首字母，得整个写出来。
   *
   * 2026-11-09 之前的提交条件是 `if (!input.trim())`，敲 1 个字母就能交——
   * 11-07 那天 `fantastic` 2 秒、`such` 3 秒就是这么来的。
   */
  const targetRaw = step.t === 'word' ? (step.w.typeAs || step.w.word)
    : step.t === 'verb' ? step.v.past
      : step.b.ans
  const firstGiven = step.t === 'word'
  const needLen = needKeys(targetRaw, firstGiven)
  const shortBy = stillNeed(input, targetRaw, firstGiven)

  const checkRecall = (s: string) =>
    step.t === 'word' ? judgeWord(s, step.w)
      : step.t === 'verb' ? judgePast(s, step.v)
        : judgeBlank(s, step.b.ans)

  return (
    <Shell title="期中冲刺" back={false} noNav>
      {head}
      <div className="card">
        {step.t === 'blank' ? (
          <>
            <div className="exsent">
              {step.b.parts.map((p, i) => (
                <span key={i}>
                  {p}
                  {i < step.b.parts.length - 1 && (
                    <b className={'exblk' + (i === step.b.k ? ' exblk-cur' : '')}>
                      {filled[step.b.text]?.[i] || '　'}
                    </b>
                  )}
                </span>
              ))}
            </div>
            <div className="exhint">{hint}</div>
          </>
        ) : (
          <>
            <div className="exprompt">{prompt}</div>
            <div className="v4hint" style={{ textAlign: 'center' }}>{hint}</div>
          </>
        )}

        {(verdict === '' || verdict === 'retry') && (
          <>
            {verdict === 'retry' && (
              <div className="v4note" style={{ marginTop: 10, background: 'var(--gold-soft)' }}>
                不对，再想一次。这次<b>不给你答案</b>——写错才给。
              </div>
            )}
            <input className="v4input" value={input} readOnly inputMode="none"
              onChange={e => setInput(e.target.value)}
              placeholder={verdict === 'retry' ? '再拼一次' : (isVerb ? '写过去式' : '在这里拼出来')} />
            <LetterKeyboard
              onKey={ch => setInput(v => v + ch)}
              onBackspace={() => setInput(v => v.slice(0, -1))}
              onSubmit={() => { if (!shortBy) submit() }}
              goOff={shortBy > 0}
            />
            {verdict === 'retry' && (
              <div className="sub small" style={{ marginTop: 10, lineHeight: 1.7, textAlign: 'center' }}>
                {retryHint}
              </div>
            )}
            {/* 敲不够就不能交卷。写在下面是因为他得知道按钮为什么没反应，
                否则只会以为界面坏了，然后去点退出。 */}
            {shortBy > 0 ? (
              <div className="exhint" style={{ textAlign: 'center', marginTop: 8 }}>
                还差 {shortBy} 个字母才交得上去（至少 {needLen} 个）
              </div>
            ) : (
              <div className="exhint" style={{ textAlign: 'center', marginTop: 8 }}>
                敲够 {needLen} 个字母了，按 ✓ 交
              </div>
            )}
            {verdict === 'retry' && (
              <div className="center" style={{ marginTop: 14 }}>
                <button className="btn ghost sm" onClick={() => setVerdict('bad')}>
                  实在想不出来，看答案 ›
                </button>
              </div>
            )}
          </>
        )}

        {verdict === 'ok' && (
          <>
            <div className="v4note ok" style={{ marginTop: 10 }}>
              {attempt >= 2 ? '想起来了 · ' : '对了 · '}<b className="v4ans">{answer}</b>
            </div>
            {attempt >= 2 && (
              <div className="sub small" style={{ marginTop: 6, lineHeight: 1.7 }}>
                第一次没写出来，这一题算错——明天还会考它。
              </div>
            )}
            <button className="btn" style={{ marginTop: 12 }} onClick={advance}>
              下一个 ›
            </button>
          </>
        )}

        {verdict === 'bad' && (
          <>
            {isVerb && (
              <div className="sub small" style={{ marginTop: 6, lineHeight: 1.7 }}>
                {RULE_LABEL[step.v.rule]} —— 记住这条，下次错也错不到别处去。
              </div>
            )}
            <RecallGate
              answer={answer}
              len={lettersOf(targetRaw).length}
              check={checkRecall}
              onDone={advance}
            />
          </>
        )}
        {(verdict === '' || verdict === 'retry') && <QuitLink onQuit={quit} />}
      </div>
    </Shell>
  )
}
