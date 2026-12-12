/**
 * Today —— v4 每日会话（唯一的日常学习入口）。
 *
 * 和老流程的根本区别：
 *  老：每天固定 5 关，做完就结束（10 分钟点完也算完成）
 *  新（2026-10-29 修订）：完成只看**必做题做完 + 看答案不超 40%**。
 *      时间不再是闸门，只用来决定今天排多少题（13′ 工作日 / 30′ 周末）。
 *      旧口径「有效时间满 30′ 且必做清空」把每天只坐 10 分钟的孩子
 *      判成天天未完成，断档越滚越长——见 plan.ts DEFAULT_CFG 注释。
 *
 * 防敷衍六条（每条都能在代码里找到落点）：
 *  ① 速答不计掌握 —— gradeOne 收到 fast 时 S 只 ×1.5
 *  ② 答错必重做，分数按首答 —— 见 grade() 与 redo 流程
 *  ③ 两段式确认 —— pick 必须「选中 → 确定」
 *  ④ 看答案扣分母 —— peek 题不进 score 分子分母
 *  ⑤ 有效时间才算 —— EffTimer 只累加间隔 ≤60 秒的时长
 *  ⑥ 同词当日按通道判一次 —— 认得档不覆盖产出档（gradedRef 记已判词与档位）
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Shell from '../components/Shell'
import LetterKeyboard from '../components/LetterKeyboard'
import { useStore } from '../lib/store'
import { wordFileMap, playWordText } from '../lib/data'
import { bjDayKey, fmtSec, bjIsWeekend } from '../lib/bj'
import { EXAM_DAYS } from '../data/midterm'
import { gateCheck, mergeCfg, settleDaysLeft, capHit, dedupeRecs, blocksOf, type DayPlan } from '../lib/plan'
import { dueWordList, type Channel } from '../lib/memory'
import { buildReport, reportText, reportImage } from '../lib/report'
import { reportOut } from '../lib/api'
import { cnOf, judgeSentence, spellHint, type Q, type QBank } from '../lib/qbank'
import { EffTimer } from '../lib/timer'
import { unlockAudio } from '../lib/player'
import { todayStr, loadResume, saveResume, clearResume, loadDayStash, saveDayStash, loadSessDone, saveSessDone, type ResumeState } from '../lib/storage'
import { nextGate, unitName } from '../lib/gate'
import { schoolUnitOf } from '../lib/school'
import { dayScopeOf } from '../lib/dayScope'
import { needKeys, stillNeed, lettersOf, isMash, mashAct, MASH_GAP_SEC, MASH_COOL_SEC } from '../lib/keyGate'
import { RecallGate } from '../components/RecallGate'
import { letterDiff, diffText, type LetterDiff } from '../lib/letterDiff'
import { reportDay, newSessionId } from '../lib/api'
import { enqueueAnswer } from '../lib/answerQueue'
import { warmAudio } from '../lib/warmAudio'
import { judge, judgeWithFirst } from '../lib/storage'
import { syllableText } from '../lib/syllables'
import { readHintOf } from '../lib/readHint'
import { uploadPaperPhoto, createShot, saveMarks, flushPendingMarks, photoUrl } from '../lib/paperShot'
import { fetchSpellMiss } from '../lib/spellMiss'
import { composeToday, fillMissingAudio } from '../lib/todayPlan'
import type { DayLog, PaperShotWord } from '../types'

/** 单题结果（首答计入分数） */
interface Rec {
  word: string
  /** 题库里的唯一题号。没有它就没法判断「这是重做还是另一道题」——
   *  2026-11-01 就是靠它查出「30 道题被记成 65 题」的。老存档没有这个字段 */
  qid?: string
  kind: string
  correct: boolean
  peek: boolean
  fast: boolean
  hinted: boolean
  ms: number
  input: string
  /** 属于第几段（-1 = 补充练习） */
  seg: number
  must: boolean
  /** 这一条是「乱敲判错」（2026-12-06）：不算必做，结算页/后台当污点看 */
  mash?: boolean
}

type Phase = 'loading' | 'start' | 'run' | 'wrap'

/**
 * 一个词当天的判定记录。
 *
 * 原来只存一个档位字符串，规则是「同词同通道当天只判一次」——
 * 结果是最致命的那种浪费：第一遍答错就把这个词钉死在 S=1，
 * 后面写 3 遍、8 遍全对，系统一次都不记，明天照常到期。
 * 实测 2026-10-31：search for 做了 8 遍（`00000001`）、最后写对了，
 * S 仍然是 1；duckling 写 4 遍对了，连词状态都没落库。
 *
 * 现在补一个「补救额度」：首次判定之后，只要答对就还能再判，最多 RETRY_MAX 次，
 * 每次按 ×1.5 算（算「提示后答对」，不涨 streak、不可能靠重做毕业），
 * 并且当天 S 封顶 RETRY_CAP——写对一遍就该明天不用再来，而不是当天刷到毕业。
 */
interface GradMark {
  /** 首次判定走的档位 */
  first: 'recog' | 'prod'
  /** 首次判定是不是答错了。只有答错过的词才需要补救——
   *  首答就对的词当天本来就已经记上了，再来一遍不能重复计。 */
  bad: boolean
  /** 当天已用掉的补救次数 */
  retry: number
}

/** 一天里最多再补判几次（防反复点同一题刷强度） */
const RETRY_MAX = 3

/**
 * 四选一「开门」秒数（2026-11-26）。
 *
 * 实账：11-26 的 107 道四选一平均 1.9 秒，11-23 的 66 道也是 1.9 秒。
 * 3 秒 = 这个词的读音播完（平均 1.2–1.8 秒）+ 在脑子里对一遍意思。
 * 低于这个数选出来的答案，正确率跟掷骰子没有区别。
 */
const PICK_MIN_SEC = 3

/**
 * 一道题多久没动算「卡住了」（2026-12-03）。
 *
 * 实账（11-28 起）：38 次中途切走，76% 是答错之后走的；连续做题大多在 0–5 分钟。
 * 他想不出来的时候屏幕上没有任何出路——只有键盘，和一个不知道在哪的「结束」。
 * 走了再回来断点有时接不上，于是从头来。
 *
 * 30 秒没碰键盘就给一个出口：「想不起来？跳过，明天再考」。
 * 跳过按答错记（分数照实算，S 归 1、明天必到），换来的是**人留在这一场里**。
 */
const STUCK_SEC = 30

/** 会「卡住」的题型：要动脑的那些。教学卡和预习卡是看一眼就走的，不设出口 */
const STUCK_KINDS = new Set(['spell', 'pick', 'mean', 'sent'])

/** 进学习场会自动播一遍的题型：只有这些题的 aud 才有意义 */
const AUD_KINDS = new Set(['pick', 'spell', 'flash'])

/** 进场标记：这一条是不是刚进学习场的头一下（上报用，见 lib/api 的 AnswerPost.re） */
const RE_NONE = 0
const RE_RESUME = 1   // 接着上次的断点做
const RE_NEW = 3      // 断点没接上、开了一场新的
const RE_RESTART = 5  // 他自己点了从头再来

/** 断点存档里的 graded 兼容两种格式：老版本是 [词, 'recog'|'prod']，新版本是 [词, GradMark] */
function normGraded(raw: Iterable<[string, unknown]>): Map<string, GradMark> {
  const m = new Map<string, GradMark>()
  for (const [w, v] of raw) {
    if (!w) continue
    if (typeof v === 'string') {
      // 老存档没有 bad 字段。首判档位是产出档就当它错过——宁可多给一次补救，
      // 也不要让那半天写的 8 遍白费。
      m.set(w, { first: v === 'prod' ? 'prod' : 'recog', bad: v === 'prod', retry: 0 })
    } else if (v && typeof v === 'object') {
      const o = v as Partial<GradMark>
      m.set(w, {
        first: o.first === 'prod' ? 'prod' : 'recog',
        bad: !!o.bad,
        retry: Math.max(0, Math.min(RETRY_MAX, o.retry || 0)),
      })
    }
  }
  return m
}

/** 期中冲刺某一天要默写多少个词（不在窗口内返回 0） */
function midtermWordsOf(day: string): number {
  const d = EXAM_DAYS.find(x => x.date === day)
  return d ? d.words[1] - d.words[0] : 0
}

export default function Today() {
  const nav = useNavigate()
  const { progress, profile, gradeOne, noteSpellMiss, noteReteach, saveDay, saveLive } = useStore()

  const day = todayStr()
  const cfg = useMemo(() => mergeCfg(progress.studyCfg), [progress.studyCfg])
  /*
   * 周末第几场（2026-12-12，家长要「周末答 40 分钟以上」）。
   *
   * 40 分钟不排在一场里——他一场坐不住（12-12 周六 23 题就走）。
   * 周末拆三场、一场 15 分钟，每场都有一张「✓ 完成」的结算页，
   * 三场合计 45 分钟。这个数字只由「结算页按了下一场」推进，刷新不算。
   */
  const [sess, setSess] = useState(() => loadSessDone(todayStr()))
  /** 周末三场都做完了：不再排新课，给一张收工卡 */
  const [allSess, setAllSess] = useState(false)

  const [phase, setPhase] = useState<Phase>('loading')
  const [plan, setPlan] = useState<DayPlan | null>(null)
  const [bank, setBank] = useState<QBank | null>(null)
  const [qi, setQi] = useState(0)
  const [recs, setRecs] = useState<Rec[]>([])
  const [fileMap, setFileMap] = useState<Map<string, string>>(new Map())
  const [err, setErr] = useState('')
  const [dueTotal, setDueTotal] = useState(0)
  /** 学校正在讲的单元（跟课堂走的那个） */
  const [schoolUnit, setSchoolUnit] = useState('')
  /** 今天中途退出留下的断点；null = 没有 */
  const [resume, setResume] = useState<ResumeState | null>(null)
  /** 「从头重新做」的二次确认 */
  const [restartAsk, setRestartAsk] = useState(false)
  /** 这一题 30 秒没动：屏幕上给一个出口（见 STUCK_SEC） */
  const [stuckOff, setStuckOff] = useState(false)
  /** 四选一上卡住跳过了：不再逼他写，直接放行 */
  const [stuckSkip, setStuckSkip] = useState(false)
  /** 刚做完一块、进到下一块：第一题上方提一句，翻到下一题就没了 */
  const [blockMsg, setBlockMsg] = useState<{ qi: number; text: string } | null>(null)
  /** 上一次操作的时刻（卡住计时） */
  const stuckT0 = useRef(Date.now())
  /** 这一题的自动播放有没有失败过（window 上的 eng-dict-audio-fail 事件） */
  const audioFailRef = useRef(false)
  /** 做到过的最大块号：跨块提示只在真的往前走时弹，从头再来重走不弹 */
  const maxBlockRef = useRef(-1)
  /** 进场标记（RE_*），只带在这一场的第一条作答上 */
  const reRef = useRef(0)

  // 答题交互状态
  const [sel, setSel] = useState<string | null>(null)      // 选中的选项 key
  const [choiceOrder, setChoiceOrder] = useState<{ key: string; text: string }[]>([])
  const [input, setInput] = useState('')
  const [tries, setTries] = useState(0)                    // 本题已错次数
  /**
   * 首答乱敲被挡回去几次（2026-11-27，见 lib/keyGate 的 isMash）。
   *
   * 挡住是为了不让他「敲串废字母换答案」，但挡住本身也必须留出口：
   * 连续挡两次之后照常判错、给答案——不然他一辈子卡在这一题上（死锁）。
   */
  const [mashN, setMashN] = useState(0)
  /*
   * 乱敲的两把冷却（2026-12-06，家长定的 ②③）。
   *
   * ③ 同题隔 3 秒：挡回之后立刻又交，等于「1 秒敲三串换一次重排」，
   *    两次门槛之间的距离也是门槛。用绝对时刻（gapUntil），不是「还剩几秒」。
   * ② 跳过坐 15 秒：补满 3 遍还在乱敲、这一题被跳掉之后，下一题开局先坐着。
   *    跳过去的代价必须比认真写大，否则「乱敲三下换下一题」还是最优解。
   *    这个时刻写进 localStorage：刷新一下就把惩罚洗掉，等于没罚。
   */
  const [gapUntil, setGapUntil] = useState(0)
  const [coolUntil, setCoolUntil] = useState(() => {
    try {
      const v = Number(localStorage.getItem('ed_cool_until') || 0)
      if (v > Date.now()) return v
      if (v) localStorage.removeItem('ed_cool_until')
      return 0
    } catch { return 0 }
  })
  const [nowMs, setNowMs] = useState(() => Date.now())
  /** 第三次还在乱敲：这一题跳过（不给答案，明天再考） */
  const [mashSkip, setMashSkip] = useState(false)
  const [verdict, setVerdict] = useState<'' | 'ok' | 'bad'>('')
  const [peeked, setPeeked] = useState(false)
  /**
   * 答错后的第一个岔口（2026-12-09）。
   *
   * 判错不再直接把整词摆出来：先给「从第几个字母开始岔开、那里该是什么」，
   * 他自己对一眼，再进闭卷回忆。`diffSeen` 是那一下点击——
   * 没有它就等于又多了一屏要点，他只会连点两下不看内容；有了它，
   * 至少那一眼是在「改我写的东西」，而不是「看它的样子」。
   */
  const [diff, setDiff] = useState<LetterDiff | null>(null)
  const [diffSeen, setDiffSeen] = useState(false)
  const [showCn, setShowCn] = useState(false)              // 拼写题中文提示是否已点开
  /**
   * 选择题答错后的「重做态」（2026-11-21）。
   *
   * 家长的原话：「他都是直接一顿乱点就应付了，能不能让他错的继续重做直至会了为止」。
   * 实账也确实是乱点：11-15 的 56 道四选一平均 3.7 秒，11-19 的 25 道平均 3.4 秒，
   * 一场 6 分 52 秒里有一半时间花在拼写上，四选一等于没做。
   *
   * 原来的「重新选」是假动作：选项打乱顺序再选一遍，靠排除法和位置记忆就能过，
   * 而且选项里一直摆着正确答案。改成答错必须写出这个词——四选一降级成教具，
   * 拼写才是判定。写对才放行。
   */
  const [redoWrite, setRedoWrite] = useState(false)
  /** 重做时也写错了：进闭卷回忆关（看 5 秒 → 遮住 → 凭记忆打） */
  const [redoWrong, setRedoWrong] = useState(false)
  /**
   * 四选一的开门倒计时（秒）。>0 时候选项全部点不动。
   *
   * 2026-11-26 加：11-26 的 107 道四选一平均 1.9 秒，11-23 的 66 道也是 1.9 秒。
   * 这个词的读音还没播完，选项已经点完了——不是「选得快」，是根本没听。
   * 3 秒是这个词从播完到能在脑子里过一遍意思的最短时间。
   *
   * 用「锁住选项」而不是「记速答」：速答只是把 S 涨 1.5 倍，
   * 一个 S=1 的词照样能被他点到 1.5，明天到期、后天再来——只是把乱点变慢，没治病。
   */
  const [pickLeft, setPickLeft] = useState(0)
  const [taught, setTaught] = useState(false)              // 教学卡是否已看中文
  const [picked, setPicked] = useState<{ idx: number; text: string }[]>([])  // 句子已选词块
  const [pool, setPool] = useState<number[]>([])           // 句子剩余词块下标

  /* ── 纸笔段（v9）：一口气写完 → 拍照 → 逐词自判 ──
   * 原来是一题一屏，屏幕上给中文和发音，孩子点「写对了/没写出来」——
   * 但整段下来屏幕一次都没显示过答案，那个「判分」其实是凭感觉点的。
   * 现在改成一屏列出整段词条、写完一起拍、拍完才放答案逐个对。 */
  const [paperPhase, setPaperPhase] = useState<'write' | 'photo' | 'judge'>('write')
  /** 词 → 孩子自评（true 写对） */
  const [paperMarks, setPaperMarks] = useState<Record<string, boolean>>({})
  /** 当前展开答案的词；同一时刻只开一个，判完自动收起 */
  const [paperOpen, setPaperOpen] = useState('')
  const [paperBusy, setPaperBusy] = useState(false)
  const [paperErr, setPaperErr] = useState('')
  /** 本地预览（objectURL），上传成功后显示缩略图 */
  const [shotPreview, setShotPreview] = useState('')
  const [shotKey, setShotKey] = useState('')
  /** 点缩略图放大看自己写的字 */
  const [shotBig, setShotBig] = useState(false)
  /**
   * 今天跳过了纸笔段（没拍照）。
   *
   * 2026-11-02 之前「这次不拍，直接判」是个一键后门：他两次都从这里过，
   * 3 个词自评全对、0 张照片。现在拍照是硬闸门，跳过只能整段跳，
   * 并且当天不算完成（照片是纸笔唯一的凭证）。
   */
  const [paperSkip, setPaperSkip] = useState(false)
  /** 「今天先不做纸笔」的二次确认 */
  const [paperSkipAsk, setPaperSkipAsk] = useState(false)
  /** 当前纸笔段绑定到哪一段；变了就把上面那堆重置 */
  const paperSegRef = useRef<number>(-2)
  /** 落 paper_shots 的请求。判分不等它——网络慢的时候不能让孩子干等 */
  const shotReqRef = useRef<Promise<string> | null>(null)
  const shotIdRef = useRef('')

  // 计时
  const timer = useRef<EffTimer | null>(null)
  const qStart = useRef<number>(Date.now())
  const [tick, setTick] = useState(0)
  // 词 → 当日判定记录。首次判定定档（recog 认得 / prod 产出），
  // 之后的「错→重做答对」走补救额度（见 onAnswer 里的注释）
  const gradedRef = useRef<Map<string, GradMark>>(new Map())
  // v6：本场会话 id（逐题落库与结算共用）+ 当前题号镜像（grade 里读不到最新 state）
  const sidRef = useRef<string>(newSessionId())
  const qiRef = useRef(0)
  const audioRef = useRef<Map<string, string>>(new Map())
  /** 今天是否已经写过 dayLog（同一天只写一次；断点续做后要重置，否则完整记录写不进去） */
  const savedRef = useRef<string>('')
  /** 本场结算时落下的账本。结算页的「存长图/复制文字」要用它，
   *  不能重新读 progress——那时 saveDay 还没走完一轮渲染，读到的是上一场的数 */
  const wrapLogRef = useRef<DayLog | null>(null)

  /* ── 构建今日会话 ──────────────────────────────────── */

  // progress 走 ref：判一题就会 setProgress，若 build 依赖 progress，
  // 每答一题都会重建会话并重置回开始页（实测就是这个 bug，答完第 5 题整个会话重开）。
  const progRef = useRef(progress)
  progRef.current = progress

  const build = useCallback(async () => {
    const pg = progRef.current
    /*
     * 周末三场都做完了（2026-12-12）。
     *
     * 不做这个判断的话，第三场做完、回首页再点「今日」，sess 是 3、被 clamp 回第 3 场，
     * 于是又排一份新的 12 个词——他做的是「第 3 场第二遍」，账上却看不出来。
     */
    const sessDone = loadSessDone(day)
    if (bjIsWeekend(day) && sessDone >= cfg.weekendSessions) {
      setAllSess(true)
      setPhase('start')
      return
    }
    setAllSess(false)
    // 音频映射要等（本地缓存查一遍），拼写错词是「选词优化」——
    // 两件事并行，别让后者给开局加一次往返延迟
    const [fm0, remoteMiss] = await Promise.all([
      wordFileMap().catch(() => new Map<string, string>()),
      fetchSpellMiss(profile.id).catch(() => []),
    ])
    /*
     * 清单一个词都没有 = 那一下没拉到，不是真的一个录音都没有。
     *
     * 以前这时候照常往下排：整场题 file 全是 null，微信里整场没声音；
     * 等下次重开清单到了，旧判据又把这份断点当成「补音频之前的旧存档」丢掉。
     * 排课前面只有这一处要等清单，等一下值得。
     */
    let fm = fm0
    if (fm.size === 0) {
      await new Promise(r => setTimeout(r, 1200))
      fm = await wordFileMap().catch(() => new Map<string, string>())
    }
    setFileMap(fm)
    audioRef.current = fm

    /**
     * 今天有断点 → 原样接着用，绝不重算。
     *
     * 重算一定漂移：孩子答对 5 个词，wordState 就变了，到期池跟着变，
     * 段结构和题序全变。这时候还按存档的「第 12 题」往下走，
     * 等于跳过一堆没答过的题。所以计划连同题库整份存、整份取。
     */
    const saved = loadResume(profile.id, day)
    if (saved?.plan && saved?.bank) {
      /*
       * 纸笔段关掉之后，旧存档里那 3 道 paper 题会让必做永远差 3 题——
       * 他做的是上一版计划，界面还在等纸笔照片（这一段已经判不了了）。
       * 这种存档接着做是死路，丢掉重建。
       */
      const stalePaper = dayScopeOf(day).paperOff && (saved.plan as DayPlan | undefined)?.segs?.some(s => s.k === 'paper')
      if (stalePaper) {
        clearResume(profile.id)
      } else if (saved.qi > 0 && saved.qi < (saved.bank as QBank).qs.length) {
        /*
         * 断点里的题缺音频 → 补上，不丢断点（2026-12-03）。
         *
         * 这里原来还有一条 staleAudio：题目该有 file 却没有 → 整份作废、从头重排。
         * 它有个没想到的触发方式：清单那一下没拉下来，整场题 file 全是 null，
         * 他做到第 35 题，下次重开时清单到了，每道题都算「旧存档」——
         * 于是做了的 35 题不算，基础词换一批，从头来。12-03 那一晚 7 次。
         * 「补音频之前的旧存档别让他接着做」这个目的，把文件补上就达到了，用不着丢题。
         */
        const fixed = fillMissingAudio(saved.bank as QBank, fm)
        setPlan(saved.plan as DayPlan)
        setBank(fixed.bank)
        setDueTotal(dueWordList(pg, day, cnOf).length)
        setSchoolUnit(schoolUnitOf(pg).unit)
        sidRef.current = saved.sid
        // 答题记录等点「继续」时才恢复；这里先清干净，防换身份时残留上一场
        setQi(0)
        qiRef.current = 0
        setRecs([])
        gradedRef.current = new Map()
        gradedQRef.current = new Set()
        setResume(saved)
        // 补上的文件趁现在拉进缓存，别等他做到那题再等一趟
        void warmAudio(fixed.bank.qs.slice(saved.qi).map(q => q.file))
        setPhase('start')
        return
      }
      clearResume(profile.id)
    }

    /*
     * 排什么、挑哪些词，全在 lib/todayPlan（纯函数，拿真实快照就能跑）。
     * 昨天那批必考、基础词一天只定一次、重开时扣掉今天做过的额度，都在那里。
     */
    const c = composeToday(pg, day, {
      fm, remoteMiss, stash: loadDayStash(profile.id), profileId: profile.id,
      sess,
    })
    saveDayStash(profile.id, c.stash)
    setPlan(c.plan)
    setSchoolUnit(c.schoolUnit)
    setDueTotal(c.dueTotal)
    const b = c.bank

    if (c.empty) {
      setErr('还没有可学的词。先去做一次听写或单元测，系统会建立记忆状态。')
      setPhase('start')
      return
    }

    setBank(b)
    // 音频预热：把这一场要用的词音频在开局时悄悄拉进缓存。
    // 不做的话，页面上得快、一点发音还是要等一趟跨境请求（晚上 1–9 秒）。
    // 失败不影响答题，弱网下会自己停手（见 warmAudio 里的连续失败计数）。
    void warmAudio(b.qs.map(q => q.file))
    setQi(0)
    qiRef.current = 0
    // 每次重建题库（换天/换身份）都算新的一场，会话 id 也要换，
    // 否则昨天的逐题记录会被今天的结算当成同一次会话删掉
    sidRef.current = newSessionId()
    // 今天已经学过却没有断点可接 = 开了一场新的（后台要数「切回来以后接没接上」）
    reRef.current = c.dueDone > 0 || !!progRef.current.dayLog?.[day]?.qN ? RE_NEW : RE_NONE
    setRecs([])
    gradedRef.current = new Map()
    gradedQRef.current = new Set()
    setResume(null)
    setPhase('start')
  }, [day, profile.id, sess])

  useEffect(() => { void build() }, [build])

  /**
   * 补发上次没送出去的纸笔判分结论。
   *
   * 2026-11-03 那次：判完分了、答案流水也落了，可 paper_shots.judged_at 还是 0，
   * 家长端拿到的 words 全是 ok:null，连「改判」那块都不渲染。
   * 现在判分结论会先在本地留一份，这里开机补一脚。
   */
  useEffect(() => { void flushPendingMarks().catch(() => 0) }, [])

  /* ── 断点续做 ──────────────────────────────────────────
   * 孩子的工作日实测只有 10–13 分钟，一天的必做是 30 多道，他几乎每次都是
   * 中途退出的。旧版退出后什么都不留，明天从第 1 题重来，今天做的全白做。 */

  /** 从存档继续：题序、已答记录、判定档、会话 id 一起恢复 */
  const resumeRun = useCallback(() => {
    if (!resume || !bank) return
    qiRef.current = resume.qi
    setQi(resume.qi)
    setRecs(resume.recs as Rec[])
    gradedRef.current = normGraded(resume.graded as [string, unknown][])
    // 已经答到第 qi 题，说明前面这些都判过了，不能再判一次
    gradedQRef.current = new Set(bank.qs.slice(0, resume.qi).map(x => x.id))
    sidRef.current = resume.sid
    // 纸笔段恢复到断点那一步。paperSegRef 必须先占住，否则「换段重置」那个 effect
    // 会把刚恢复的照片和自评清掉。
    if (resume.paper) {
      paperSegRef.current = resume.paper.seg
      /*
       * 老存档兜底：v10 之前「不拍也能判」，留下 phase='judge' 但没照片的存档。
       * 现在拍照是硬闸门，这种状态回去只能是一屏没凭据的答案——直接退回拍照那步。
       */
      const rp = resume.paper
      setPaperPhase(rp.phase === 'judge' && !rp.photoKey ? 'photo' : rp.phase)
      setPaperMarks(rp.phase === 'judge' && !rp.photoKey ? {} : (rp.marks || {}))
      setShotKey(rp.photoKey || '')
      shotIdRef.current = rp.shotId || ''
      // 跳过纸笔这件事必须跟着断点回来，否则必做总数会把那 3 个词又算进去
      setPaperSkip(!!rp.skip)
    }
    // 续做之后结算必须重写：退出时那份 dayLog 是半截的，不重置 savedRef 就永远改不回来
    savedRef.current = ''
    reRef.current = RE_RESUME
    setPhase('run')
  }, [resume, bank])

  /**
   * 从头再走一遍：同一份题从第 1 题开始，**今天判过的分原样保留**（2026-12-03）。
   *
   * 以前这里是整份清零：答题记录、已判分的词全丢，于是从头再做一遍等于
   * 今天第二次判分——答过的词 S 照常翻倍，题数也翻倍。他做半天发现
   * 「重来一遍分数涨得快」，这就是 163 题、同一条流水存好几遍的来路之一。
   *
   * 现在重来只是「把做过的题再看一遍」：这些题不再记分、不再上报，
   * 真正判分的只有断点那一道还没答的题。想不出那道题，选「继续」就行，
   * 所以按钮上加了二次确认。
   */
  const restartRun = useCallback(() => {
    clearResume(profile.id)
    setResume(null)
    // 今天判过分的题和记录都留着，只是题号回到第 1 题
    setRecs((resume?.recs as Rec[]) || [])
    gradedRef.current = normGraded(resume?.graded || [])
    gradedQRef.current = new Set((bank?.qs || []).slice(0, resume?.qi || 0).map(x => x.id))
    setQi(0)
    qiRef.current = 0
    savedRef.current = ''
    reRef.current = RE_RESTART
    setRestartAsk(false)
    setPhase('run')
  }, [profile.id, resume, bank])

  /** 首次进答题时建计时器；接着当天已累计的时间算（中途退出不清零） */
  const startTimerOnce = useCallback(() => {
    if (timer.current) return
    const prev = progRef.current.dayLog?.[day]
    // 断点存档里的时间优先：中途刷新时 dayLog 还没写（只有走到结算才写），
    // 光看 dayLog 会把这一场的时间整段丢掉（实测 39 分钟记成 76 秒）。
    const rs = loadResume(profile.id, day)
    timer.current = new EffTimer(cfg.idleGapMs, Date.now(), {
      effSec: Math.max(prev?.effSec || 0, rs?.effSec || 0),
      idleSec: Math.max(prev?.idleSec || 0, rs?.idleSec || 0),
    })
  }, [cfg.idleGapMs, day, profile.id])

  /**
   * 边答边存。每答一题存一次——题目最多几十道，localStorage 写得动，
   * 而少存一次就少一段进度，这个交易不划算。
   */
  useEffect(() => {
    if (phase !== 'run' || !bank || !plan) return
    if (qi === 0 && recs.length === 0) return
    // 纸笔段的中间态必须一起存：照片拍完传上去了、判分还没做完，
    // 这时候 iOS 把页面回收，回来重做等于让他把本子上写好的 8 个词再写一遍。
    // 这里不能引用 q（它在这个 effect 之后才声明），直接从 bank 取当前题。
    const cur = bank.qs[qi]
    const paper = cur && cur.kind === 'paper'
      ? {
        seg: cur.seg, phase: paperPhase, shotId: shotIdRef.current,
        photoKey: shotKey, marks: paperMarks, skip: paperSkip,
      }
      : undefined
    saveResume(profile.id, {
      day, qi, recs, plan, bank,
      graded: Array.from(gradedRef.current.entries()),
      sid: sidRef.current, at: Date.now(),
      // 时间跟着断点一起存：刷新后 EffTimer 要接着这个数往下累
      effSec: timer.current?.snap().effSec || 0,
      idleSec: timer.current?.snap().idleSec || 0,
      paper,
    })
  }, [phase, qi, recs, bank, plan, day, profile.id, paperPhase, paperMarks, shotKey, paperSkip])

  /* ── 计时器：启动 + 每秒刷新 + 切后台暂停 ── */
  useEffect(() => {
    if (phase !== 'run') return
    // 统一走 startTimerOnce：它带当天累计值。以前这里直接 new 一个空计时器，
    // 定时器一重建（刷新/重挂载）时间就从 0 起算，记出来的有效时长全是废数。
    startTimerOnce()
    const id = window.setInterval(() => setTick(t => t + 1), 1000)
    const onVis = () => {
      if (document.visibilityState === 'hidden') timer.current?.pause()
      else timer.current?.resume()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [phase, cfg.idleGapMs, startTimerOnce])

  const snap = timer.current ? timer.current.snap() : { effSec: 0, idleSec: 0, wallSec: 0, taps: 0, sinceLastTap: 0 }
  void tick

  /* 冷却剩余秒数（从绝对时刻算，刷新后不会「凭空少几秒」） */
  const gapLeft = gapUntil ? Math.max(0, Math.ceil((gapUntil - nowMs) / 1000)) : 0
  const coolLeft = coolUntil ? Math.max(0, Math.ceil((coolUntil - nowMs) / 1000)) : 0
  useEffect(() => {
    if (gapUntil && gapUntil <= nowMs) setGapUntil(0)
    if (coolUntil && coolUntil <= nowMs) {
      setCoolUntil(0)
      try { localStorage.removeItem('ed_cool_until') } catch { /* 隐私模式没有 localStorage */ }
    }
  }, [gapUntil, coolUntil, nowMs])
  useEffect(() => {
    if (!gapUntil && !coolUntil) return
    const iv = window.setInterval(() => setNowMs(Date.now()), 250)
    return () => window.clearInterval(iv)
  }, [gapUntil, coolUntil])

  /* ── 封顶：到点强制收尾。不设的话他会发现「慢慢做反而不用加」，最优策略变磨洋工 ── */
  const [capped, setCapped] = useState(false)
  const [poster, setPoster] = useState('')
  const [copied, setCopied] = useState('')
  useEffect(() => {
    if (phase !== 'run' || !plan) return
    if (!capHit(plan, snap.effSec)) return
    setCapped(true)
    setPhase('wrap')
  }, [phase, plan, snap.effSec])

  /**
   * 周末下一场（2026-12-12）。结算页和开始页共用这一个入口。
   *
   * 场次 +1 会让 build() 重跑：清掉断点之后 composeToday 按 dueDone 扣掉今天
   * 已经写过的词，排出来的是剩下那些 + 这一场该有的段。
   */
  const goNextSess = useCallback(() => {
    if (!plan) return
    const n = Math.min((plan.sessN || 1) - 1, plan.sess + 1)
    saveSessDone(day, n)
    clearResume(profile.id)
    savedRef.current = ''
    wrapLogRef.current = null
    setSess(n)
    setPhase('loading')
  }, [plan, day, profile.id])

  /* ── 当前题 ── */
  const q: Q | null = bank ? bank.qs[qi] || null : null

  /* ── 块（2026-12-03）：一场切成几个 5 分钟上下的小段 ──
   *
   * 他看到的进度原来是「已做 12/47」——还剩 35 道，怎么算都做不完，走是正常的。
   * 一块一块给，一块做完看得见。块的划分在 lib/plan 的 blocksOf（纯函数）。 */
  const blocks = useMemo(() => (plan ? blocksOf(plan.segs) : []), [plan])
  /** 第 seg 段属于第几块（0 起）。题目都在块里，找不到就是 -1 */
  const blockIdxOfSeg = (seg: number) => blocks.reduce((acc, b, i) => (seg >= b.fromSeg ? i : acc), -1)
  const bi = q ? blockIdxOfSeg(q.seg) : -1
  const curBlock = bi >= 0 ? blocks[bi] : null
  /** 这一块里的题（连续的一段）和其中已经判过的 */
  const blockQs = useMemo(() => {
    if (!bank || !curBlock) return [] as Q[]
    return bank.qs.filter(x => x.seg >= curBlock.fromSeg && x.seg <= curBlock.toSeg)
  }, [bank, curBlock])
  const blockDone = useMemo(() => {
    const seen = new Set(dedupeRecs(recs).map(r => r.qid))
    return blockQs.filter(x => seen.has(x.id)).length
  }, [blockQs, recs])
  /** 这一块的第几题（1 起） */
  const biIn = q ? blockQs.indexOf(q) + 1 : 0
  const blocksLeft = bi >= 0 ? blocks.length - bi - 1 : 0

  /* 进到新的一块：第一题上方提一句「上一块做完了」 */
  useEffect(() => {
    if (phase !== 'run' || !bank || bi < 0) return
    const prev = maxBlockRef.current
    if (bi <= prev) return
    maxBlockRef.current = bi
    if (prev < 0) return
    setBlockMsg({
      qi,
      text: blocksLeft > 0
        ? `上一块做完了，还剩 ${blocksLeft} 块。`
        : '上一块做完了，这是最后一块。',
    })
  }, [phase, qi, bank])

  /**
   * 拼写题的交卷门槛。
   *
   * 2026-11-09 查出来的洞：这处提交一直是 `if (!input.trim())`，
   * 敲 1 个字母就能交。当天 7 道拼写题 0 对，`steamed chicken soup`
   * 19 个字母只用了 3.9 秒——不是不会，是「敲一个字母换一个答案」，
   * 成本为零，所以他根本不用想。
   *
   * 门槛加在 Midterm 和独立 Spell 页时漏了这一处，而这里才是日常主力。
   * 屏幕已经把首字母摆在 `q.hint` 上，剩下的必须真敲出来。
   */
  /*
   * 屏幕上到底有没有摆首字母？
   *
   * v12 之前这里写死 true，因为所有拼写题都给首字母。
   * 基础词段（小学高频，go / do / big / have）破了这个假设：
   * 2–3 个字母的词把首字母一给，剩下的就 1–2 个键，等于没门槛——
   * 「敲 1 个字母换一个答案」那个洞会从短词上重新开一遍。
   * 所以短词不给首字母（hint 全是 ·），门槛和判分都必须跟着 hint 走，
   * 不能各写各的。
   */
  /*
   * 屏幕上实际摆着的提示串，不能拿 q.hint 一概而论：
   *  · 拼写题显示 q.hint（短词故意全是点，不给首字母）
   *  · 四选一答错后的重做态不是拼写题，没有 q.hint，显示的是 spellHint(q.word)——总给首字母
   * 11-21 第一版只看了 q.hint，重做态因此被判成「没给首字母」，
   * 门槛从 4 变成 5，孩子敲完 4 个字母 ✓ 还是灰的，卡在原地。
   */
  const shownHintOf = (x: typeof q) =>
    !x ? '' : (x.kind === 'spell' ? (x.hint || '') : spellHint(x.word).hint)
  const spellHasFirst = /^[A-Za-z]/.test(shownHintOf(q))
  /** 拼写判分：屏幕给了首字母才允许「首字母 + 补全」过关，否则必须整词打出来 */
  const judgeSpell = (v: string, x: NonNullable<typeof q>) =>
    (/^[A-Za-z]/.test(shownHintOf(x)) && judgeWithFirst(v, x.word)) || judge(v, x.word)

  // 选择题答错后的重做也按拼写算门槛：剩下必须真敲
  const canWrite = !!q && (q.kind === 'spell' || (q.kind === 'pick' && redoWrite))
  const spellNeed = canWrite && q ? needKeys(q.word, spellHasFirst) : 0
  const spellShort = canWrite && q ? stillNeed(input, q.word, spellHasFirst) : 0

  /** 抄写屏判错满 3 次才给「跳过」——出口留着，但别摆在最顺手的位置 */

  /** 句子关的块：优先意群块，老数据没有 blocks 时退回逐词 */
  const sentSegs = (q?.blocks && q.blocks.length ? q.blocks : q?.tokens) || []
  const segs = plan?.segs || []
  const curSeg = q ? segs[q.seg] : null
  /** 周测段：答错不给重选，考试只给一次机会（见下方 bad 分支） */
  const isTestSeg = curSeg?.k === 'test'

  // 开发模式把题面挂到 window：E2E 脚本否则读不到「这一题的正确答案是什么」，
  // 拼写题只能靠点字母键盘硬打。生产构建里这个分支不会执行。
  useEffect(() => {
    if (!(import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) return
    ;(window as unknown as { __qb?: { bank: QBank | null; qi: number; q: Q | null } }).__qb = { bank, qi, q }
  }, [bank, qi, q])

  /** 必做进度 */
  /**
   * 必做总数。
   *
   * 跳过纸笔段时把那几个词整条剔掉——不能只把 rec.must 压成 false 留着总数：
   * 那样必做永远停在 24/27，结算页只能一直说「再做 3 题就收工」，而那 3 题
   * 就是纸笔本身，孩子点「继续」回到的还是同一道题（2026-11-02 的无限循环）。
   * 剔掉之后是「必做 24/24，但纸笔没做 → 今天不算完成」，诚实，也能正常退出。
   */
  const mustAll = bank
    ? bank.qs.filter(x => x.must && !(paperSkip && x.kind === 'paper')).length
    : 0
  // 必做 = 做完就算（不要求做对）。
  // 要求「全做对」是死结：一个词都不会的孩子点一百遍也达不成，第二天照样从头再来。
  // 「掌握没掌握」由 S 和分数管，闸门只管「量有没有走到」。
  // 断点续做时 recs 可能来自上一份计划，必做数会超过这一份的 mustAll，
  // 显示上夹住（判定仍用原值，超额做完当然是完成）
  //
  // 必须先去重再数：答错退出、再进来续做，正在做的那道会重新判一次，
  // 同一条流水留两遍。按条数算的后果是 11-01 只做了 30 道题却显示
  // 「必做 65/65 · 完成」，而复习、纸笔、拼句三段一道都没做。
  const mustDone = Math.min(
    dedupeRecs(recs).filter(r => r.must).length,
    mustAll > 0 ? mustAll : Number.MAX_SAFE_INTEGER,
  )

  /**
   * 四选一开门倒计时。
   *
   * 不放在「进入题目」那个 effect 里：那个 effect 还负责复位一堆交互状态，
   * 混进来会让 next() 和 jumpTo() 两条路径都得跟着改。这里只认题号。
   *
   * 每 250ms 刷新一次而不是 1s：秒数要在整秒处跳，
   * 用 1s 定时器会因为 drift 出现「3、2、1 卡住」的观感问题。
   */
  useEffect(() => {
    if (q?.kind !== 'pick') { setPickLeft(0); return }
    const t0 = Date.now()
    setPickLeft(PICK_MIN_SEC)
    const iv = setInterval(() => {
      const left = PICK_MIN_SEC - Math.floor((Date.now() - t0) / 1000)
      if (left <= 0) { clearInterval(iv); setPickLeft(0) }
      else setPickLeft(left)
    }, 250)
    return () => clearInterval(iv)
  }, [qi, q?.id, q?.kind])


  useEffect(() => {
    if (!q) return
    setSel(null); setInput(''); setTries(0); setVerdict(''); setPeeked(false)
    // 差异卡只属于刚才那一遍：换题必须清掉，否则下一题一进来就摆着上一题的岔口
    setDiff(null); setDiffSeen(false)
    /*
     * 补做的那几遍（q.pen）一进来就已经被挡过两次——再乱敲一次直接记错，
     * 不重复白送那两次机会，否则「挡两次」这个门槛在补做上等于重新开了一遍。
     */
    setMashN(q.pen ? 2 : 0); setMashSkip(false)
    // 冷却只在「同一题」里有效，但换题不能把它洗掉：3 秒是按键的间隔，不是题目的属性
    setGapUntil(g => (g > Date.now() ? g : 0))
    setShowCn(false); setTaught(false); setPicked([]); setRedoWrite(false); setRedoWrong(false); setStuckSkip(false)
    qStart.current = Date.now()
    if (q.kind === 'pick' && q.options) {
      setChoiceOrder(q.options.slice())
    }
    if (q.kind === 'mean' && q.cnOptions) {
      setChoiceOrder(q.cnOptions.slice())
    }
    if (q.kind === 'sent') {
      // 句子关按意群块拼；老数据没有 blocks 的退回逐词
      const segs = q.blocks && q.blocks.length ? q.blocks : (q.tokens || [])
      setPool(q.order ? q.order.slice() : segs.map((_, i) => i))
    }
    // 听力题必须自动播：孩子没听到就选＝瞎猜。播不出来由 player 内部兜底提示
    // 这一题的播放失败标记要清掉（上一题没播出来不代表这一题也播不出来）
    audioFailRef.current = false
    if (q.kind === 'pick' || q.kind === 'flash' || q.kind === 'spell') void play(q)
    setTick(t => t + 1)
  }, [qi, q?.id])

  /*
   * 音频播不出来时 player 会往 window 上广播一个事件（加载失败 / 被拦 / 卡住不动）。
   * 这里只是接住它：这一题上报时 aud=0，后台才看得出「今天有多少题其实没声音」。
   */
  useEffect(() => {
    const onFail = () => { audioFailRef.current = true }
    window.addEventListener('eng-dict-audio-fail', onFail)
    return () => window.removeEventListener('eng-dict-audio-fail', onFail)
  }, [])

  /* ── 卡住出口（2026-12-03）──
   *
   * 30 秒没碰键盘，屏幕上出现一个出口。只对「还没答」的题开：答错之后本来就有
   * 闭卷回忆关的跳过链接，那里不用再来一个。 */
  useEffect(() => {
    if (phase !== 'run' || !q || !STUCK_KINDS.has(q.kind)) return
    stuckT0.current = Date.now()
    const iv = window.setInterval(() => {
      // 切出去了不算卡在这题上；切回来那一刻 if 立刻为真，出口直接就在屏幕上
      if (document.visibilityState !== 'visible') return
      setStuckOff(Date.now() - stuckT0.current >= STUCK_SEC * 1000)
    }, 1000)
    return () => { window.clearInterval(iv); setStuckOff(false) }
  }, [phase, qi, q?.id])

  /* ── 播放 ── */
  /**
   * 播这一题的词。
   *
   * ⚠️ 2026-12-03 改：**先用题目自带的 q.file，别按词名去查清单**。
   *
   * 原来的写法是 `playWordText(qq.word)`——把已经知道答案的东西又查了一遍：
   * 题目构建时 `q.file` 就是 `fileOf(word)` 查出来的，播放却绕回
   * `wordFileMap()`（整份 manifest 扫一遍才建得起来）。
   *
   * 于是「刚进学习、清单还没拉下来」的那几十秒里，map 是空的：
   *   · 微信 X5 回落到系统朗读，而它没有英文语音包 → 静默 → 没声音
   *   · Chrome 回落到系统朗读 → 出声，但那是合成音，尾音、重音都和真人录音不一样
   * 孩子听到的和屏幕上那个词对不上，家长报的「开始的时候单词和音频对应不上」就是它。
   * 这个类问题以前修过一次（补 234 个基础词音频），但只补了文件，
   * 播放链路里「按词名重查」这一步还在，慢网/冷启动照样会掉回朗读。
   *
   * 现在：q.file 有值就直接播；只有它真的是 null（这个词确实没录音）才走兜底。
   */
  const play = useCallback(async (qq: Q | null, slow = false) => {
    if (!qq) return
    unlockAudio()
    const rate = slow ? 0.7 : 1
    if (qq.file) {
      const { playWord } = await import('../lib/player')
      await playWord({ no: 0, word: qq.word, cn: qq.cn || '', file: qq.file }, rate)
      return
    }
    await playWordText(qq.word, rate)
  }, [])

  /* ── 判分 ── */

  /**
   * 记一题。
   * @param correct 首答是否正确
   * @param peek 是否点了「不会，看答案」
   * @param hinted 是否用过提示
   * @param choice 四选一 / 句意选择：他选的那个选项（选项文字）
   */
  const gradedQRef = useRef<Set<string>>(new Set())   // 已记过分的题 id

  /** 每一次操作都算「还在这题上」。卡住计时（STUCK_SEC）靠它重新起算 */
  const tapNow = useCallback(() => {
    stuckT0.current = Date.now()
    timer.current?.tap()
  }, [])

  /* ── 分段进出（v5）：看孩子卡在哪一段。按 seg 序号聚，切段时关上一段 ── */
  const segStats = useRef<Record<number, { enterAt: number; leaveAt: number; qN: number; rightN: number; peekN: number }>>({})
  const segCur = useRef<number>(-1)
  useEffect(() => {
    if (!q) return
    const idx = q.seg
    const m = segStats.current
    if (segCur.current >= 0 && segCur.current !== idx && m[segCur.current] && !m[segCur.current].leaveAt) {
      m[segCur.current].leaveAt = Date.now()
    }
    if (!m[idx]) m[idx] = { enterAt: Date.now(), leaveAt: 0, qN: 0, rightN: 0, peekN: 0 }
    segCur.current = idx
  }, [q])

  const grade = useCallback((correct: boolean, opts: { peek?: boolean; hinted?: boolean; input?: string; choice?: string; stuck?: boolean; mash?: boolean } = {}) => {
    if (!q) return
    tapNow()
    // 一道题只记一次。答错重做时若再记一遍，必做会变成 57/43、总作答会虚高，
    // 战报和后台统计全跟着错（实测就是这个）。
    if (gradedQRef.current.has(q.id)) return
    gradedQRef.current.add(q.id)
    const ms = EffTimer.lapMs(qStart.current)
    const fast = ms < cfg.fastMs && correct && !opts.hinted
    const rec: Rec = {
      word: q.word, qid: q.id, kind: q.kind, correct: !opts.peek && correct,
      peek: !!opts.peek, fast, hinted: !!opts.hinted, ms,
      /*
       * 他到底敲了什么（2026-11-26）。
       *
       * 这一列从上线到现在一直是空字符串：这里写死 `input: ''`，
       * 于是 answers 表 1673 条记录里没有一条存着输入内容。
       * 后果是家长后台只能看到「错了」，看不到「敲了什么」——
       * 而 11-26 那 107 道 1.9 秒的四选一，光看耗时只能猜他乱点，
       * 看得到输入才能确认他连键盘都没碰。
       */
      // 卡住跳过的选择题没有输入内容，记一句看得懂的话，后台不用靠耗时去猜
      input: opts.input || (opts.stuck ? '卡住跳过' : ''),
      seg: q.seg,
      /*
       * 乱敲判错的不算必做进度（2026-12-06，A 方案）。
       *
       * 12-05 的账：23 道错里 17 道是乱码，10 道题 3 分钟刷完，
       * 必做照样 35/35「完成」。必做数只看「做了几道」，乱敲也是一道，
       * 于是「乱敲换完成」比认真做快四倍。
       *
       * 这里把乱敲这一条的 must 压掉：他必须真写出点什么，那道题才算走到。
       * 同一道题会以「补做」的身份重排一遍（B 方案），补做那条的 must 才算。
       * 所以口径没变松也没变紧——只是把「这道题算不算做完」挪到了真写的那一遍。
       */
      must: q.must && !opts.mash,
      // ⑤ 结算页的「有污点」按它数（乱敲那几条不进必做，但必须在账上）
      mash: opts.mash || undefined,
    }
    setRecs(prev => [...prev, rec])
    const st = segStats.current[q.seg]
    if (st) {
      st.qN += 1
      if (rec.correct) st.rightN += 1
      if (rec.peek) st.peekN += 1
    }

    // v6：逐题落库。原来这条流水线一条明细都不留，孩子中途退出后
    // 家长后台只剩分段耗时，看不到「今天错了哪几个词」。
    // v8：改成入队（攒 5 条发一次）。原来一题一次 POST——晚上跨境
    // 一趟 1–9 秒，30 题就是 30 趟，手机一直在发请求还容易超时丢数据。
    // 入队是同步内存操作，答题完全不等网络。
    enqueueAnswer({
      studentId: profile.id,
      sessionId: sidRef.current,
      dayKey: day,
      word: q.word,
      cn: q.cn,
      correct: rec.correct,
      // 题型（v7）：家长后台靠它算「拼写 X% / 选义 Y%」。
      // 用 rec.kind 而不是 q.kind 是同一个值，但 rec 是这条记录的载体，
      // 万一以后 rec 单题改了类型，也不会跟落库的口径错开。
      // 重教那一道单独记 'reteach'：它不计分，混进拼写里会把正确率算歪
      // （看着答案打的那一遍，本来就是「会」的假象）。
      kind: q.reteach ? 'reteach' : rec.kind,
      seq: qiRef.current + 1,
      ms,
      attempts: 1,
      peek: !!opts.peek,
      fast,
      input: rec.input,
      /* ── 2026-12-03 补的四列 ── */
      // 属于今天计划的第几段（后台「卡在哪一段」靠它）
      seg: q.seg,
      // 四选一 / 句意选择选的是哪个选项
      choice: opts.choice,
      /*
       * 这一题的音频真播出来了没有：1 真人录音播了；0 走了系统朗读或被拦。
       * 只在自动播过的题型上记，别的题型不传。
       */
      aud: AUD_KINDS.has(q.kind) ? (audioFailRef.current ? 0 : 1) : undefined,
      // 这一条是不是「乱敲判错」：后台按它数今天乱敲了几次
      mash: opts.mash ? 1 : undefined,
      // 刚进学习场的头一下：1 接断点 / 3 开了新的一场 / 5 从头再来。只带在第一条上
      re: reRef.current || undefined,
    })
    reRef.current = RE_NONE

    // 一个词当天怎么判，三种口子：
    //  ① 首次 —— 今天还没判过这个词，按通道正常判（认得档封顶 4，产出档翻倍）
    //  ② 升级 —— 认得档判过后改用产出档考，算「首次产出判定」，正常翻倍
    //  ③ 补救 —— 首次（或升级）已经判过、答案是错的，现在做对了。按 ×1.5 补判，
    //            最多 RETRY_MAX 次，当天 S 封顶 RETRY_CAP
    //
    // ③ 是这次新加的。旧规则「同通道只判一次」把「第一遍错、后面全对」整段丢掉，
    // 实测一天里 search for 写 8 遍才对，S 仍然是 1，第二天照常到期——
    // 孩子最费力的那部分练习，系统一点都没接住。
    if (q.scored) {

      const ch: Channel = q.kind === 'spell' ? 'spell'
        : q.kind === 'paper' ? 'paper'
          : q.kind === 'sent' ? 'sent'
            : q.kind === 'mean' ? 'mean'
              : 'pick'
      const recog = ch === 'pick' || ch === 'sent' || ch === 'mean'
      const mark = gradedRef.current.get(q.word)

      // 补救只认「答对」：错上加错不再把 S 打回 1，否则一天做 8 遍全是错，
      // lapses 一次涨 8 个，词没学会先被标成钉子词。
      // 通道不限——S=1 的词今天很可能做的全是同一档（选义），
      // 只给拼写开补救等于把它们漏掉。
      const upgrade = !!mark && mark.first === 'recog' && !recog
      const first = !mark || upgrade
      /*
       * ── 2026-11-26：取消「当天补救计分」 ──
       *
       * 原来的③「补救」：首次答错、后面做对了，按 ×1.5 再判一次，S 封顶 4。
       * 当时加它的理由是「第一遍错、后面全对，系统一点没接住」。
       *
       * 现在看这个理由站不住：补救时的「对」全部发生在答案已经暴露之后——
       * 四选一答错会显示中文、再让他写一遍；拼写答错直接进闭卷回忆关。
       * 那不是回忆，是抄。
       *
       * 更糟的是它把「次日再考」这个唯一有效的复习点顶掉了：
       * S 从 1 被推到 4，due 直接推到 4 天后，明天不会考这个词；
       * 而 ss（跨天首答写对）要求「次日首答」——4 天后才回来，中间没有首答，
       * 连击永远攒不起来。这就是 11 月零个新词毕业的机制原因。
       *
       * 现在的规矩：当天的「对」只在第一次算数。答错就是答错，
       * S 归 1、明天必到；今天写的那一遍是学习，明天那一遍才是判定。
       */
      const retryOk = false

      if (first) {
        /*
         * 拼写关的错词记在**首次判定**上（v11），补救不算：
         * 第一次写不出来就是他真实的水平，后面照着提示写对了，
         * 不改变「明天纸上还得写一遍」这件事。记错题不是记分，不适用补判规则。
         */
        /*
         * 认不出也算错词（2026-11-21）。
         *
         * 原来只记「拼写错」，可家长说的乱点全发生在四选一上：
         * 选项认得个大概就点，答错也没有任何后续。一个词连选都选不对，
         * 明天更不可能写得出来——该进「必写队列」，不是就这么算了。
         * 句子段（mean/sent）的 word 是句子 id，不是词，不进词错本。
         */
        const wordLevel = ch === 'spell' || ch === 'pick' || ch === 'paper'
        if (first && wordLevel) noteSpellMiss(q.word, rec.correct)

        gradedRef.current.set(q.word, {
          first: first ? (recog ? 'recog' : 'prod') : mark!.first,
          bad: first ? !rec.correct : mark!.bad,
          retry: first ? 0 : mark!.retry + 1,
        })
        gradeOne(q.word, rec.correct, {
          // 只看首答有没有用提示。当天后续的「对」不再计分（见上），
          // 所以这里不需要再区分补救档。
          hinted: opts.hinted || !!opts.peek,
          fast: fast,
          channel: ch,
        })
      }
    }
  }, [q, cfg.fastMs, gradeOne, noteSpellMiss])

  /** 卡住了：按答错记，给出路。拼写题进闭卷回忆关（那里本来就有跳过链接） */
  const skipStuck = useCallback(() => {
    if (!q) return
    setVerdict('bad')
    if (q.kind === 'spell') {
      grade(false, { hinted: true, input })
      setInput('')
      return
    }
    grade(false, { hinted: true, stuck: true })
    // 选择题走答错流程的终点：把重选机会用完，直接给「下一个」。
    // 四选一本来是「答错必须写一遍」，这里不逼：他想不起来的是意思，不是拼写
    setTries(2)
    if (q.kind === 'pick') setStuckSkip(true)
  }, [q, grade, input])


  /** 下一题 */
  const next = useCallback(() => {
    if (!bank) return
    /*
     * 重教（2026-12-07）：离开这一屏就把 due 压到明天。
     *
     * 放在 next 里而不是各个出口里——这一屏有 4 个出口（打对、看过答案、
     * RecallGate 打完、点跳过），漏一个就等于这个词明天不到期、教了白教。
     * 幂等：反正只是写 due=明天 + rt=今天。
     */
    const cur = bank.qs[qiRef.current]
    if (cur?.reteach) noteReteach(cur.word)
    if (qi + 1 >= bank.qs.length) { setPhase('wrap'); return }
    qiRef.current = qi + 1
    setQi(i => i + 1)
  }, [bank, qi, noteReteach])

  /*
   * 答对之后为什么还要有个「下一个」按钮（2026-11-02 20:31 现场）。
   *
   * 原来答对只做一件事：藏掉所有按钮，然后 setTimeout 580ms 后自动前进。
   * 可这个定时器一失手（WebView 被切后台、系统省电、页面被回收），孩子就停在
   * 「选项全绿、一个按钮都没有」的死界面上——那张截图就是这样，他不是不会做，
   * 是没有下一步可点。
   *
   * 现在：按钮始终留着，自动前进只是锦上添花。手动点会先把待触发的定时器清掉，
   * 否则「点完按钮 + 定时器又到点」会连跳两题。
   */
  const advanceTimer = useRef<number | null>(null)
  const scheduleNext = useCallback((ms: number) => {
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current)
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = null
      next()
    }, ms)
  }, [next])
  const nextNow = useCallback(() => {
    if (advanceTimer.current) {
      window.clearTimeout(advanceTimer.current)
      advanceTimer.current = null
    }
    next()
  }, [next])

  /** 答对之后的出口：任何时候都得有一个能按的按钮 */
  const okBar = (mt = 10, tip = '') => (
    <div className="v4note ok" style={{ marginTop: mt }}>
      <b>对了 ✓</b>
      {tip && <div className="sub small" style={{ marginTop: 4 }}>{tip}</div>}
      <button className="btn" style={{ marginTop: 8 }} onClick={nextNow}>下一个 →</button>
    </div>
  )

  /* ══════════ 纸笔段：写完 → 拍照 → 逐个判 ══════════ */

  /** 本段的全部纸笔题。纸笔段是连续的，按 seg 筛就得到整段 */
  const paperQs = useMemo(() => {
    if (!bank || !q || q.kind !== 'paper') return [] as Q[]
    return bank.qs.filter(x => x.seg === q.seg)
  }, [bank, q])

  /** 判分页已经判了几个（必须有这个数才能挡住「没判完就提交」） */
  const paperDone = useMemo(
    () => paperQs.filter(x => Object.prototype.hasOwnProperty.call(paperMarks, x.word)).length,
    [paperQs, paperMarks],
  )

  /** 跳到指定题（纸笔段整段判完要一次跨过去，不能一题一题 next） */
  const jumpTo = useCallback((idx: number) => {
    if (!bank) return
    if (idx < 0 || idx >= bank.qs.length) { setPhase('wrap'); return }
    qiRef.current = idx
    setQi(idx)
  }, [bank])

  /** 换到另一段就把纸笔中间态清干净，免得上一段的照片/结论串到这一段 */
  useEffect(() => {
    if (!q || q.kind !== 'paper') return
    if (paperSegRef.current === q.seg) return
    paperSegRef.current = q.seg
    setPaperPhase('write')
    setPaperMarks({})
    setPaperOpen('')
    setPaperErr('')
    setShotPreview('')
    setShotKey('')
    shotIdRef.current = ''
    shotReqRef.current = null
  }, [q])

  /** 先把「这次考了哪些词」落服务端。不 await：网络慢也要让判分照常进行 */
  const startShot = useCallback((photoKey: string) => {
    shotReqRef.current = createShot({
      studentId: profile.id,
      dayKey: day,
      photoKey,
      segIndex: q?.seg ?? 0,
      words: paperQs.map(x => ({ word: x.word, cn: x.cn })),
    }).then(id => { shotIdRef.current = id; return id })
    return shotReqRef.current
  }, [profile.id, day, q, paperQs])

  /** 拍照：压缩 → 传 R2 → 落词表 → 进判分页 */
  const onPickPhoto = useCallback(async (file: File | null) => {
    if (!file) {
      // 点了拍照又退出来（没给相机权限时就是这样）：必须说一句，否则他以为按钮坏了
      setPaperErr('没拍到照片。再点一次「📷 拍一张」，或者用下面「从相册里选一张」。')
      return
    }
    setPaperBusy(true); setPaperErr('')
    try {
      const key = await uploadPaperPhoto(file, profile.id)
      if (!key) {
        // 纸笔是硬闸门，不能再说「先判分明日补拍」——那就等于把孩子堵在这里
        setPaperErr('照片没传上去（网络不太好）。再点一次「📷 拍一张」，一般第二次就能成。')
        return
      }
      setShotKey(key)
      try { setShotPreview(URL.createObjectURL(file)) } catch { /* 老浏览器不支持就算了 */ }
      void startShot(key)
      setPaperPhase('judge')
    } finally {
      setPaperBusy(false)
    }
  }, [profile.id, startShot])

  /**
   * 今天先不做纸笔：整段跳过去。
   *
   * 和旧版「这次不拍，直接判」的区别：
   *  · 旧版拍不拍都能判分，只是不给分 → 他两次都走这条，3 词全自评对、0 张照片。
   *  · 现在要么拍照进判分，要么整段不做。不给「判了但不作数」这条中间路——
   *    那条路既浪费他的时间，也污染数据（judged 3/3 全对，家长看着像是完成了）。
   *
   * 不写 answers、不建 shot；当天不算完成（gateCheck 的 paperSkip）。
   */
  const skipPaperSeg = useCallback(() => {
    setPaperErr('')
    setPaperSkipAsk(false)
    setShotPreview('')
    setPaperSkip(true)
    if (!bank || !q) return
    // 整段记成「处理过」，否则结算页的 leftQ 里还留着这 3 题，
    // 会给一个「继续做完剩下的 3 题」把人送回刚跳过的地方。
    for (const x of bank.qs.filter(y => y.seg === q.seg)) gradedQRef.current.add(x.id)
    const nxt = bank.qs.findIndex(x => x.seg > q.seg)
    jumpTo(nxt === -1 ? bank.qs.length : nxt)
  }, [bank, q, jumpTo])

  /**
   * 整段判完：一次写账。
   *
   * 三条口径和普通题不一样：
   *  1. fast 一律 false —— 纸笔本来就要写几十秒，按「快答」算等于白扣分
   *  2. channel='paper' 走 ×2（写的时候没看答案，是独立产出）
   *  3. 一天只判一次，不进补救池 —— 否则他能「判错→看到答案→再判对」把 S 刷上去
   */
  const submitPaper = useCallback(() => {
    if (!bank || !paperQs.length) return
    const seg = paperQs[0].seg
    const now = Date.now()
    const perMs = Math.max(800, Math.round((now - qStart.current) / Math.max(1, paperQs.length)))
    /*
     * 有没有照片，决定这一整段算不算数（v10）。
     *
     * 改之前：跳过拍照照样进判分页，判定全靠孩子自己点，还按产出档翻倍给分。
     * 2026-10-31 晚上他以 0 张照片换到 8 个词全对，纸笔段等于白送分。
     * 现在没照片：流水照记（家长能看到他判了什么），但
     *   ① 不进 word_state（不影响记忆强度和明天的题）
     *   ② must 一律 false → 必做没清空 → 今天不算完成
     */
    const hasPhoto = !!shotKey
    const newRecs: Rec[] = []
    const words: PaperShotWord[] = []

    for (const x of paperQs) {
      const ok = !!paperMarks[x.word]
      words.push({ word: x.word, cn: x.cn, ok })
      if (gradedQRef.current.has(x.id)) continue
      gradedQRef.current.add(x.id)
      newRecs.push({
        word: x.word, qid: x.id, kind: 'paper', correct: ok, peek: false, fast: false,
        hinted: false, ms: perMs, input: '', seg: x.seg, must: hasPhoto ? x.must : false,
      })
      enqueueAnswer({
        studentId: profile.id,
        sessionId: sidRef.current,
        dayKey: day,
        word: x.word,
        cn: x.cn,
        correct: ok,
        kind: 'paper',
        seq: bank.qs.indexOf(x) + 1,
        seg: x.seg,
        ms: perMs,
        attempts: 1,
        peek: false,
        fast: false,
      })
      if (hasPhoto && x.scored && !gradedRef.current.has(x.word)) {
        gradedRef.current.set(x.word, { first: 'prod', bad: !ok, retry: 0 })
        gradeOne(x.word, ok, { channel: 'paper' })
        /*
         * 纸笔是拼写错词唯一的「出口」（v11）。
         *
         * 拼错的词 S 归 1，而拼写题要 S≥4 才出——它以后再也不会进拼写关，
         * 只可能到期复习时用选择题出现。所以「写对就把它从 spellMiss 里删掉」
         * 只能挂在这里，否则这个词会被永远钉在纸笔段里，一周写七遍。
         *
         * 自评偏乐观的风险这里能认：判错的是「明天还写不写」，不是分数；
         * 而且家长端可以改判，改判打回 S 之后它照样会再进纸笔。
         */
        noteSpellMiss(x.word, ok)
      }
    }

    if (newRecs.length) {
      setRecs(p => [...p, ...newRecs])
      const st = segStats.current[seg]
      // 没照片的段不计进段统计，结算页才会显示「纸笔 0/3」而不是假装做完了
      if (st && hasPhoto) {
        st.qN += newRecs.length
        st.rightN += newRecs.filter(r => r.correct).length
      }
    }
    tapNow()

    // 回写结论。shotReq 可能还没回来（网络慢），等它一下但不阻塞跳转
    const sid = shotReqRef.current
    if (sid) {
      void sid.then(id => (id ? saveMarks(id, words) : false)).catch(() => false)
    }

    const nxt = bank.qs.findIndex(x => x.seg > seg)
    jumpTo(nxt === -1 ? bank.qs.length : nxt)
  }, [bank, paperQs, paperMarks, profile.id, day, gradeOne, noteSpellMiss, jumpTo, shotKey])


  /** 结算落库 */
  useEffect(() => {
    if (phase !== 'wrap' || !plan || !bank) return
    if (savedRef.current === day) return     // 同一天只写一次，防 effect 重入覆盖
    savedRef.current = day
    // 先算完成判定再落库：done 是「必做 + 看答案比例」的结论，不能写死 false
    //
    // perf 一律是「去过重」的那一份。同一道题被重复提交（答错退出、再进来续做）
    // 如果按条数算，gate 会被灌满：11-01 实测 30 道题 = 65 条流水 = 必做 65/65，
    // 判定「完成」，可到期复习 21 题、纸笔 6 词、拼句 4 句一道没做。
    const perf = dedupeRecs([...recs])
    const gate0 = gateCheck({
      effSec: timer.current?.snap().effSec || 0, plan,
      mustDone: perf.filter(r => r.must).length, mustTotal: mustAll,
      peekN: perf.filter(r => r.peek).length, qN: perf.length,
      paperSkip,
    })
    // 只有真做完才清断点。没做完就点「结束」看一眼的，存档必须留着——
    // 否则他每次中途退出，第二天又是从第 1 题重来，断点续做等于白做。
    if (gate0.done) clearResume(profile.id)
    /*
     * 周末：这一场做完就记一笔「已完成场次」（2026-12-12）。
     *
     * 只写 localStorage，**不动 sess state**——动了会触发 build 重跑，
     * 结算页当场被下一场的开始页顶掉，他连分数都看不到。
     * 点「下一场」时 state 才跟着走；不点就直接关页面，下次进来也从下一场开始。
     */
    if (gate0.done && plan.sessN > 1) saveSessDone(day, Math.min(plan.sessN, plan.sess + 1))
    /*
     * 当天账本只进不退：一天分两三场做完是常态（实测 83+14+107 三段），
     * 后一场若直接覆盖前一场，家长看到的题数会只有最后那一段。
     *
     * 两种「第二场」的算法不一样（2026-12-12）：
     *  · 重开**同一场**（断点丢了 / 他自己点「从头再来」）：recs 承接了前面的记录，
     *    这一份 perf 里已经含有前面那些题，取 max，不然翻倍。
     *  · 周末的**下一场**（plan.sess > 0）：recs 是全新的、数组从 0 开始，
     *    必须相加；取 max 的话第 2、3 场做了等于没记，家长看到的永远是第 1 场。
     */
    const prevLog = progRef.current.dayLog?.[day]
    const snapNow = timer.current?.snap()
    const carry = plan.sess > 0 && prevLog ? prevLog : null
    const addQ = perf.filter(r => !r.peek).length
    const addRight = perf.filter(r => !r.peek && r.correct).length
    const addPeek = perf.filter(r => r.peek).length
    const addMust = perf.filter(r => r.must).length
    const addMash = perf.filter(r => r.mash).length
    const qN = carry ? (carry.qN || 0) + addQ : Math.max(prevLog?.qN || 0, addQ)
    const rightN = carry ? (carry.rightN || 0) + addRight : Math.max(prevLog?.rightN || 0, addRight)
    const peekN = carry ? (carry.peekN || 0) + addPeek : Math.max(prevLog?.peekN || 0, addPeek)
    const mustTotal = carry ? (carry.mustTotal || 0) + mustAll : mustAll
    const mustDoneRaw = carry ? (carry.mustDone || 0) + addMust : Math.max(prevLog?.mustDone || 0, addMust)
    const log: DayLog = {
      dayKey: day,
      tier: plan.tier,
      // 时间永远是 timer 的累计值（startTimerOnce 从昨天的账起算，分场不重置）
      effSec: Math.max(prevLog?.effSec || 0, snapNow?.effSec || 0),
      idleSec: Math.max(prevLog?.idleSec || 0, snapNow?.idleSec || 0),
      mustDone: Math.min(mustTotal > 0 ? mustTotal : Infinity, mustDoneRaw),
      mustTotal,
      qN, rightN, peekN,
      done: gate0.done,
      // ⑤ 污点落库：今天乱敲了几次（后台/首页据此标「不干净」）
      mashN: carry ? (carry.mashN || 0) + addMash : Math.max(prevLog?.mashN || 0, addMash),
      segs: plan.segs.map((s, i) => ({
        k: s.k, label: s.label, min: s.min, q: s.q,
        right: perf.filter(r => r.seg === i && r.correct).length,
      })),
      segDone: [],
      // 今天出过的句子 id：明天抽句时当 recent，把它们排到队尾。
      // 用 bank.sentIds 而不是扫 recs——recs 里的 Rec 不带句子 id，
      // 而 sent/mean 两段的句子在 qbank 里已经按批记下来了。
      sentIds: bank.sentIds,
      at: Date.now(),
    }
    wrapLogRef.current = log
    saveDay(log)
    saveLive(null)

    // 战报归档（v5）：六块文本 + 结构化 payload，家长页可回看/复制
    try {
      const rd = buildReport(progRef.current, plan, perf, day, {
        effSec: log.effSec, idleSec: log.idleSec,
        done: log.done, mustDone: log.mustDone, mustTotal: log.mustTotal,
      })
      void reportOut({
        studentId: profile.id, dayKey: day,
        text: reportText(rd), payload: rd,
      }).catch(() => { /* 归档失败不影响学习 */ })
    } catch { /* 拼装失败也不拦结算 */ }

    // 上报云端（fire-and-forget）：只推今天碰过的词，不全量推 368 个
    const ws = progRef.current.wordState || {}
    // 推给服务端的词 = 本场碰过的 + 今天更早时候碰过的。
    // 原来只有本场 perf：一天分三场做，第二场做完没点结算就退出，
    // 那一场的词只改了本地状态、从来没进过 D1。实测 2026-10-31 的
    // duckling / go away / swan 就是这样「做过但库里查不到」。
    // 每个词状态带 at 时间戳，按北京日筛一遍就够了，量也就几十个。
    const touched = Array.from(new Set([
      ...perf.map(r => r.word),
      ...Object.entries(ws)
        .filter(([, s]) => s.at && bjDayKey(s.at) === day)
        .map(([w]) => w),
    ]))
    void reportDay({
      studentId: profile.id,
      dayKey: day,
      tier: log.tier,
      effSec: log.effSec, idleSec: log.idleSec,
      mustDone: log.mustDone, mustTotal: log.mustTotal,
      qN: log.qN, rightN: log.rightN, peekN: log.peekN,
      done: log.done,
      segs: log.segs,
      // v5：计划快照 + 分段进出，家长后台能回答「为什么只排这几段」「卡在哪段」
      plan: {
        tier: plan.tier, minMin: plan.minMin, maxMin: plan.maxMin, targetQ: plan.targetQ,
        dueN: plan.dueN, newN: plan.newN, perItemSec: plan.perItemSec, rampWeek: plan.rampWeek,
        segs: plan.segs.map(s => ({ k: s.k, label: s.label, min: s.min, q: s.q })),
      },
      segLogs: Object.keys(segStats.current)
        .map(Number)
        .sort((a, b) => a - b)
        .map(i => {
          const st = segStats.current[i]
          return {
            segIndex: i, k: plan.segs[i]?.k || '',
            enterAt: st.enterAt, leaveAt: st.leaveAt || Date.now(),
            qN: st.qN, rightN: st.rightN, peekN: st.peekN,
          }
        }),
      words: touched.map(w => {
        const s = ws[w]
        return s
          ? { word: w, s: s.S, due: s.due, lapses: s.lapses, streak: s.streak, master: s.master, ok: s.ok, n: s.n }
          : { word: w, s: 1, due: day, lapses: 0, streak: 0, master: 0, ok: 0, n: 0 }
      }),
    }).catch(() => { /* 后端挂了不影响本地 */ })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  /* 原 addDrill（按剩余秒数追加 drill 题）已删除：
     时间不再是完成条件，而且 extraDrill 的题 must=false，补不齐必做缺口。
     没做完就回 run 继续答原题，做完就收工。 */

  /* ── 渲染 ── */

  if (phase === 'loading') {
    return <Shell title="今天"><div className="empty">正在准备今天的题…</div></Shell>
  }

  /* 周末三场都做完：不再排题，只给收工卡 + 错词入口 */
  if (allSess) {
    const lg = progress.dayLog?.[day]
    return (
      <Shell title="今天" back>
        <div className="card pad v4wrap ok">
          <div className="v4verdict">✓ 今天三场都做完了</div>
          <div className="sub small" style={{ textAlign: 'center', marginBottom: 14 }}>
            周末分 {cfg.weekendSessions} 场 · 今天累计 {fmtSec(lg?.effSec || 0)} 有效时间
            {lg?.qN ? ` · ${lg.qN} 题` : ''}
          </div>
          <div className="v4note">
            再做题不加分了——同一个词当天答对两次，强度就不再涨。
            <b>想再加练，就写今天没写出来的那几个。</b>
          </div>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => nav('/redo')}>
            写今天的错词 ›
          </button>
          <button className="btn ghost" style={{ marginTop: 8 }} onClick={() => nav('/')}>回首页</button>
        </div>
      </Shell>
    )
  }

  if (err) {
    return (
      <Shell title="今天" back>
        <div className="card pad">
          <div style={{ fontWeight: 800, marginBottom: 6 }}>今天没有内容可排</div>
          <div className="sub small">{err}</div>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => nav('/')}>回首页</button>
        </div>
      </Shell>
    )
  }

  if (!plan || !bank) return <Shell title="今天"><div className="empty">加载中…</div></Shell>

  const minSec = plan.minMin * 60
  const mustPct = mustAll ? Math.round((mustDone / mustAll) * 100) : 100
  /*
   * 主进度按「做完多少道题」算，而且必须是去过重的数。
   *
   * 2026-11-02 实测面板显示「已做 56/47」——同一道题在刷新/续做后被重判，
   * recs 里多出 9 条重复记录。分母是 47 道题，分子却按提交条数走，超过 100%
   * 只是难看；关键是孩子会以为「做过头了」，不知道该收工还是继续。
   */
  const doneN = dedupeRecs(recs).length
  const donePct = bank?.qs.length ? Math.min(100, Math.round((doneN / bank.qs.length) * 100)) : 0

  /* 开始页 */
  if (phase === 'start') {
    return (
      <Shell title="今天" back>
        <div className="card pad">
          <div className="between" style={{ marginBottom: 4 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>
              {plan.sessN > 1 ? `第 ${plan.sess + 1} 场（共 ${plan.sessN} 场）` : '今天这一场'}
            </div>
            <div className="sub small">{plan.tierNote}</div>
          </div>
          {/* 分场先讲清楚：他看见「三场」才知道这不是一场四十道，做一场就有一次完 */}
          {plan.sessN > 1 && (
            <div className="v4note" style={{ marginTop: 8 }}>
              周末一天分 <b>{plan.sessN}</b> 场，一场约 <b>{plan.sessMin} 分钟</b>。
              这一场做完结算页会给「下一场」的按钮——三场都做完，今天才算完。
            </div>
          )}
          <div className="v4kpis">
            <div className="v4kpi">
              <div className="v">{blocks.length}</div>
              <div className="l">块（每块约 5 分钟）</div>
            </div>
            <div className="v4kpi">
              <div className="v">{plan.sessN > 1 ? plan.sessMin : plan.minMin}′</div>
              <div className="l">这一场 /{plan.sessN > 1 ? ` 共 ${plan.minMin}′` : ' 预计'}</div>
            </div>
            <div className="v4kpi">
              <div className="v">{mustAll}</div>
              <div className="l">必做题</div>
            </div>
            <div className="v4kpi">
              <div className="v">{plan.dueN}</div>
              <div className="l">到期词</div>
            </div>
          </div>

          {/* 按块列，不按段列：他要知道的是「几小块」，不是「几个段」。
              「到期复习」这种词孩子看不懂也不关心，直接写做几道题 */}
          <div className="v4segl">
            {blocks.map((b, i) => (
              <div key={i} className="v4segrow">
                <span className="v4segn">{i + 1}</span>
                <span className="v4segname">{segs.slice(b.fromSeg, b.toSeg + 1).map(x => x.label).join(' · ')}</span>
                <span className="v4segmin">{b.q} 题 · {b.min}′</span>
              </div>
            ))}
          </div>

          {plan.tier === 'settle' && (
            <div className="v4note bad">
              你有 <b>{dueTotal}</b> 个词到期，堆了不少。今天集中清 <b>{plan.dueN}</b> 个
              {plan.schoolN > 0
                ? `，另外跟课本走 ${plan.schoolN} 个新词（${unitName(schoolUnit)}，学校正在讲）`
                : '，新词先暂停'}
              {plan.dueN >= dueTotal
                ? '，一次清完。'
                : `。剩下的 ${dueTotal - plan.dueN} 个明天接着清（约 ${settleDaysLeft(dueTotal - plan.dueN, cfg)} 天走完）。`}
            </div>
          )}
          {plan.tier === 'recover' && (
            <div className="v4note">
              断了 {plan.gapDays} 天，今天先只复习，不上新词。到期的词不会消失，做完今天就够了。
            </div>
          )}

          {!!progRef.current.dayLog?.[day]?.effSec && (
            <div className="v4note ok">
              今天已经学了 <b>{fmtSec(progRef.current.dayLog[day].effSec)}</b> 有效时间，接着做就行，不用重来。
            </div>
          )}
          <div className="v4note">
            <b>这场什么时候结束？</b>必做 {mustAll} 题做完就结束（做错也算做完），
            不用凑时长——做得快就早点收工。看答案的题不超过 40%。最多 {plan.sessN > 1 ? plan.sessMin : plan.maxMin} 分钟封顶。
          </div>

          {resume ? (
            <>
              <div className="v4note ok" style={{ marginTop: 12 }}>
                {(() => {
                  // 断点文案用「块」说：前面几块已经过了，停在第几块
                  const rbi = blockIdxOfSeg(bank?.qs[resume.qi]?.seg ?? -1)
                  if (rbi <= 0) {
                    return <>上次做到第 <b>{resume.qi + 1}</b> 题（共 {bank?.qs.length || 0} 题）就退出了，接着做不用重来。</>
                  }
                  return <>前面 <b>{rbi}</b> 块已经做完了，上次停在第 <b>{rbi + 1}</b> 块的第 <b>{resume.qi + 1 - (bank?.qs.findIndex(x => x.seg === blocks[rbi].fromSeg) || 0)}</b> 题。接着做不用重来。</>
                })()}
              </div>
              <button className="btn" style={{ marginTop: 10 }} onClick={() => {
                unlockAudio()
                startTimerOnce()
                resumeRun()
              }}>
                ▶ 继续（第 {resume.qi + 1} 题）
              </button>
              {!restartAsk ? (
                <button className="btn ghost" style={{ marginTop: 8 }} onClick={() => setRestartAsk(true)}>
                  从头重新做
                </button>
              ) : (
                /* 二次确认：12-03 一晚他有两次点了这个，今天做过的题全部重判、题数翻倍 */
                <div className="v4note" style={{ marginTop: 8 }}>
                  <b>真要从第 1 题再来一遍？</b>
                  今天做过的 {resume.qi} 题分数不变，再来一遍不多记分、也不多学新词。
                  {` `}
                  <div className="row" style={{ gap: 8, marginTop: 8 }}>
                    <button className="btn ghost" style={{ flex: 1 }} onClick={() => {
                      unlockAudio()
                      startTimerOnce()
                      restartRun()
                    }}>从第 1 题再来</button>
                    <button className="btn" style={{ flex: 1.3 }} onClick={() => setRestartAsk(false)}>算了，接着做</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <button className="btn" style={{ marginTop: 14 }} onClick={() => {
              unlockAudio()
              startTimerOnce()
              setPhase('run')
            }}>
              ▶ 开始
            </button>
          )}

          {/* 期中冲刺（v13）：这五天里，主页面上留一条到冲刺页的路 */}
          {day >= EXAM_DAYS[0].date && day <= EXAM_DAYS[EXAM_DAYS.length - 1].date && !progress.dayLog?.[day]?.done && (
            <button className="btn ghost" style={{ marginTop: 10, width: '100%' }} onClick={() => nav('/midterm')}>
              📝 期中冲刺：今天的 {midtermWordsOf(day)} 个词 ›
            </button>
          )}

          {/*
            * 今天已经做完 → 摆一个「第二场」的入口（v12）。
            * 不再跑一遍全套：同一个词当天答对满 2 次后 S 就不涨了，第二遍是原地转。
            * 真正有用的是把今天没写出来的词再写一遍。
            */}
          {progress.dayLog?.[day]?.done && (
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
              {plan.sessN > 1 && plan.sess + 1 < plan.sessN ? (
                <>
                  <div className="sub small" style={{ lineHeight: 1.7 }}>
                    {plan.sess > 0
                      ? `前面 ${plan.sess} 场做完了，这一场是第 ${plan.sess + 1} 场（共 ${plan.sessN} 场）。`
                      : `第 1 场做完了，今天还有 ${plan.sessN - 1} 场。`}
                    这一场排的是新词（今天没碰过的那些），不是把上一场再做一遍。
                  </div>
                  {plan.sess === 0 && (
                    <button className="btn" style={{ marginTop: 10, width: '100%' }} onClick={goNextSess}>
                      ▶ 直接开始第 2 场（约 {plan.sessMin} 分钟）
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="sub small" style={{ lineHeight: 1.7 }}>
                    {plan.sessN > 1
                      ? `今天 ${plan.sessN} 场都做完了。想再加练，别从头再做一遍——同样的词当天已经算过分，再做一遍强度不涨。`
                      : '今天那一场已经做完了。想再加练，别从头再做一遍——同样的词当天已经算过分，再做一遍强度不涨。'}
                    <b>要练就练今天没写出来的那几个。</b>
                  </div>
                  <button className="btn ghost" style={{ marginTop: 10, width: '100%' }} onClick={() => nav('/redo')}>
                    写今天的错词 ›
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </Shell>
    )
  }

  /* 结算页 */
  if (phase === 'wrap') {
    const noPeek = recs.filter(r => !r.peek)
    const rightN = noPeek.filter(r => r.correct).length
    const score = noPeek.length ? Math.round((rightN / noPeek.length) * 100) : 0
    const peekRate = recs.length ? recs.filter(r => r.peek).length / recs.length : 0
    const gate = gateCheck({
      effSec: snap.effSec, plan, mustDone,
      mustTotal: mustAll, peekN: recs.filter(r => r.peek).length, qN: recs.length,
      paperSkip,
    })
    const wrongList = Array.from(new Set(recs.filter(r => !r.correct || r.peek).map(r => r.word)))
    /*
     * ⑤ 完成带污点（2026-12-06）。
     *
     * 乱敲那几条「不算必做」，但必做可以靠补做补满——补满了照样算完成。
     * 如果只算完成、不留痕，他得到的结论就是「乱敲三次 → 补一遍 → 完成」，
     * 惩罚只在中间耗掉几分钟。这里把这个数字摆到结算页最上面，
     * 同时写进 day_log.mashN，家长后台和首页都查得到。
     */
    const mashCnt = recs.filter(r => r.mash).length
    // 今天达标了、又正好有单元够格考 → 结算页直接给入口，不用回首页再点一次
    const gateNext = gate.done ? nextGate(progRef.current, day) : null

    /*
     * 结算页的出口（2026-11-02 20:31 现场）。
     *
     * 那天他卡在最后一道题上出不去：必做差 3、可题已经全做完了，而「继续」
     * 按钮只是 setPhase('run')——回到的还是那道已经答过的题，答对→结算→继续→
     * 原地转圈。同一条 answers 流水记了 4 遍就是转圈的痕迹。
     *
     * 现在：还有没判过的题才给「继续」，而且必须跳到那道题；一道不剩就不给按钮，
     * 直接说清楚差的是哪几个词。
     */
    const leftQ = bank.qs.filter(x => !gradedQRef.current.has(x.id))
    // 纸笔词没拍照 → rec.must 被压成 false → 必做永远差这几个。
    // 光提示没用，得让他今天就能补拍（纸还在，字也写过了）。
    const paperNoPhoto = recs.filter(r => r.kind === 'paper' && !r.must)

    /*
     * 回到纸笔第一步重新做。两条路都用它：
     *  · 老路径：判了但没拍照（rec.must 被压成 false）
     *  · 新路径：今天跳过了纸笔（paperSkip），现在想补
     */
    const redoPaper = () => {
      const ids = new Set(paperNoPhoto.map(r => r.qid).filter(Boolean) as string[])
      for (const id of ids) gradedQRef.current.delete(id)
      setRecs(prev => prev.filter(r => !(r.kind === 'paper' && !r.must)))
      // 跳过的那几个词被记成「处理过」，补做时必须放开，否则 leftQ 里看不到它们
      for (const x of bank.qs.filter(y => y.kind === 'paper')) gradedQRef.current.delete(x.id)
      setPaperSkip(false)
      setPaperSkipAsk(false)
      const idx = bank.qs.findIndex(x => x.kind === 'paper')
      // 纸笔中间态必须整段清掉，否则会直接停在「判分」那一步，照片还是空的
      paperSegRef.current = -1
      setPaperPhase('write')
      setPaperMarks({})
      setPaperOpen('')
      setPaperErr('')
      setShotPreview('')
      setShotKey('')
      shotIdRef.current = ''
      if (idx >= 0) { jumpTo(idx); setPhase('run') }
    }

    /*
     * 周末分场：这一场做完了，去下一场（2026-12-12）。
     *
     * 不重走这一场——同一个词当天答对满 2 次 S 就不涨了。下一场是**新排的**：
     * 场次 +1 之后 composeToday 会按 dueDone 扣掉今天已经写过的词，
     * 排出来的就是剩下那些没碰过的，加上这一场该有的段（周测 / 清账 / 复写）。
     *
     * 必须 clearResume：不清的话 build() 一看有断点就原样接上，
     * 点的「下一场」等于又回到这一场的第 21 题。
     */
    const sessN = plan.sessN || 1
    const nextSessNo = plan.sess + 1
    const hasNextSess = gate.done && nextSessNo < sessN
    const startNextSess = goNextSess

    return (
      <Shell title="今天" noNav>
        <div className={'card pad v4wrap' + (gate.done ? ' ok' : '')}>
          <div className="v4verdict">
            {gate.done
              ? (sessN > 1 && nextSessNo < sessN ? `✓ 第 ${plan.sess + 1} 场完成` : (mashCnt > 0 ? '✓ 做完了（有污点）' : '✓ 今天完成'))
              : '未完成'}
          </div>
          {/* 分场进度：三场做完才叫「今天」完了，一场做完只叫这一场完了 */}
          {sessN > 1 && (
            <div className="sub small" style={{ textAlign: 'center', marginBottom: 10 }}>
              周末分 {sessN} 场 · 今天第 {plan.sess + 1} 场
              {gate.done && nextSessNo >= sessN ? ' · 三场都做完了' : ''}
            </div>
          )}
          <div className="v4score">{score}<span>分</span></div>
          <div className="sub small" style={{ textAlign: 'center', marginBottom: 14 }}>
            首答对 {rightN}/{noPeek.length} 题
            {recs.filter(r => r.peek).length > 0 && ` · 看答案 ${recs.filter(r => r.peek).length} 题（不计分）`}
          </div>

          <div className="v4kpis">
            <div className="v4kpi">
              {/* 时间只报数，不再判红绿：做完了就是做完了，做得快不是错 */}
              <div className="v">{fmtSec(snap.effSec)}</div>
              <div className="l">{plan.sessN > 1 ? '今天累计' : '用时'} / 目标 {fmtSec(minSec)}</div>
            </div>
            <div className="v4kpi">
              <div className="v" style={{ color: gate.mustOk ? 'var(--ok)' : 'var(--bad)' }}>
                {mustDone}/{mustAll}
              </div>
              <div className="l">必做</div>
            </div>
            <div className="v4kpi">
              <div className="v">{fmtSec(snap.idleSec)}</div>
              <div className="l">空闲</div>
            </div>
            <div className="v4kpi">
              <div className="v">{recs.length}</div>
              <div className="l">总作答</div>
            </div>
          </div>

          {/* 「再做 N 题就收工」和下面「题已经全做完了」是同屏矛盾的两句话，
              没有可做的题时就别说「再做几题」 */}
          {!gate.done && (leftQ.length > 0 || gate.mustOk) && (
            <div className="v4note bad">
              <b>{gate.note}</b>
            </div>
          )}
          {peekRate > 0.4 && (
            <div className="v4note bad">看答案超过 40%，今天不算完成。看答案的题不计分，也不进掌握了。</div>
          )}
          {/* ⑤ 污点要写清楚是什么、代价在哪，不然「有污点」只是三个字 */}
          {mashCnt > 0 && (
            <div className="v4note bad">
              <b>今天有 {mashCnt} 次是乱敲的。</b>
              那几条不算必做，单词照样记成「没写出来」——明天开头先单独考它们。
              完成是完成，但这次带着污点，家长那边看得到。
            </div>
          )}
          {capped && (
            <div className="v4note">
              到 {plan.maxMin} 分钟封顶了，今天就收在这儿。慢慢做不会让作业变多，只会让做得快的部分被拖长。
            </div>
          )}

          {wrongList.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="sub small" style={{ marginBottom: 6 }}>今天错的 {wrongList.length} 个词（已进错词本）</div>
              <div className="v4wrongs">
                {wrongList.map(w => (
                  <span key={w} className="v4wrong" onClick={() => playWordText(w)}>{w}</span>
                ))}
              </div>
            </div>
          )}

          {/* 战报（v5）：存长图 / 复制文字。微信里 a[download] 基本失效，所以出图给他长按保存 */}
          <div className="row" style={{ gap: 8, marginTop: 14 }}>
            <button className="btn" style={{ flex: 1 }} onClick={() => {
              const wl = wrapLogRef.current
              const rd = buildReport(progRef.current, plan, recs, day, wl ? {
                effSec: wl.effSec, idleSec: wl.idleSec,
                done: wl.done, mustDone: wl.mustDone, mustTotal: wl.mustTotal,
              } : undefined)
              try { setPoster(reportImage(rd)) } catch { setPoster('') }
            }}>存长图（发微信）</button>
            <button className="btn ghost" style={{ flex: 1 }} onClick={async () => {
              const wl = wrapLogRef.current
              const rd = buildReport(progRef.current, plan, recs, day, wl ? {
                effSec: wl.effSec, idleSec: wl.idleSec,
                done: wl.done, mustDone: wl.mustDone, mustTotal: wl.mustTotal,
              } : undefined)
              const txt = reportText(rd)
              try {
                await navigator.clipboard.writeText(txt)
                setCopied('已复制，直接粘到微信')
              } catch {
                setCopied(txt)
              }
            }}>复制文字</button>
          </div>
          {poster && (
            <div style={{ marginTop: 12 }}>
              <img src={poster} alt="今日战报" style={{ width: '100%', borderRadius: 12, border: '1px solid var(--line)' }} />
              <div className="sub small" style={{ textAlign: 'center', marginTop: 6 }}>长按图片保存，发微信时选「原图」</div>
            </div>
          )}
          {copied && (
            <div className="v4note" style={{ marginTop: 10, whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{copied}</div>
          )}

          <div className="row" style={{ gap: 8, marginTop: 16 }}>
            {gate.done ? (
              <>
                {hasNextSess && (
                  <button className="btn" style={{ flex: 1.6 }} onClick={startNextSess}>
                    ▶ 第 {nextSessNo + 1} 场（还有 {sessN - nextSessNo} 场）
                  </button>
                )}
                {/*
                  * 一天里的第二场（v12）。
                  * 再跑一遍今天这一场几乎没用——同一个词当天答对满 2 次后 S 就不涨了。
                  * 还有收益的只有「今天没写出来的那几个词」，走补救通道能推到 4，
                  * 明天就不用再来一遍。假期每天下午就靠这个加量。
                  */}
                <button className="btn ghost" style={{ flex: 1 }} onClick={() => nav('/redo')}>
                  再写今天的错词
                </button>
                {gateNext && (
                  <button className="btn" style={{ flex: 1.3 }} onClick={() => nav('/gate/' + gateNext.unit)}>
                    去考{unitName(gateNext.unit)}
                  </button>
                )}
                <button className="btn" style={{ flex: 1 }} onClick={() => nav('/')}>回首页</button>
              </>
            ) : (
              <>
                {/* 必做没做完 → 跳到第一道没判过的题，别原地返回（原地返回就是死循环）。
                    以前这个按钮走 addDrill，而 extraDrill 出的题 must=false，
                    补一辈子也补不上 mustDone——「差 3 题」能挂到明天。 */}
                {!gate.mustOk && leftQ.length > 0 && (
                  <button className="btn" style={{ flex: 1.4 }} onClick={() => {
                    jumpTo(bank.qs.indexOf(leftQ[0]))
                    setPhase('run')
                  }}>
                    ▶ 继续做完剩下的 {leftQ.length} 题
                  </button>
                )}
                {(paperNoPhoto.length > 0 || paperSkip) && (
                  <button className="btn" style={{ flex: 1.2 }} onClick={redoPaper}>
                    📷 现在补做纸笔
                  </button>
                )}
                <button className="btn ghost" style={{ flex: gate.mustOk || leftQ.length === 0 ? 1 : 0.8 }} onClick={() => nav('/')}>先退出</button>
              </>
            )}
          </div>
          {!gate.done && leftQ.length === 0 && !paperSkip && (
            <div className="v4note bad" style={{ marginTop: 10 }}>
              <b>必做还差 {gate.needQ} 题，可今天的题已经全部做完了。</b>
              {paperNoPhoto.length > 0
                ? `差的是纸笔那 ${paperNoPhoto.length} 个词——它们没拍照，系统不认没照片的纸笔成绩。纸还在的话点上面「补拍」，重拍一张就算数。`
                : '这几题补不上，明天接着做；今天先收工。'}
            </div>
          )}
          {!gate.done && leftQ.length > 0 && (
            <div className="sub small" style={{ marginTop: 10, textAlign: 'center' }}>
              {paperSkip
                // 必做已经满了还写「必做题做完就完成」，和上面那句「未完成」自相矛盾
                ? '必做题做完了，就差纸笔这一项。纸还在的话，点上面「现在补做纸笔」拍一张。'
                : '必做题做完就完成，不用凑时长。今天没做完的部分，明天接着做。'}
            </div>
          )}
        </div>
      </Shell>
    )
  }

  /* ── 答题中 ── */
  return (
    <Shell title="今天" noNav right={
      // 必做做完就把按钮文字从「结束」改成「完成」——
      // 后面还排着钉子词等非必做题，孩子不知道可以收工就会一直做下去
      <button className={'iconbtn' + (mustAll > 0 && mustDone >= mustAll ? ' go' : '')} onClick={() => setPhase('wrap')} aria-label="结束">
        {mustAll > 0 && mustDone >= mustAll ? '完成 ✓' : '结束'}
      </button>
    }>
      {/*
        * 三格面板：块 / 还剩几块 / 必做。
        *
        * 2026-12-03 之前第一格是「已做 12/47」，第三格是用时。两个数对他都没用：
        * 分母越大越想走，用时只提醒他坐了多久。现在第一格只看眼前这一块。
        * 整场的进度没丢——必做那一格就是它。
        */}
      <div className="v4panel">
        <div className="v4pg">
          <div className="v4pv">{blockDone}<span>/{blockQs.length || 1}</span></div>
          <div className="v4pl">{curBlock ? `第 ${bi + 1} 块 · 共 ${blocks.length} 块` : '本块'}</div>
          <div className="v4bar"><i style={{ width: Math.min(100, Math.round((blockDone / Math.max(1, blockQs.length)) * 100)) + '%', background: 'var(--blue)' }} /></div>
        </div>
        <div className="v4pg">
          <div className="v4pv">{blocksLeft > 0 ? blocksLeft : '最后'}</div>
          <div className="v4pl">{blocksLeft > 0 ? '块还没做' : '一块，做完就收工'}</div>
        </div>
        <div className="v4pg">
          <div className="v4pv">{mustDone}<span>/{mustAll}</span></div>
          <div className="v4pl">必做</div>
          <div className="v4bar"><i style={{ width: mustPct + '%', background: mustPct >= 100 ? 'var(--ok)' : 'var(--gold)' }} /></div>
        </div>
      </div>

      {/* ② 跳过之后的 15 秒：整屏挡住，键盘按了也没用（见 MASH_COOL_SEC） */}
      {coolLeft > 0 && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(255,255,255,.96)',
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          gap: 10, padding: 28, textAlign: 'center',
        }}>
          <div style={{ fontSize: 64, fontWeight: 800, lineHeight: 1, color: 'var(--ink)' }}>{coolLeft}</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>先坐一会儿</div>
          <div className="sub small" style={{ maxWidth: 320, lineHeight: 1.8 }}>
            刚才那道题是按键盘跳过去的，所以换下一题要等 {MASH_COOL_SEC} 秒。
            乱敲换不来下一题——真想不起来就点「看答案」，慢慢写。
          </div>
        </div>
      )}

      {/* 必做做完就给出口。剩下的是钉子词/加练，不做也算完成——
          不给这句话，孩子会以为「还有题没做完」而一直做到放弃。 */}
      {mustAll > 0 && mustDone >= mustAll && doneN < bank.qs.length && (
        <div className="v4note" style={{ marginTop: 8 }}>
          <b>今天的必做已经做完了。</b>点右上角「完成 ✓」结算就行，后面 {bank.qs.length - doneN} 道加练不做也算完成。
        </div>
      )}

      {/* 卡住出口：30 秒没动才出现，答了题就不出现（见 STUCK_SEC） */}
      {stuckOff && verdict === '' && q && STUCK_KINDS.has(q.kind) && (
        <div className="v4stuck" style={{ marginTop: 8 }}>
          <button className="btn ghost" style={{ width: '100%' }} onClick={skipStuck}>
            {q.kind === 'spell' ? '想不起来 · 看一眼记住它 ›' : '想不起来 · 跳过，明天再考 ›'}
          </button>
        </div>
      )}

      {/* 段进度条 */}
      <div className="v4segs">
        {segs.map((s, i) => {
          const cur = q && q.seg === i
          const done = q ? i < q.seg : true
          return (
            <span key={i} className={'v4sd' + (done ? ' done' : '') + (cur ? ' cur' : '')}
              title={s.label}>{s.k === 'wrap' ? '结' : i + 1}</span>
          )
        })}
      </div>

      {curSeg && (
        <div className="v4seghd">
          <span>{curSeg.label}</span>
          <span className="sub small">{biIn > 0 ? `本块第 ${biIn} 题` : `${qi + 1}/${bank.qs.length}`}</span>
        </div>
      )}

      {/* 刚进新的一块：提一句，翻到下一题就没了 */}
      {blockMsg && blockMsg.qi === qi && blockMsg.text && (
        <div className="v4note ok" style={{ marginTop: 8 }}>
          <b>{blockMsg.text}</b>想歇一下可以，回来接着这儿做。
        </div>
      )}

      {/* ── 题卡 ── */}
      <div className="card pad v4q">
        {q?.kind === 'flash' && (
          /*
           * 预习卡（原「热身」）。
           *
           * 文案改了：原来写「听一遍，看一遍」，孩子不知道看它有啥用，往往一路点过去。
           * 现在明说「马上要考」——同一场里这 8 个词紧接着就考（qbank 里取的就是
           * review 段要用的同一批），先看一眼的正确率远高于裸考。
           *
           * 加音节：他的核心症状是音形对不上（小学词几乎忘光），
           * 拆成音节再配合读音，比整词死记更容易对上。
           */
          <div className="v4center">
            <div className="v4prompt">先看一眼，下面要考</div>
            <div className="v4word" onClick={() => void play(q)}>{q.word}</div>
            {/* 拆不出音节就整行不显示——phrase 类词（Mid-Autumn Festival）会原样返回，
                和上面一行字一模一样，白占一行还让人以为看错了 */}
            {syllableText(q.word) !== q.word && (
              <div className="v4syl">{syllableText(q.word)}</div>
            )}
            <div className="v4cnMini">{q.cn}</div>
            {/* 给个能按的按钮，别只写「点单词可以再听一遍」——
                他看长句慢，一个 🔊 按钮比一句提示管用 */}
            <button className="v4playmini" onClick={() => void play(q)}>🔊 再听一遍</button>
            <button className="btn" onClick={() => { tapNow(); next() }}>记住了 →</button>
          </div>
        )}

        {q?.kind === 'teach' && !q.reteach && (
          <div className="v4center">
            <div className="v4prompt">新词 · 先记住</div>
            <button className="v4play" onClick={() => void play(q)}>🔊 点我读一遍</button>
            <div className="v4word">{q.word}</div>
            <div className="v4syl">{syllableText(q.word)}</div>
            {taught && <div className="v4teachcn">{q.cn}</div>}
            {/*
              * 原来这里挂了两个按钮：「看意思」（ghost，小）+「先看意思」（主按钮，disabled）。
              * 主按钮是实心大蓝块、写着「先看意思」，可它 disabled——孩子点它没反应，
              * 得回头去找上面那个小字按钮。这正是「一顿点」的一部分：
              * 界面上最像「下一步」的那个东西，是死的。
              *
              * 现在只留一个：没展开时点它出中文，展开后点它进下一题。
              * 防泄题的规矩不变——中文仍然是点了才出来。
              */}
            <button className="btn" style={{ marginTop: 14 }}
              onClick={() => {
                tapNow()
                if (!taught) { setTaught(true); return }
                next()
              }}>
              {taught ? '记住了，下一个' : '先看意思'}
            </button>
          </div>
        )}

        {/*
          ── 重教卡（2026-12-07）──
          这个卡不判分、不算必做，作用是「先建立词形」——原来这一步是缺的。

          为什么必须显示整词：这些词（stay in 错 21/37、such 20/37、die 5/5）
          在「只给中文 + 首字母」的条件下已经失败过 8 次以上，再考一次只会再失败一次。
          有效的顺序是先看清形（含音节），再遮住回忆，隔天才判。

          防泄题没有让步：这一屏看完就收起来，下一屏是**遮住**打的。
          摆着答案让他抄那种事，仍然一次都不做。
        */}
        {q?.kind === 'teach' && q.reteach && (
          <div className="v4center">
            <div className="v4prompt">这个词还没记住 · 先看清楚</div>
            <button className="v4play" onClick={() => void play(q)}>🔊 点我读一遍</button>
            <div className="v4word" onClick={() => void play(q)}>{q.word}</div>
            {syllableText(q.word) !== q.word && (
              <div className="v4syl">{syllableText(q.word)}</div>
            )}
            <div className="v4teachcn">{q.cn}</div>
            <div className="v4note" style={{ marginTop: 12 }}>
              这个词已经写错过很多次，今天先不考你：
              看一眼词形、跟着读两遍，下一屏遮住凭记忆打。
              打错不要紧——<b>明天才真考</b>。
            </div>
            <button className="btn" style={{ marginTop: 14 }} onClick={() => { tapNow(); next() }}>
              看好了，遮住打一遍 →
            </button>
          </div>
        )}

        {q?.kind === 'pick' && (
          <div>
            <div className="v4prompt" style={{ textAlign: 'center' }}>听发音，选意思</div>
            <button className="v4play" onClick={() => void play(q)}>🔊 再听一遍</button>
            {/*
              进入重做态就收起选项：四个选项里摆着正确答案，
              留着让他写等于开卷默写（防泄题是硬约束）。
            */}
            {!redoWrite && (
              <>
                {pickLeft > 0 && (
                  <div className="sub small" style={{ textAlign: 'center', margin: '10px 0' }}>
                    听完再选（{pickLeft}）
                  </div>
                )}
                <div className="v4opts">
                  {choiceOrder.map(o => (
                    <button key={o.key}
                      className={'v4opt' + (sel === o.key ? ' sel' : '')
                        + (verdict && sel === o.key ? (verdict === 'ok' ? ' ok' : ' bad') : '')}
                      disabled={!!verdict || pickLeft > 0}
                      onClick={() => { if (!verdict && pickLeft <= 0) { tapNow(); setSel(o.key) } }}>
                      {o.text}
                    </button>
                  ))}
                </div>
              </>
            )}
            {!verdict && (
              <button className="btn" style={{ marginTop: 14 }} disabled={!sel}
                onClick={() => {
                  const ok = sel === q.answerKey
                  setVerdict(ok ? 'ok' : 'bad')
                  grade(ok, { hinted: tries > 0, choice: choiceOrder.find(o => o.key === sel)?.text })
                  if (ok) {
                    scheduleNext(520)
                  } else {
                    setTries(t => t + 1)
                  }
                }}>
                {sel ? '确定' : '先选一个'}
              </button>
            )}
            {verdict === 'ok' && okBar(10, redoWrite ? '这一遍只是记住它，明天开场第一件事考这个词' : '')}
            {verdict === 'bad' && (
              <div className="v4note bad" style={{ marginTop: 12 }}>
                {peeked ? <>看过了：<b>{q.cn}</b>。</> : <>这个不对。<b>{q.cn}</b> 才是它的意思。</>}
                {peeked || stuckSkip ? (
                  // 看答案的题已扣分母、S 归 1、进错词本，没必要再重做一遍——
                  // 让他重做只会变成「照着答案点一遍」，纯浪费时间
                  <button className="btn" style={{ marginTop: 10 }} onClick={() => next()}>下一个 →</button>
                ) : isTestSeg ? (
                  /*
                   * 周测不给重选。
                   *
                   * 「答错 → 立刻看到正确答案 → 重新选到对」在这一段等于白送：
                   * 11-01 实测 26 个词点了 45 次，平均 1.7 次/词，右侧面板全绿，
                   * 可 26 个词 S 一个都没上 2，第二天照样全部到期。
                   * 考试就是一次机会，错就错，明天复习段再捞。
                   */
                  <button className="btn" style={{ marginTop: 10 }} onClick={() => next()}>下一个 →（周测只给一次机会）</button>
                ) : (
                  /**
                   * 答错必须写出来（2026-11-21）。
                   *
                   * 原来的「重新选」是假动作：选项打乱再选一遍，靠排除法和位置记忆
                   * 就能过，而且四个选项里一直摆着正确答案。家长说的「一顿乱点」就是它。
                   * 现在四选一降级成教具——选对了是运气还是认得都无妨，
                   * 选错了必须把词拼出来，拼对才放行。写不出来再走闭卷回忆关。
                   */
                  redoWrite ? (
                    <div style={{ marginTop: 10 }}>
                      <div className="v4hint" style={{ textAlign: 'center' }}>
                        {spellHint(q.word).hint}
                        <span className="sub small"> · {spellHint(q.word).len} 个字母</span>
                      </div>
                      <input className="v4input" value={input} readOnly inputMode="none"
                        onChange={e => setInput(e.target.value)} placeholder="写出来才算过" />
                      <LetterKeyboard
                        onKey={ch => { tapNow(); setInput(v => v + ch) }}
                        onBackspace={() => setInput(v => v.slice(0, -1))}
                        onSubmit={() => {
                          if (spellShort > 0) return
                          if (judgeSpell(input, q)) {
                            // 写对了才是这一题的真结论：给一句「对了 ✓」再走，
                            // 别静默跳到下一题——他会不确定自己刚才算不算过
                            setVerdict('ok'); setInput(''); scheduleNext(760); return
                          }
                          // 写错：给答案，然后闭卷回忆（看 5 秒 → 遮住 → 凭记忆打）
                          setRedoWrong(true); setInput('')
                        }}
                        goOff={spellShort > 0}
                      />
                      {spellShort > 0 && (
                        <div className="sub small" style={{ marginTop: 8, textAlign: 'center' }}>
                          还差 {spellShort} 个字母（一共 {spellHint(q.word).len} 个）
                        </div>
                      )}
                    </div>
                  ) : (
                    <button className="btn" style={{ marginTop: 10 }} onClick={() => setRedoWrite(true)}>
                      写一遍记住它，明天开场考 →
                    </button>
                  )
                )}
                {redoWrite && redoWrong && (
                  <RecallGate
                    answer={q.word}
                    len={spellHint(q.word).len}
                    check={v => judgeSpell(v, q)}
                    skipText="跳过这个词，明天再考它 ›"
                    onDone={() => next()}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {q?.kind === 'spell' && (
          <div>
            <div className="v4prompt" style={{ textAlign: 'center' }}>
              {/*
                重教那一屏：词形刚在上一条看过，这里不再给「看中文」按钮——
                按钮本身会把注意力从「回忆词形」拉到「确认意思」上。
                中文已经给过一次了（教学卡上），这一屏只做一件事：遮住打出来。
              */}
              {q.reteach
                ? (showCn ? q.cn : '刚才看过这个词 · 遮住凭记忆打一遍')
                : (showCn ? q.cn : (
                  <button className="btn ghost" onClick={() => { tapNow(); setShowCn(true) }}>
                    点这里看中文
                  </button>
                ))}
            </div>
            <button className="v4play" onClick={() => void play(q)}>🔊 再听一遍</button>
            <div className="v4hint">{q.hint}<span className="sub small"> · {q.len} 个字母</span></div>
            <input className="v4input" value={input} readOnly inputMode="none"
              onChange={e => setInput(e.target.value)}
              placeholder="在这里拼出来" />
            {verdict === '' && (
              <LetterKeyboard
                onKey={ch => { tapNow(); setInput(v => v + ch) }}
                onBackspace={() => setInput(v => v.slice(0, -1))}
                onSubmit={() => {
                  // 敲不够长度不给判——这是这一屏唯一的门槛，灰着的 ✓ 是它唯一的说明
                  if (spellShort > 0) return
                  // ②③ 冷却中：键盘照敲，但交不上去。计时归零自己就通了，没有死锁
                  if (gapLeft > 0 || coolLeft > 0) return
                  /*
                   * 首答乱敲不判、也不给看答案（2026-11-27）。
                   *
                   * 11-27 的 13 道拼写里有 8 道首答是 uuuuu / hnnjn / jjjjjk / pppppp，
                   * 2–4 秒交卷。判错就把答案摆出来了，而这正是他要的：
                   * 敲一串废字母换答案，再照着抄一遍。真正的首答被顶掉了。
                   *
                   * 只在「还没看过答案」时拦（tries === 0）：看过答案之后的输入
                   * 是抄写和回忆，不是首答，拦它没有意义。
                   */
                  if (tries === 0 && isMash(input, q.word, EffTimer.lapMs(qStart.current))) {
                    /*
                     * A+B 方案（2026-12-06，家长定的）。
                     *
                     * 11-27 挡回两次、12-03 第三次记错跳题——都没治住：
                     * 他只把「乱敲三次换一题」当成节奏，10 道题 3 分钟照样过完。
                     * 断了「乱敲→看答案」，又长出了「乱敲→下一题→完成」。
                     *
                     * 现在的规则：
                     *  · 第 1 次：挡回去，直接说这是按键不是拼写；
                     *  · 第 2 次：再挡，同时把中文打开——他得有线索才写得下去；
                     *  · 第 3 次：记为错，但**这一条不算必做**（A），
                     *    并且**不跳到下一题**（B）：这题以「补做」身份重排一遍，
                     *    同一道题、同一个位置重来（见下面的 clone）。
                     *    再乱敲一次立刻再记错再重排，直到补满 MASH_PEN_MAX 遍。
                     *
                     * 为什么是「重排」而不是「留在原题」：一道题只记一次分（gradedQRef），
                     * 留在原题再写也记不进去了，必做会永远差一道——那是死锁。
                     * 换一个 id 重排，屏幕上题面一模一样，但能重新判、也能补上必做。
                     *
                     * 出口：补满 3 遍还在乱敲 → 记错跳过（不给答案），认输比卡死好。
                     * 想不出来随时可以点「不会，看答案」或等 30 秒出口。
                     */
                    const act = mashAct(mashN, q.pen || 0)
                    if (act === 'block' || act === 'block-cn') {
                      setMashN(n => n + 1)
                      setInput('')
                      // ③ 隔 3 秒才准再交：不然「1 秒连敲三串」就能把三次判定刷完
                      setGapUntil(Date.now() + MASH_GAP_SEC * 1000)
                      setNowMs(Date.now())
                      // 第二次挡住时把中文打开：只给首字母和长度他还是写不出来
                      if (act === 'block-cn') setShowCn(true)
                      return
                    }
                    // 后面两条路都先记这一条错，并且这一条不算必做（A）
                    grade(false, { input, mash: true })
                    setInput('')
                    // ③ 重排出来的那道「补做」也一样要隔 3 秒，否则补做屏能被连敲刷过去
                    setGapUntil(Date.now() + MASH_GAP_SEC * 1000)
                    setNowMs(Date.now())
                    if (act === 'again' && bank) {
                      const pen = (q.pen || 0) + 1
                      const clone: Q = { ...q, id: `${q.id}p${pen}`, pen, must: q.must }
                      /*
                       * 插在当前题后面、并且直接跳过去：视觉上是「这一题重来一遍」，
                       * 不是「跳过一题」。segStart 里排在后面的段整体后移一格，
                       * 否则 drill 段取词会从错的位置开始。
                       */
                      setBank({
                        ...bank,
                        qs: [...bank.qs.slice(0, qi + 1), clone, ...bank.qs.slice(qi + 1)],
                        segStart: bank.segStart.map(s => (s > qi ? s + 1 : s)),
                      })
                      qiRef.current = qi + 1
                      setQi(qi + 1)
                    } else {
                      // 补满了还在乱敲：记错跳过，不给答案（认输好过卡死）
                      setMashSkip(true)
                      /*
                       * ② 跳过之后先坐 15 秒。
                       *
                       * 12-05 的那 10 道「乱敲换完成」，平均每道 18 秒；跳过去几乎没有代价。
                       * 现在跳一道要等 15 秒，且这一把越过题目重算——他要么真写，要么干坐。
                       * 时刻写进 localStorage：刷新、退出去再进来都洗不掉。
                       */
                      const until = Date.now() + MASH_COOL_SEC * 1000
                      setCoolUntil(until)
                      setNowMs(Date.now())
                      try { localStorage.setItem('ed_cool_until', String(until)) } catch { /* 隐私模式 */ }
                      scheduleNext(2400)
                    }
                    return
                  }
                  const ok = judgeSpell(input, q)
                  setVerdict(ok ? 'ok' : 'bad')
                  grade(ok, { hinted: showCn || tries > 0, input })
                  /*
                   * 答错先把「第一个岔口」算出来——必须在 setInput('') 之前，
                   * 清空之后他写的东西就没了，算不出差异。
                   * 一个字都没写（直接点交卷/看答案）就不用这一屏，直接走回忆关。
                   */
                  if (!ok) {
                    const d = letterDiff(input, q.word)
                    setDiff(d)
                    setDiffSeen(!d)
                  }
                  setInput('')
                  if (ok) scheduleNext(420)
                  else setTries(t => t + 1)
                }}
                goOff={spellShort > 0}
              />
            )}
            {verdict === '' && spellShort > 0 && (
              <div className="sub small" style={{ marginTop: 8, textAlign: 'center' }}>
                还差 {spellShort} 个字母才交得上去（一共 {spellNeed} 个）
              </div>
            )}
            {/*
              被挡回来必须有话说：屏幕不解释，他只会以为键盘坏了，再敲一串更快的。
              第二句给的是「接下来做什么」，不是「你错了」——这时候还没判对错。
            */}
            {mashSkip && (
              <div className="v4note" style={{ marginTop: 8 }}>
                <b>这一题先跳过。</b>补了三遍还在按键，再堆题也没用——明天单独考它。
                想不起来就照着读音写一个，写错不要紧，别按键盘。
              </div>
            )}
            {/*
              补做的那几遍要说明白「为什么这题又出现了」。
              不解释的话他只会以为程序出错、自己刚才那遍白做了，情绪比对错更影响继续做。
            */}
            {verdict === '' && !!q.pen && (
              <div className="v4note" style={{ marginTop: 8 }}>
                <b>这一题重来一遍（第 {q.pen} 遍）。</b>
                刚才那几下是按键，不是拼写，不算做完。首字母已经给在上面了，
                一共 {q.len} 个字母——先照读音把开头和结尾写出来，中间想不起来就空着。
              </div>
            )}
            {verdict === '' && mashN > 0 && (
              <div className="v4note" style={{ marginTop: 8 }}>
                <b>这不是在拼，是在按键。</b>
                {mashN === 1
                  ? '整词在心里念一遍，再一个字母一个字母写。'
                  : '照着读音把开头和结尾先写出来，中间想不起来就先空着。'}
              </div>
            )}
            {/* ③ 隔 3 秒：✓ 按了没反应，必须说清是在等，不然他以为键盘坏了 */}
            {verdict === '' && gapLeft > 0 && (
              <div className="v4note bad" style={{ marginTop: 8 }}>
                <b>先想 {gapLeft} 秒再交。</b>
                刚被挡回来那一下不算数——连着敲不算在拼。
              </div>
            )}
            {verdict === 'ok' && okBar()}
            {verdict === 'bad' && peeked && (
              <div className="v4note bad" style={{ marginTop: 10 }}>
                看过了：<b className="v4ans">{q.word}</b>
                <div className="sub small" style={{ marginTop: 4 }}>{q.cn}</div>
                <button className="btn" style={{ marginTop: 10 }} onClick={() => next()}>下一个 →</button>
              </div>
            )}
            {/*
              答错之后不再「把答案摆在眼前让他照着抄」。
              11-11 的 brightly 一晚上考了三遍，中间抄过，第三遍还是错——
              眼睛盯着答案描，描完只记得词长什么样。
              改成看 5 秒 → 遮住 → 凭记忆打，打得出来才放行（和冲刺页同一套）。

              2026-12-09 再往前一步：闭卷之前先给「岔口」。
              `here` 连续两天写成 `hend`，同一个错字被记了两遍——
              直接摆整词，他处理的是「这词长这样」，不是「我哪里不一样」。
              现在只说到第一个岔开的位置，后面的字母遮住，够他改又不送整词。
            */}
            {verdict === 'bad' && !peeked && !diffSeen && diff && (() => {
              const total = lettersOf(q.word).length
              const tail = Math.max(0, total - diff.okPrefix.length - (diff.want ? 1 : 0))
              return (
                <div className="v4note bad" style={{ marginTop: 10 }}>
                  <div>你写成了 <b className="v4ans">{diff.typed}</b></div>
                  <div className="v4drow">
                    {Array.from(diff.okPrefix).map((c, i) => (
                      <span key={'p' + i} className="v4dch">{c}</span>
                    ))}
                    {diff.want && <span className="v4dch want">{diff.want}</span>}
                    {Array.from({ length: tail }).map((_, i) => (
                      <span key={'t' + i} className="v4dch dot">·</span>
                    ))}
                  </div>
                  <div style={{ marginTop: 6 }}>{diffText(diff)}</div>
                  <div className="sub small" style={{ marginTop: 4 }}>
                    前面那些字母是你自己写对的，后面照样自己写——这一遍打对了才放行。
                  </div>
                  <button className="btn" style={{ marginTop: 10 }} onClick={() => setDiffSeen(true)}>
                    差在这，再打一遍 ›
                  </button>
                </div>
              )
            })()}
            {verdict === 'bad' && !peeked && (diffSeen || !diff) && (
              <RecallGate
                answer={q.word}
                len={q.len ?? lettersOf(q.word).length}
                check={v => judgeSpell(v, q)}
                skipText="跳过这个词，明天再考它 ›"
                onDone={() => next()}
              />
            )}
          </div>
        )}

        {q?.kind === 'mean' && q.cnOptions && (
          <div>
            <div className="v4prompt" style={{ textAlign: 'center' }}>这句英文是什么意思</div>
            <div className="v4meanen">{q.en}</div>
            <div className="v4opts">
              {choiceOrder.map(o => (
                <button key={o.key}
                  className={'v4opt' + (sel === o.key ? ' sel' : '')
                    + (verdict && sel === o.key ? (verdict === 'ok' ? ' ok' : ' bad') : '')}
                  disabled={!!verdict}
                  onClick={() => { if (!verdict) { tapNow(); setSel(o.key) } }}>
                  {o.text}
                </button>
              ))}
            </div>
            {!verdict && (
              <button className="btn" style={{ marginTop: 14 }} disabled={!sel}
                onClick={() => {
                  const ok = sel === q.cnKey
                  setVerdict(ok ? 'ok' : 'bad')
                  grade(ok, { hinted: tries > 0, choice: choiceOrder.find(o => o.key === sel)?.text })
                  if (ok) scheduleNext(520)
                  else setTries(t => t + 1)
                }}>
                {sel ? '确定' : '先选一个'}
              </button>
            )}
            {verdict === 'ok' && okBar()}
            {verdict === 'bad' && (
              <div className="v4note bad" style={{ marginTop: 12 }}>
                {peeked ? <>看过了：<b>{q.cn}</b></> : <>这句是：<b>{q.cn}</b></>}
                {peeked || tries >= 2 ? (
                  <button className="btn" style={{ marginTop: 10 }} onClick={() => next()}>下一个 →</button>
                ) : (
                  <button className="btn ghost" style={{ marginTop: 8 }}
                    onClick={() => {
                      setChoiceOrder(o => [...o].sort(() => Math.random() - 0.5))
                      setSel(null); setVerdict('')
                    }}>
                    重新选
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {q?.kind === 'sent' && (
          <div>
            <div className="v4prompt" style={{ textAlign: 'center' }}>把这个句子拼出来</div>
            <div className="v4sentcn">{q.cn}</div>
            <div className="v4slot">
              {picked.map((p, i) => (
                <button key={p.idx} className="v4tok on"
                  onClick={() => {
                    tapNow()
                    setPicked(x => x.filter((_, j) => j !== i))
                    setPool(x => [...x, p.idx])
                  }}>{p.text}</button>
              ))}
              {!picked.length && <span className="sub small">按顺序点下面的意群块</span>}
            </div>
            <div className="v4toks">
              {pool.map(idx => (
                <button key={idx} className="v4tok"
                  onClick={() => {
                    tapNow()
                    setPicked(p => [...p, { idx, text: sentSegs[idx] }])
                    setPool(p => p.filter(x => x !== idx))
                  }}>{sentSegs[idx]}</button>
              ))}
            </div>
            {verdict === '' ? (
              <button className="btn" style={{ marginTop: 12 }} disabled={pool.some(x => x >= 0)}
                onClick={() => {
                  const ok = judgeSentence(picked.map(x => x.text), sentSegs)
                  setVerdict(ok ? 'ok' : 'bad')
                  grade(ok, { hinted: tries > 0 })
                  if (ok) scheduleNext(500)
                  else setTries(t => t + 1)
                }}>
                {pool.some(x => x >= 0) ? '还有词块没用完' : '确定'}
              </button>
            ) : verdict === 'bad' ? (
              <div className="v4note bad" style={{ marginTop: 10 }}>
                正确句子：<b>{q.en}</b>
                {q.tip && <div className="sub small" style={{ marginTop: 4 }}>{q.tip}</div>}
                {peeked || tries >= 2 ? (
                  // 拼两次还不对就放行——句子是 5-8 个词块，卡在这里最容易让人摔手机
                  <button className="btn" style={{ marginTop: 8 }} onClick={() => next()}>下一个 →</button>
                ) : (
                  <button className="btn ghost" style={{ marginTop: 8 }}
                    onClick={() => { setPicked([]); setPool(q.order ? q.order.slice() : sentSegs.map((_, i) => i)); setVerdict('') }}>
                    再拼一次
                  </button>
                )}
              </div>
            ) : (
              <div className="v4note ok" style={{ marginTop: 10 }}>
                拼对了。{q.tip}
                <button className="btn" style={{ marginTop: 8 }} onClick={nextNow}>下一个 →</button>
              </div>
            )}
          </div>
        )}

        {q?.kind === 'paper' && (
          <div>
            {/* ── 第一步：一口气写完 ── */}
            {paperPhase === 'write' && (
              <>
                <div className="v4prompt" style={{ textAlign: 'center' }}>在听写本上按题号写</div>
                <div className="sub small" style={{ textAlign: 'center', marginTop: 4 }}>
                  一共 {paperQs.length} 个。一个一个点着听，全写完了再去拍照
                </div>
                <div className="v4papers">
                  {paperQs.map((x, i) => (
                    <div className="v4paperrow write" key={x.id}>
                      <span className="v4paperno">{i + 1}</span>
                      <span className="v4papercn">{x.cn}</span>
                      <button className="v4papersnd" onClick={() => void play(x)} aria-label="听发音">🔊</button>
                    </div>
                  ))}
                </div>
                <button className="btn" style={{ marginTop: 16, width: '100%' }}
                  onClick={() => { tapNow(); setPaperPhase('photo') }}>
                  写完了，去拍照 →
                </button>
              </>
            )}

            {/* ── 第二步：拍照。拍完就不能改了，这是唯一的对账凭证 ── */}
            {paperPhase === 'photo' && (
              <>
                <div className="v4prompt" style={{ textAlign: 'center' }}>把本子摊平，拍一张</div>
                <div className="sub small" style={{ textAlign: 'center', marginTop: 4, lineHeight: 1.7 }}>
                  整页拍进去，别歪、别逆光<br />
                  <b>拍了才给你看答案</b>，所以先拍
                </div>
                {shotPreview && (
                  <img src={shotPreview} alt="刚拍的听写本" className="v4shot"
                    onClick={() => setShotBig(true)} />
                )}
                {/* 断点恢复回来时本地预览已经没了，但 R2 上的照片还在 */}
                {!shotPreview && shotKey && (
                  <img src={photoUrl(shotKey, profile.id)} alt="这次拍的听写本" className="v4shot"
                    onClick={() => setShotBig(true)} />
                )}
                <label className={'btn' + (paperBusy ? ' ghost' : '')}
                  style={{ marginTop: 14, width: '100%', display: 'block', textAlign: 'center' }}>
                  {paperBusy ? '正在上传…' : shotPreview ? '重拍一张' : '📷 拍一张'}
                  <input type="file" accept="image/*" capture="environment"
                    style={{ display: 'none' }} disabled={paperBusy}
                    onChange={e => {
                      const f = e.target.files && e.target.files[0]
                      e.currentTarget.value = ''
                      void onPickPhoto(f || null)
                    }} />
                </label>
                {/*
                 * 从相册选：安卓/微信里 capture 有时不弹相机、直接给相册，
                 * 也有孩子习惯先拍了放着再挑。给他第二条路，别让「拍不了」变成死路。
                 */}
                <label className="btn ghost"
                  style={{ marginTop: 8, width: '100%', display: 'block', textAlign: 'center' }}>
                  从相册里选一张
                  <input type="file" accept="image/*"
                    style={{ display: 'none' }} disabled={paperBusy}
                    onChange={e => {
                      const f = e.target.files && e.target.files[0]
                      e.currentTarget.value = ''
                      void onPickPhoto(f || null)
                    }} />
                </label>
                {paperErr && <div className="v4note bad" style={{ marginTop: 10 }}>{paperErr}</div>}
                {!paperSkipAsk ? (
                  <button className="btn ghost"
                    style={{ marginTop: 10, width: '100%', fontSize: 12, opacity: .55 }}
                    onClick={() => setPaperSkipAsk(true)} disabled={paperBusy}>
                    今天不做了（今天不算完成）
                  </button>
                ) : (
                  <div className="v4note bad" style={{ marginTop: 10 }}>
                    <b>不拍的话，这 {paperQs.length} 个词今天白写</b>，明天还得重写一遍，今天也不算完成。
                    <div className="row" style={{ gap: 8, marginTop: 10 }}>
                      <button className="btn" style={{ flex: 1.3 }} onClick={() => setPaperSkipAsk(false)}>
                        还是拍一下
                      </button>
                      <button className="btn ghost" style={{ flex: 1 }} onClick={skipPaperSeg}>
                        确定今天不做
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* ── 第三步：对着纸逐个判。答案默认收着，点开一个判一个 ── */}
            {paperPhase === 'judge' && (
              <>
                <div className="v4prompt" style={{ textAlign: 'center' }}>
                  对着本子看，第 {paperDone}/{paperQs.length} 个已判
                </div>
                {/*
                 * 照片钉在判分页顶上，点一下放大。
                 * 这不是「家长在看你」——是他拿不准某个词怎么拼的时候，能放大看自己
                 * 到底写了什么。照片对他有用，他才愿意拍（2026-11-02 两次 0 张照片，
                 * 根子在于拍照对他只有麻烦、没有好处）。
                 */}
                {(shotPreview || shotKey) && (
                  <button className="v4shotbar" onClick={() => setShotBig(true)}>
                    <img src={shotPreview || photoUrl(shotKey, profile.id)} alt="你写的这张纸" />
                    <span>你拍的那张纸</span>
                    <b>点开放大 ›</b>
                  </button>
                )}
                {/* 老存档兜底：v10 之前「不拍直接判」留下的状态，不会再产生 */}
                {!shotKey && (
                  <div className="v4paperwarn">
                    这次没拍照，这几个词不算成绩，今天也不算完成。
                  </div>
                )}
                <div className="v4papers" style={{ marginTop: 10 }}>
                  {paperQs.map((x, i) => {
                    const has = Object.prototype.hasOwnProperty.call(paperMarks, x.word)
                    const open = paperOpen === x.word
                    const hint = open ? readHintOf(x.word) : null
                    return (
                      <div className={'v4paperrow judge' + (has ? (paperMarks[x.word] ? ' ok' : ' bad') : '')} key={x.id}>
                        <div className="v4paperline">
                          <span className="v4paperno">{i + 1}</span>
                          <span className="v4papercn">{x.cn}</span>
                          {has && <b className="v4papermark">{paperMarks[x.word] ? '✓' : '✗'}</b>}
                        </div>
                        {!open && (
                          <button className="v4paperbtn" onClick={() => setPaperOpen(x.word)}>
                            {has ? '再看答案' : '看答案'}
                          </button>
                        )}
                        {open && hint && (
                          <div className="v4paperans">
                            <b className="v4ans">{x.word}</b>
                            <div className="sub small" style={{ marginTop: 4 }}>
                              读作 {hint.syll}
                            </div>
                            {hint.hits.map(h => (
                              <div className="sub small" key={h.chunk}>
                                <b>{h.chunk}</b> → {h.sound}　{h.hint}
                              </div>
                            ))}
                            <div className="row" style={{ gap: 8, marginTop: 10 }}>
                              <button className="btn" style={{ flex: 1 }}
                                onClick={() => {
                                  tapNow()
                                  setPaperMarks(m => ({ ...m, [x.word]: true }))
                                  setPaperOpen('')
                                }}>写对了</button>
                              <button className="btn ghost" style={{ flex: 1 }}
                                onClick={() => {
                                  tapNow()
                                  setPaperMarks(m => ({ ...m, [x.word]: false }))
                                  setPaperOpen('')
                                }}>写错了</button>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
                <button className="btn" style={{ marginTop: 16, width: '100%' }}
                  disabled={paperDone < paperQs.length}
                  onClick={submitPaper}>
                  {paperDone < paperQs.length ? `还有 ${paperQs.length - paperDone} 个没判` : '提交判分'}
                </button>
              </>
            )}

            {/* 大图：判分时拿不准就放大看自己写的字 */}
            {shotBig && (
              <div className="shotbig" onClick={() => setShotBig(false)}>
                <img src={shotPreview || photoUrl(shotKey, profile.id)} alt="听写本大图" />
                <div className="shotbigtip">点一下关掉</div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 不会就看答案：扣分母、进错词本、S 归 1 */}
      {q && q.kind !== 'flash' && q.kind !== 'teach' && q.kind !== 'paper' && !verdict && (
        <button className="v4peek" onClick={() => {
          setPeeked(true)
          grade(false, { peek: true })
          setVerdict('bad')
          setTries(t => t + 1)
        }}>
          不会，看答案（不计分）
        </button>
      )}
    </Shell>
  )
}
