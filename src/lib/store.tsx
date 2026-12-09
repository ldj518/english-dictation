import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react'
import type { Progress, SessionResult, AnswerRecord, Track, Profile } from '../types'
import {
  load, save, defaultProgress, addWrong, advanceWrong, checkIn, judge, todayStr,
  loadProfiles, saveProfiles, activeProfileId, setActiveProfileId, reset as resetProgress,
  setDeviceOwner, hasLearningData, purgeTestData, logWrong, migrateV4,
} from './storage'
import { gradeWord, newState, type WordState, type Channel } from './memory'
import type { DayLog, LiveSession, TestRun } from '../types'
import type { TestItem } from './gate'
import { migrateStudyCfg, DEFAULT_CFG, type StudyConfig } from './plan'

/** 旧版学习参数作废（cfgRev 对不上就丢掉），保证新默认值真的生效 */
function withCfgRev(p: Progress): Progress {
  const sc = migrateStudyCfg(p.studyCfg)
  return sc === p.studyCfg ? p : { ...p, studyCfg: sc }
}
import { settle, addMinutes, type AwardCtx } from './gamify'
import { enqueueReview, advanceReview, resetReview, reopenReview, dueReviews } from './reviewQueue'
import { reportSession, syncStudent, checkBackend, fetchShuffleSalt, pushProgressSnapshot, fetchParentRules, reportTest } from './api'
import type { ParentRules } from './api'
import { syncProfiles, pullAndMerge } from './sync'
import { flowAdvance, flowRecordStep } from './flow'
import { bjAddDays, bjDiffDays, bjDayKey } from './bj'
import { WORD_MAP } from './data'

/** 词 → 中文释义（词性在前，与错词本其他条目格式一致） */
function cnOfWord(word: string): string {
  return WORD_MAP[word]?.cnFull || WORD_MAP[word]?.cn || ''
}
import type { Badge } from '../types'

interface Ctx {
  progress: Progress
  /** 全部孩子身份 */
  profiles: Profile[]
  /** 当前活跃身份 */
  profile: Profile
  /** 切换身份（会重新加载该身份的进度） */
  switchProfile: (id: string) => void
  /** 修改身份信息（改名/换表情） */
  updateProfile: (id: string, patch: Partial<Profile>) => void
  /** 记录一道题（错词会自动入本） */
  recordAnswer: (word: string, cn: string, input: string, correct: boolean) => void
  /** 提交一次会话（mode 可指定上报形态：翻译关等，默认按任务类型推断；
   *  opts.skipBest：拼写类练习不占任务的「最好成绩」，避免污染听写分数显示） */
  submitSession: (track: Track, records: AnswerRecord[], seconds: number,
    mode?: 'online' | 'exam' | 'paper' | 'translate' | 'spell' | 'forms' | 'unittest', opts?: { skipBest?: boolean }) => { newly: Badge[]; result: SessionResult }
  /** 单元过关（v3.4）：≥85% 时记 passed[unitId]，同单元保留最高分 */
  passUnit: (unitId: string, score: number) => void
  /** 闯关推进（v3.5）：完成第 step 关后调。幂等——只有当前正好停在 step-1 时才推进，重放/乱序不动账 */
  advanceFlow: (step: number) => void
  /** 单关成绩记账（v3.7）：计分关（2/4/5）最新一次 {t,r}。day 缺省=今天；传 null 跳过（非链任务） */
  recordFlowStep: (stepNo: number, total: number, right: number, day?: string | null) => void
  /** 复习模式：答对推进，答错重置 */
  recordReview: (word: string, cn: string, correct: boolean) => void
  updateSettings: (s: Partial<Progress['settings']>) => void
  clearWrong: () => void
  /** 错词管理（v3.9.1，家长锁内用）：仅从错词本删除（历史日志保留） */
  removeWrong: (word: string) => void
  /** 错词管理：直接毕业（出本 + 记毕业时间进历史日志） */
  graduateWrong: (word: string) => void
  /** 错词管理：手动加词入本（明天起进复习队列） */
  addWrongManual: (word: string, cn: string) => void
  doReset: () => void
  /** 游戏奖励积分（连连看等纯游戏用；不进答题统计，不进错词本） */
  addPoints: (n: number) => void
  /** 每日计划完成到第几天（/d/plan 交卷后调） */
  markPlanDone: (day: number) => void
  /** 学习环节记账（v2.7）：记学习时间并计入当天分钟数 */
  markLearned: (taskId: string, seconds: number) => void
  /** 三格全齐奖励（v2.7）：预习+听写+照片当天同任务只加一次，加了返回 true */
  awardDailyBonus: (taskId: string) => boolean

  /* ── v4：词级记忆调度（Today 页面专用）────────────────── */

  /** 判一个词：写 wordState（S/lapses/streak/master），答错同时记进错词本 */
  gradeOne: (word: string, correct: boolean, opts?: { hinted?: boolean; fast?: boolean; channel?: Channel; capS?: number }) => void
  /**
   * 记一笔「拼写这一关过没过」（v11）。
   * 错了写进 spellMiss（明天纸笔段优先抓它），对了把它删掉——记的是「现在还写不出来」。
   */
  noteSpellMiss: (word: string, correct: boolean) => void
  /**
   * 记一次「重教」（2026-12-07）。
   *
   * 教学卡看完、遮住打了一遍，这一遍**不计分**：S / lapses / ok / n 全不动，
   * 也不进错词本——它是看着学的，不是回忆出来的，不能算「会了」。
   * 唯一要动的是 due：推到明天，让真正的测验发生在睡一觉之后。
   * rt 记今天，这是「三天内不再重教」冷却期的依据。
   */
  noteReteach: (word: string) => void
  /** 保存当日会话账本（战报/后台/续做都读它） */
  saveDay: (log: DayLog) => void
  /** 记一次测验（v5）：本地 append + 上报 test_runs */
  saveTest: (run: TestRun, items: TestItem[]) => void
  /** 改学习配置（时间下限、新词上限等；与 parent_rules 分开存） */
  setStudyCfg: (patch: Partial<StudyConfig>) => void
  /** 存/清进行中会话（只在热身/教学段恢复，进判分段立即清） */
  saveLive: (live: LiveSession | null) => void
  /** 一次性迁移（老队列 → wordState），返回迁移后是否成功 */
  runMigrateV4: () => void
}

const C = createContext<Ctx | null>(null)

/** 管控项：家长规则覆盖本地 settings（体验项如音量倍速不受影响）。
 *  导出给家长中心用：保存规则后同参数本机即时生效。 */
export function applyRules(s: ParentRules): Partial<Progress['settings']> {
  const out: Partial<Progress['settings']> = {}
  if (s.kbBuiltIn !== undefined) out.kbBuiltIn = s.kbBuiltIn
  if (s.shuffle !== undefined) out.shuffle = s.shuffle
  if (s.syncPaper !== undefined) out.syncPaper = s.syncPaper
  if (s.prepMode !== undefined) out.prepMode = s.prepMode
  if (s.examDate !== undefined) out.examDate = s.examDate
  return out
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [profiles, setProfiles] = useState<Profile[]>(() => loadProfiles())
  const [activeId, setActiveId] = useState<string>(() => activeProfileId())
  // v4：首次加载做一次老队列 → 词级记忆强度反推（幂等，migratedV4 标记兜底）
  const [progress, setProgress] = useState<Progress>(() => withCfgRev(migrateV4(load(activeProfileId()))))
  const [toast, setToast] = useState<Badge[]>([])

  // 活跃身份变化时重载进度
  useEffect(() => {
    setProgress(withCfgRev(migrateV4(load(activeId))))
  }, [activeId])

  // 启动时：探测后端 + 双向同步（身份档案 + 进度快照）+ 拉出题顺序盐
  // 规则应用与快照合并存在时序竞争：两边都可能 setProgress 覆盖对方，
  // 所以规则缓存进 ref，任何一侧完成后都补一次规则 patch
  const rulesRef = React.useRef<Partial<Progress['settings']>>({})
  const applyRulesPatch = React.useCallback(() => {
    if (!Object.keys(rulesRef.current).length) return
    setProgress(p => ({ ...p, settings: { ...p.settings, ...rulesRef.current } }))
  }, [])

  // 快照推送门闩（v3.5.1 热修）：活跃身份的首次拉取完成之前，禁止推送快照。
  // 否则无痕/新设备带着空进度启动，15 秒后就会把云端快照覆盖成空——
  // 设备 A 的记录在云端被抹掉，设备 B 自己也永远拉不到（实测踩坑）。
  const syncReadyRef = React.useRef(false)

  useEffect(() => {
    checkBackend().then(alive => {
      if (!alive) return
      // ① 身份档案：云端为准合并（改名后别的设备能看到；本地独有档案推上去）
      void syncProfiles(loadProfiles()).then(({ profiles: merged }) => {
        setProfiles(merged)
        for (const p of merged) syncStudent(p)
      })
      // ② 进度快照：逐个身份拉云端做无损合并（换设备不再失忆）
      // v3.9.1 引导清洗：历史上测试注入的「测试词 N」污染了真身份数据，
      // 启动时对每个身份清一遍 wrong/wrongLog 中的测试词（review 队列不动）
      for (const prof of loadProfiles()) {
        try {
          const lp = load(prof.id)
          if (purgeTestData(lp)) save(lp, prof.id)
        } catch { /* 单身份清洗失败不影响启动 */ }
      }
      for (const p of loadProfiles()) {
        void pullAndMerge(p.id).then(merged => {
          if (p.id === activeProfileId()) {
            // 拉取成功结算（含云端确无快照/无变化）：推送门闩放行
            syncReadyRef.current = true
            if (merged) {
              setProgress(migrateV4(merged))
              applyRulesPatch()
            }
          }
        }).catch(() => { /* 拉取异常：门闩保持关闭，绝不让空进度上云 */ })
      }
      fetchShuffleSalt().catch(() => { /* 静默，保持本地缓存 */ })
      // ③ 家长管控规则：云端为准覆盖本地管控项（家长在自己手机上改，孩子设备生效）
      void fetchParentRules().then(rules => {
        rulesRef.current = applyRules(rules)
        applyRulesPatch()
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 切换身份：立即拉该孩子的云端快照合并（别的设备可能刚学完）
  useEffect(() => {
    checkBackend().then(alive => {
      if (!alive) return
      void pullAndMerge(activeId).then(merged => {
        syncReadyRef.current = true
        if (merged) setProgress(migrateV4(merged))
      }).catch(() => { /* 拉取异常：门闩保持关闭 */ })
    })
  }, [activeId])

  // 每次进度变化按当前身份保存
  useEffect(() => { save(progress, activeId) }, [progress, activeId])

  // ── 进度快照推送：节流 15s，离开页面时立即冲刷 ──
  // 两道守卫（v3.5.1 热修）：
  // ① syncReadyRef——活跃身份首次拉取结算前不推（无痕设备启动 15s 空推覆盖云端的根因）
  // ② hasLearningData——纯默认壳进度不推；①只保证拉过一次，若那次云端恰好
  //    也是空的，守卫②继续兜住，绝不把空数据上云
  // 冲刷走 keepalive，pagehide 时 fetch 不再被浏览器掐断
  const pushTimer = React.useRef<number | null>(null)
  useEffect(() => {
    if (pushTimer.current) window.clearTimeout(pushTimer.current)
    pushTimer.current = window.setTimeout(() => {
      pushTimer.current = null
      if (!syncReadyRef.current || !hasLearningData(progress)) return
      void pushProgressSnapshot(activeId, progress)
    }, 15000)
    const flush = () => {
      if (!pushTimer.current) return
      window.clearTimeout(pushTimer.current)
      pushTimer.current = null
      if (!syncReadyRef.current || !hasLearningData(progress)) return
      void pushProgressSnapshot(activeId, progress, { keepalive: true })
    }
    const onVis = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVis)
      // 卸载（换身份/关页）也冲刷一次，避免丢最后 15 秒的进度
      if (pushTimer.current) {
        window.clearTimeout(pushTimer.current)
        pushTimer.current = null
        if (syncReadyRef.current && hasLearningData(progress)) {
          void pushProgressSnapshot(activeId, progress, { keepalive: true })
        }
      }
    }
  }, [progress, activeId])

  const profile = useMemo(
    () => profiles.find(p => p.id === activeId) || profiles[0],
    [profiles, activeId]
  )

  const switchProfile = useCallback((id: string) => {
    setActiveProfileId(id)
    setActiveId(id)
    // v3.3：任何入口切人都同步设备主人标记（启动选人页据此决定是否再问一次）
    setDeviceOwner(id)
  }, [])

  const updateProfile = useCallback((id: string, patch: Partial<Profile>) => {
    setProfiles(prev => {
      const next = prev.map(p => (p.id === id ? { ...p, ...patch } : p))
      saveProfiles(next)
      // 改名/换头像立即推云端——别的设备下次打开就能看到（v2.6 修复的名字不同步）
      const p = next.find(x => x.id === id)
      if (p) void syncStudent(p)
      return next
    })
  }, [])

  // 会话内累计（答题过程中不断累积，提交时结算）
  const buffer = React.useRef<{
    total: number; right: number; streak: number; maxStreak: number
    records: AnswerRecord[]
  }>({ total: 0, right: 0, streak: 0, maxStreak: 0, records: [] })

  const recordAnswer = useCallback((word: string, cn: string, input: string, correct: boolean) => {
    const b = buffer.current
    b.total += 1
    b.records.push({ no: b.total, word, cn, input, correct })
    if (correct) {
      b.right += 1
      b.streak += 1
      b.maxStreak = Math.max(b.maxStreak, b.streak)
      setProgress(p => {
        const np = { ...p }
        np.totalAnswers += 1
        np.totalRight += 1
        // v3.6：听写答对且词在错词本 → 视同复习成功，推进遗忘曲线。
        // 以前「答对不动账」导致重新听写全对了词还赖在错词重听里（用户实测抱怨）；
        // 现在写对就把 dueAt 往后推，连对到满级自动毕业进历史
        if (np.wrong[word]) advanceWrong(np, word)
        return np
      })
    } else {
      b.streak = 0
      setProgress(p => {
        const np = { ...p }
        np.totalAnswers += 1
        addWrong(np, word, cn)
        return np
      })
    }
  }, [])

  const submitSession = useCallback((track: Track, records: AnswerRecord[], seconds: number,
    mode?: 'online' | 'exam' | 'paper' | 'translate' | 'spell' | 'forms' | 'unittest', opts?: { skipBest?: boolean }) => {
    const total = records.length
    const right = records.filter(r => r.correct).length
    const score = total ? Math.round((right / total) * 100) : 0
    const result: SessionResult = {
      trackId: track.id, trackLabel: track.label || track.id,
      total, right, score, at: Date.now(), records,
    }
    let newly: Badge[] = []
    setProgress(p => {
      const np = JSON.parse(JSON.stringify(p)) as Progress
      const b = buffer.current
      // 打卡
      checkIn(np)
      // 最好成绩（拼写类练习跳过：不占任务卡上显示的听写分数）
      if (!opts?.skipBest) {
        const prevBest = np.best[track.id]
        if (!prevBest || score > prevBest.score) {
          np.best[track.id] = { score, at: Date.now(), right, total }
        }
      }
      np.attempts[track.id] = (np.attempts[track.id] || 0) + 1
      np.history = [result, ...np.history].slice(0, 200)
      addMinutes(np, Math.max(1, Math.round(seconds / 60)))
      // 全词复习队列（v3.1）：答对入队/推进，答错退档；毕业 +10 分
      // v3.2 修复：毕业词记入 reviewDone，日常听写答对不再重新入队（队列永不收敛的 bug）；
      // 毕业词答错 → reopenReview 重新走曲线
      if (mode !== 'paper') {
        for (const r of records) {
          if (r.correct) {
            if (np.review[r.word]) {
              const grad = advanceReview(np, r.word)
              if (grad) np.points += 10
            } else {
              enqueueReview(np, r.word)
            }
          } else if (np.reviewDone?.[r.word]) {
            reopenReview(np, r.word)
          } else {
            resetReview(np, r.word)
          }
        }
      }
      // 完美一天（v3.3）：今天做过练习 + 复习队列清零 + 今天做过翻译关 → +30 分，每天最多一次
      const t0 = todayStr()
      if (!np.trioDone?.[t0]) {
        const th = np.history.filter(h => todayStr(new Date(h.at)) === t0)
        const didDict = th.some(h => !h.trackId.endsWith('-t'))
        const didTrans = th.some(h => h.trackId.endsWith('-t'))
        const reviewClear = dueReviews(np).length === 0
        if (didDict && didTrans && reviewClear) {
          np.points += 30
          np.trioDone = { ...(np.trioDone || {}), [t0]: true }
        }
      }
      const ctx: AwardCtx = {
        perfect: score === 100 && total > 0,
        maxStreak: b.maxStreak,
        right, kind: track.kind, trackId: track.id, score,
      }
      newly = settle(np, ctx)
      return np
    })
    // 重置缓冲
    buffer.current = { total: 0, right: 0, streak: 0, maxStreak: 0, records: [] }
    if (newly.length) setToast(newly)

    // 上报后端（fire-and-forget，失败不影响本地）
    reportSession({
      studentId: activeId,
      trackId: track.id,
      trackLabel: result.trackLabel,
      kind: track.kind,
      mode: mode || (track.kind === 'daily' ? 'online' : 'exam'),
      seconds,
      records,
    }).catch(() => { /* 静默 */ })

    return { newly, result }
  }, [activeId])

  const recordReview = useCallback((word: string, cn: string, correct: boolean) => {
    setProgress(p => {
      const np = JSON.parse(JSON.stringify(p)) as Progress
      if (correct) {
        np.totalAnswers += 1
        np.totalRight += 1
        const { graduated } = advanceWrong(np, word)
        np.points += graduated ? 20 : 8
      } else {
        np.totalAnswers += 1
        addWrong(np, word, cn)
      }
      return np
    })
  }, [])

  const updateSettings = useCallback((s: Partial<Progress['settings']>) => {
    setProgress(p => ({ ...p, settings: { ...p.settings, ...s } }))
  }, [])

  const clearWrong = useCallback(() => {
    setProgress(p => ({ ...p, wrong: {} }))
  }, [])

  // ── 错词管理（v3.9.1，家长锁内用）─────────────────────────────
  // 深拷贝再改：logWrong/addWrong 都会原地 mutate，与 recordReview 同款防共享引用

  /** 仅从错词本删除（wrongLog 历史日志保留，孩子仍可在历史里看到轨迹） */
  const removeWrong = useCallback((word: string) => {
    setProgress(p => {
      if (!p.wrong[word]) return p
      const np = JSON.parse(JSON.stringify(p)) as Progress
      delete np.wrong[word]
      return np
    })
  }, [])

  /** 直接毕业：出本 + 记毕业时间进 wrongLog（「已掌握」时用，跳过剩余复习轮次） */
  const graduateWrong = useCallback((word: string) => {
    setProgress(p => {
      const cur = p.wrong[word]
      if (!cur) return p
      const np = JSON.parse(JSON.stringify(p)) as Progress
      delete np.wrong[word]
      logWrong(np, word, cur.cn, true, Date.now())
      return np
    })
  }, [])

  /** 手动加词入本（明天起进复习队列） */
  const addWrongManual = useCallback((word: string, cn: string) => {
    setProgress(p => {
      const w = word.trim()
      if (!w) return p
      const np = JSON.parse(JSON.stringify(p)) as Progress
      addWrong(np, w, cn.trim() || '手动加入')
      return np
    })
  }, [])

  const addPoints = useCallback((n: number) => {
    setProgress(p => ({ ...p, points: Math.max(0, p.points + n) }))
  }, [])

  /** 每日计划完成记账：planDone 只进不退（重做旧的一遍不回退天数）；v3.3 起记完成日期账本 */
  const markPlanDone = useCallback((day: number) => {
    setProgress(p => ({
      ...p,
      planDone: Math.max(p.planDone || 0, day),
      planLog: { ...(p.planLog || {}), [day]: p.planLog?.[day] || todayStr() },
    }))
  }, [])

  /** 学习环节记账（v2.7）：时间戳 + 次数，时长折算进当天学习分钟数 */
  const markLearned = useCallback((taskId: string, seconds: number) => {
    setProgress(p => {
      const np = JSON.parse(JSON.stringify(p)) as Progress
      const cur = np.learned[taskId] || { at: 0, count: 0 }
      np.learned[taskId] = { at: Date.now(), count: cur.count + 1, bonusDay: cur.bonusDay }
      addMinutes(np, Math.max(1, Math.round(seconds / 60)))
      return np
    })
  }, [])

  /** 三格奖励：当天（同任务）预习过才发，一次 10 分 */
  const awardDailyBonus = useCallback((taskId: string) => {
    const today = todayStr()
    let awarded = false
    setProgress(p => {
      const cur = p.learned[taskId]
      if (!cur || cur.bonusDay === today) return p
      awarded = true
      return {
        ...p,
        points: p.points + 10,
        learned: { ...p.learned, [taskId]: { ...cur, bonusDay: today } },
      }
    })
    return awarded
  }, [])

  /* ── v4：词级记忆调度 ───────────────────────────────── */

  /**
   * 判一个词。这是新流程唯一的记忆写入口。
   *
   * 与老 submitSession 的区别：
   *  - 老：整卷交卷后按 stage 档位推进 review 队列
   *  - 新：每题立刻写 S（答对翻倍/答错归 1），队列由 S 反推出来
   * 答错时同步进错词本，保证老页面（错词本/复习）还能看到——双写期不丢功能。
   */
  const gradeOne = useCallback((word: string, correct: boolean,
    opts?: { hinted?: boolean; fast?: boolean; channel?: Channel; capS?: number }) => {
    // 看答案的题：S 归 1，不进通道判定——它本来就不算一次作答
    setProgress(p => {
      const cur = p.wordState?.[word]
      const next = gradeWord(cur, correct, opts)
      const np: Progress = {
        ...p,
        wordState: { ...(p.wordState || {}), [word]: next },
        totalAnswers: p.totalAnswers + 1,
        totalRight: p.totalRight + (correct ? 1 : 0),
      }
      // 答错 → 进错词本（老页面照常可查）；答对且本来在本里 → 记一次 ok
      if (!correct) {
        const deep: Progress = JSON.parse(JSON.stringify(np))
        addWrong(deep, word, cnOfWord(word))
        return deep
      }
      if (np.wrong[word]) {
        const deep: Progress = JSON.parse(JSON.stringify(np))
        advanceWrong(deep, word)
        return deep
      }
      return np
    })
  }, [])

  /**
   * 错词本（v11 建立，2026-11-21 扩大）。
   *
   * v11 只记「拼写这一关」，理由是选义错说明意思还没记住，该回去认。
   * 11-18 期中 23 分之后改了口径：选义错的词**也必须**进这本。
   *
   * 实账是 11-15 的 56 道四选一平均 3.7 秒、11-19 的 25 道平均 3.4 秒——
   * 选项认得个大概就点，点错了也没有任何后续，一个词连蒙带猜混过去，
   * 第二天照常到期、照常再蒙一次。四选一里 25% 是纯蒙对率，
   * 账面 46% 的正确率扣掉蒙只剩 28%，正好对上期中 23 分。
   *
   * 所以只要「词级题型」（拼写/选义/纸笔）答错，一律进这本：
   * 明天优先出拼写。意思没记住的词写不出来，也就是多碰一次，
   * 比放它过去、下个月再蒙一次强。
   * 句子段（mean/sent）的 word 是句子 id，不是词，不进这本。
   */
  const noteSpellMiss = useCallback((word: string, correct: boolean) => {
    const today = bjDayKey()
    setProgress(p => {
      const cur = p.spellMiss || {}
      if (correct) {
        if (!cur[word]) return p
        const next = { ...cur }
        delete next[word]
        return { ...p, spellMiss: next }
      }
      if (cur[word] === today) return p
      return { ...p, spellMiss: { ...cur, [word]: today } }
    })
  }, [])

  /**
   * 重教（2026-12-07）：只把 due 推到明天，记忆强度一个数都不碰。
   *
   * 看着答案打出来的那一遍不能算「会了」——所以不进 gradeWord。
   * 但如果什么都不写，这个词明天就不在到期池里（今天已经判过分、due 是更晚的日子），
   * 教完等于白教。这里唯一的动作就是把下次考试定在明天。
   */
  const noteReteach = useCallback((word: string) => {
    const today = bjDayKey()
    setProgress(p => {
      const cur = p.wordState?.[word] || newState()
      /*
       * `at` 必须一起动（2026-12-09）。
       *
       * 云端落 word_state 的逻辑只写「今天变动过的词」——筛选条件是 `at` 落在今天。
       * 这里原来只改 due 和 rt，at 还是老值，于是教完这个词在云端等于没发生：
       * 换手机/清缓存之后，due 回到教之前、rt 也不见了，3 天冷却白设，
       * 同一批词会被反复当新的教。改 at 之后它才进得了那条同步。
       */
      const next: WordState = { ...cur, due: bjAddDays(today, 1), rt: today, at: Date.now() }
      return { ...p, wordState: { ...(p.wordState || {}), [word]: next } }
    })
  }, [])

  const saveDay = useCallback((log: DayLog) => {    setProgress(p => {
      const np: Progress = { ...p, dayLog: { ...(p.dayLog || {}), [log.dayKey]: log } }
      // 完成了才算「学过一天」。
      // 原来这里只写 dayLog、不碰 lastDay，而 lastDay 只由老页面（听写/单元测）
      // 的 submitSession → checkIn 更新。结果是：孩子只用 /today 之后，gapDays
      // 永远停在老页面最后一次打卡的日期上——线上实测卡在 10-07，之后每天都判
      // 「断档 22 天」→ 每天都是重启档（不学新词、不出听音选义、不出句意选择）。
      if (log.done && (!np.lastDay || bjDiffDays(log.dayKey, np.lastDay) > 0)) {
        np.streakDays = np.lastDay === bjAddDays(log.dayKey, -1) ? (np.streakDays || 0) + 1 : 1
        np.lastDay = log.dayKey
      }
      // 爬坡起点用「第一次真正完成的一天」，不是 V4 迁移那天。
      // 迁移是代码上线，孩子可能十几天后才真正开始；按迁移日起算等于把
      // 18/24/30 分钟这三周的爬坡期空转掉，孩子一上手就是第 2 周甚至第 3 周。
      if (log.done) {
        const first = Object.keys(np.dayLog || {})
          .filter(k => np.dayLog?.[k]?.done)
          .sort()[0]
        if (first) np.rampFrom = first
      }
      return np
    })
  }, [])

  const saveTest = useCallback((run: TestRun, items: TestItem[]) => {
    setProgress(p => ({ ...p, tests: [...(p.tests || []), run] }))
    // 云端归档（fire-and-forget）：失败不影响本地，家长后台回读时以本地为准
    void reportTest({
      id: run.id, studentId: activeId, kind: run.kind, unit: run.unit,
      dayKey: run.dayKey, total: run.total, right: run.right, peekN: run.peekN,
      score: run.score, pass: run.pass, passLine: run.passLine,
      attempt: run.attempt, patchUntil: run.patchUntil,
      items,
    }).catch(() => { /* 后端挂了不影响判卷 */ })
  }, [activeId])

  const setStudyCfg = useCallback((patch: Partial<StudyConfig>) => {
    // 每次写都盖上当前 cfgRev，否则下次加载会被 migrateStudyCfg 当旧配置整份丢掉
    setProgress(p => ({ ...p, studyCfg: { ...(p.studyCfg || {}), ...patch, cfgRev: DEFAULT_CFG.cfgRev } }))
  }, [])

  const saveLive = useCallback((live: LiveSession | null) => {
    setProgress(p => ({ ...p, liveSession: live }))
  }, [])

  const runMigrateV4 = useCallback(() => {
    setProgress(p => migrateV4({ ...p, migratedV4: 0 }))
  }, [])

  const doReset = useCallback(() => {
    const np = defaultProgress()
    resetProgress(activeId)
    setProgress(np)
  }, [activeId])

  /** 单元过关（v3.4）：≥85% 调用；同单元只保留最高分，同分保留更早时间 */
  const passUnit = useCallback((unitId: string, score: number) => {
    setProgress(p => {
      const prev = p.passed?.[unitId]
      if (prev && prev.score >= score) return p
      return { ...p, passed: { ...(p.passed || {}), [unitId]: { at: Date.now(), score } } }
    })
  }, [])

  /** 闯关推进（v3.5）：step = 刚完成的关号。幂等见 flowAdvance（重放/乱序不动账，只进不退） */
  const advanceFlow = useCallback((step: number) => {
    setProgress(p => {
      const next = flowAdvance(p.flow || {}, step, todayStr())
      return next ? { ...p, flow: next } : p
    })
  }, [])

  /** 单关成绩（v3.7）：覆盖式记最新一次；day=null（非链任务）跳过 */
  const recordFlowStep = useCallback((stepNo: number, total: number, right: number, day?: string | null) => {
    if (!day) return
    setProgress(p => {
      const flow = flowRecordStep(p.flow || {}, day, stepNo, total, right)
      return { ...p, flow }
    })
  }, [])

  const value = useMemo(() => ({
    progress, profiles, profile, switchProfile, updateProfile,
    recordAnswer, submitSession, recordReview, updateSettings, clearWrong, doReset, addPoints, markPlanDone,
    markLearned, awardDailyBonus, passUnit, advanceFlow, recordFlowStep,
    removeWrong, graduateWrong, addWrongManual,
    gradeOne, noteSpellMiss, noteReteach, saveDay, saveTest, setStudyCfg, saveLive, runMigrateV4,
  }), [progress, profiles, profile, switchProfile, updateProfile,
       recordAnswer, submitSession, recordReview, updateSettings, clearWrong, doReset, addPoints, markPlanDone,
       markLearned, awardDailyBonus, passUnit, advanceFlow, recordFlowStep,
       removeWrong, graduateWrong, addWrongManual,
       gradeOne, noteSpellMiss, noteReteach, saveDay, saveTest, setStudyCfg, saveLive, runMigrateV4])

  return (
    <C.Provider value={value}>
      {children}
      {toast.length > 0 && (
        <div className="badgeToast" onClick={() => setToast([])}>
          {toast.map(b => (
            <div key={b.id} className="badgePop">
              <span className="bi">{b.icon}</span>
              <div>
                <div className="bt">解锁成就 · {b.name}</div>
                <div className="bd">{b.desc}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </C.Provider>
  )
}

export function useStore() {
  const c = useContext(C)
  if (!c) throw new Error('useStore must be inside StoreProvider')
  return c
}

export { judge, todayStr }
