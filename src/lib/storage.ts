import type { Progress, WrongWord, Profile } from '../types'
import { isDueByDay } from './reviewQueue'
import { bjDayKey, bjWeekStart } from './bj'
import { migrateFromLegacy } from './memory'
import wordsJson from '../data/words.json'

/** 遗忘曲线间隔（天）：1 / 2 / 4 / 7 / 15 / 30 */
export const REVIEW_STAGES = [1, 2, 4, 7, 15, 30]

/** 旧版单用户存储键（用于迁移） */
const LEGACY_KEY = 'eng-dict-v1'
/** 当前活跃的孩子身份 */
const PROFILE_KEY = 'eng-dict-active-profile'
/** 身份列表 */
const PROFILES_KEY = 'eng-dict-profiles'

/** 每个身份的进度存储键 */
export function progressKey(profileId: string): string {
  return `eng-dict-v1:${profileId}`
}

/**
 * 是不是本机/局域网地址。
 *
 * 为什么要判断：验收脚本、预览、调试都跑在 localhost，而 /api 是同一个
 * 线上库。以前新开的浏览器没有身份记录 → 默认落到默认身份（p1），
 * 脚本点一遍就等于拿孩子的账号做了一遍题。
 * 2026-10-31 就这么往 p1 账上写了 204 条答案、把 122 个词的记忆强度拉低了。
 * 现在本机地址默认建一个「本机测试」身份，谁也不碰谁。
 */
const IS_LOCAL_HOST = (() => {
  try {
    const h = typeof location !== 'undefined' ? location.hostname : ''
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' ||
      /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(h)
  } catch { return false }
})()

/** 默认身份（首次使用）。本机地址只给一个测试身份，绝不默认成 p1。 */
export const DEFAULT_PROFILES: Profile[] = IS_LOCAL_HOST
  ? [{ id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' }]
  : [
    { id: 'p1', name: '哥哥', emoji: '🦁', color: '#e8590c' },
    { id: 'p2', name: '弟弟', emoji: '🐯', color: '#1c7ed6' },
  ]

/* ── 身份管理 ───────────────────────────────────────── */

export function loadProfiles(): Profile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    if (raw) {
      const list = JSON.parse(raw) as Profile[]
      if (Array.isArray(list) && list.length) return list
    }
  } catch { /* ignore */ }
  // 首次：写入默认身份，并把旧的单用户数据迁移给第一个身份
  saveProfiles(DEFAULT_PROFILES)
  migrateLegacy(DEFAULT_PROFILES[0].id)
  return DEFAULT_PROFILES
}

export function saveProfiles(list: Profile[]) {
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(list)) } catch { /* ignore */ }
}

export function activeProfileId(): string {
  try {
    const id = localStorage.getItem(PROFILE_KEY)
    if (id) return id
  } catch { /* ignore */ }
  return DEFAULT_PROFILES[0].id
}

export function setActiveProfileId(id: string) {
  try { localStorage.setItem(PROFILE_KEY, id) } catch { /* ignore */ }
}

/** 把旧版单用户数据迁移到指定身份（仅在目标尚无数据时） */
function migrateLegacy(toProfileId: string) {
  try {
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (!legacy) return
    const target = progressKey(toProfileId)
    if (localStorage.getItem(target)) return
    localStorage.setItem(target, legacy)
    localStorage.removeItem(LEGACY_KEY)
  } catch { /* ignore */ }
}

/* ── 进度读写（按身份隔离）─────────────────────────── */

export const defaultProgress = (): Progress => ({
  best: {},
  attempts: {},
  wrong: {},
  points: 0,
  streakDays: 0,
  lastDay: '',
  badges: {},
  totalAnswers: 0,
  totalRight: 0,
  history: [],
  minutes: {},
  planDone: 0,
  learned: {},
  review: {},
  reviewDone: {},
  planLog: {},
  trioDone: {},
  passed: {},
  flow: {},
  wrongLog: {},
  // v4：词级记忆调度（老数据首次加载时由 migrateV4 反推填充）
  wordState: {},
  dayLog: {},
  studyCfg: {},
  liveSession: null,
  settings: { rate: 1, repeat: 2, gap: 4, voiceMode: 'normal', shuffle: true, shuffleMode: 'daily', kbBuiltIn: true, syncPaper: true },
})

export function load(profileId = activeProfileId()): Progress {
  try {
    const raw = localStorage.getItem(progressKey(profileId))
    if (!raw) return defaultProgress()
    const p = JSON.parse(raw) as Progress
    return { ...defaultProgress(), ...p, settings: { ...defaultProgress().settings, ...(p.settings || {}) } }
  } catch {
    return defaultProgress()
  }
}

export function save(p: Progress, profileId = activeProfileId()) {
  try {
    localStorage.setItem(progressKey(profileId), JSON.stringify(p))
  } catch { /* 存储满/隐私模式，忽略 */ }
}

export function reset(profileId = activeProfileId()) {
  localStorage.removeItem(progressKey(profileId))
}

/* ── 断点存档（v6）：中途退出不丢进度 ── */

/**
 * 断点存档。
 *
 * 为什么必须做：p1 的工作日实测只有 10–13 分钟，而一天的必做题是 30 多道。
 * 他几乎每次都是中途退出的。旧版退出后什么都没留——题目按天固定、但答到第几题
 * 全丢，明天从第 1 题重来，等于把今天做的 8 题扔掉。
 *
 * 只存「做到哪、答过什么、这次用的进入计数」，不存题库——
 * 有了 enter 就能用同一个种子重建出一模一样的题序（buildQBank 是纯函数）。
 */
export interface ResumeState {
  day: string
  qi: number
  recs: unknown[]
  /** 已判过分的词 → 通道（Map 存不进 JSON，转数组） */
  /**
   * 词 → 当日判定记录。
   * 老存档里是 `[词, 'recog' | 'prod']`，新版本是 `[词, GradMark]`，
   * 所以这里收 unknown，读的时候由 Today 页的 normGraded 归一。
   */
  graded: [string, unknown][]
  sid: string
  /**
   * 当日计划和整份题库，原样存。
   *
   * 为什么不重算：重进时必然漂移。答对几个词 → wordState 变了 → 到期池变了
   * → 段结构、题序、必做总数全跟着变，接着做就会跳过一堆没答的题。
   * 唯一靠谱的办法是把这一份原样存下来继续用。
   * 60 题约 20–30 KB，localStorage 装得下。
   */
  plan: unknown
  bank: unknown
  at: number
  /**
   * 本场已累计的有效/空闲秒数。
   *
   * 不存这个，计时器就活不过一次刷新：微信 X5 中途重载、孩子误触返回、
   * 切出去再切回来，组件重挂载 → EffTimer 从 0 重建，
   * 结果实测「做了 39 分钟，库里只记 76 秒」，战报据此判「今天不算完成」。
   * 答题记录能续，时间也必须能续。
   */
  effSec?: number
  idleSec?: number
  /**
   * 纸笔段的中间状态（v9）。
   *
   * 纸笔段改成「一口气写完 → 拍照 → 逐词自判」之后，中间多了两个不能重来的点：
   * 照片已经拍好传上去了，判分还没做完；或者 iOS 调完相机回来页面被回收了。
   * 不存这一段，他就得回去把本子上已经写完的 8 个词再写一遍。
   *
   * 存的是「属于哪一段、走到哪一步、照片 key、已判了哪几个词」，
   * 词表本身从 plan+bank 里按段号筛得出来，不重复存。
   */
  paper?: ResumePaper
}

export interface ResumePaper {
  /** 段下标 */
  seg: number
  /** write 写完 / photo 拍照 / judge 判分 */
  phase: 'write' | 'photo' | 'judge'
  /** paper_shots 行 id；空串 = 服务端没落上（离线） */
  shotId: string
  /** R2 对象键；空串 = 没拍照 */
  photoKey: string
  /** 词 → 自评结论 */
  marks: Record<string, boolean>
  /**
   * 今天主动跳过了纸笔段（没拍）。必须存：刷新后如果忘了这件事，
   * 必做总数会把这 3 个词又算回去，「必做 24/24」变成「24/27」，当天永远完不成。
   */
  skip?: boolean
}

const resumeKey = (profileId: string) => `eng-dict-resume:${profileId}`

export function saveResume(profileId: string, st: ResumeState): void {
  try {
    localStorage.setItem(resumeKey(profileId), JSON.stringify(st))
  } catch { /* 满了就算了，不打断答题 */ }
}

export function loadResume(profileId: string, day: string): ResumeState | null {
  try {
    const raw = localStorage.getItem(resumeKey(profileId))
    if (!raw) return null
    const st = JSON.parse(raw) as ResumeState
    // 只认今天的：昨天的存档接不上今天的新计划（段结构可能都变了）
    if (!st || st.day !== day || typeof st.qi !== 'number') return null
    return st
  } catch { return null }
}

export function clearResume(profileId: string): void {
  try { localStorage.removeItem(resumeKey(profileId)) } catch { /* ignore */ }
}

/* ── 周末分场进度（2026-12-12）──────────────────────────── */

/**
 * 今天已经做完几场。
 *
 * 周末一天三场（见 plan.ts 的 weekendSessions）。第 0 场做完、点「下一场」时 +1，
 * /today 进场时按这个数去排课——`composeToday(…, sess)` 才知道这一场该排周测、
 * 清账、还是复写。
 *
 * 为什么不用「今天第几次进来」（sessionStorage 的 enter）：刷新一次也算一次，
 * 他中途退出再回来就会被当成「下一场」，题量越过越少。
 * 场次只认「结算页按了下一场」这一个动作。
 *
 * 只存本地：换手机/清缓存就从第 0 场重来，而 dueDone 会把今天已经写过的词扣掉，
 * 最多是「多排一场、少几道题」，不会重复记分。
 */
const sessKey = (day: string) => `eng-dict-sessdone:${day}`

export function loadSessDone(day: string): number {
  try {
    const n = Number(localStorage.getItem(sessKey(day)) || 0)
    return Number.isFinite(n) && n > 0 ? Math.min(4, Math.floor(n)) : 0
  } catch { return 0 }
}

export function saveSessDone(day: string, n: number): void {
  try { localStorage.setItem(sessKey(day), String(Math.max(0, Math.min(4, Math.floor(n))))) } catch { /* ignore */ }
}

/** 换天时清掉昨天的场次（不然第二天一进来就是「第 3 场」） */
export function clearSessDone(day: string): void {
  try { localStorage.removeItem(sessKey(day)) } catch { /* ignore */ }
}

/* ── 当天排定的基础词（2026-12-03）：一天只定一次 ───────── */

/**
 * 今天这一场「基础词」是哪几个。存下来是为了同一天里重开一场时不换词。
 */
export interface DayStash {
  day: string
  base?: string[]
}

const stashKey = (profileId: string) => `eng-dict-daystash:${profileId}`

export function loadDayStash(profileId: string): DayStash | null {
  try {
    const raw = localStorage.getItem(stashKey(profileId))
    if (!raw) return null
    const st = JSON.parse(raw as string) as DayStash
    return st && typeof st.day === 'string' ? st : null
  } catch { return null }
}

export function saveDayStash(profileId: string, st: DayStash): void {
  try { localStorage.setItem(stashKey(profileId), JSON.stringify(st)) } catch { /* 存不下就算了 */ }
}

/**
 * 今天的基础词：今天已经定过就用定过的，没定过才算一次。
 *
 * 为什么不能每次现算：`basePickOf` 按「到期 → 没学过 → 学过没到期」挑，
 * 而他每答一个词状态就变。12-03 那场 20:05 做到第 35 题重开，基础词从
 * go / apple / family / here / head 变成 red / morning / one / come / small——
 * 每重开一次就多塞 5 个只见一面的词，原来那 5 个做到一半就算没做过。
 *
 * `keep` 用来剔掉今天已经不用再考的（写过了，或者已经毕业）。
 */
export function freezeBaseWords(
  prev: DayStash | null,
  day: string,
  compute: () => string[],
  keep: (w: string) => boolean,
): { base: string[]; stash: DayStash } {
  const old = prev && prev.day === day && Array.isArray(prev.base) ? prev.base.filter(Boolean) : []
  if (old.length) return { base: old.filter(keep), stash: { day, base: old } }
  const base = [...new Set(compute())]
  return { base: base.filter(keep), stash: { day, base } }
}

/* ── 设备主人标记（v3.3）：这台设备「今天谁学」选的人 ── */
const OWNER_KEY = 'eng-dict-device-owner'

export function deviceOwner(): string | null {
  try { return localStorage.getItem(OWNER_KEY) } catch { return null }
}

export function setDeviceOwner(id: string) {
  try { localStorage.setItem(OWNER_KEY, id) } catch { /* ignore */ }
}

/* ── 家长查看回切标记（v3.3.2）──────────────────────────
   家长在家长中心切到别的孩子看板时，立即记录「进页时是谁」。
   正常退出家长中心会自动切回并清标记；若中途直接关掉浏览器
   （unmount 来不及跑），下次启动在这里兜底恢复——防止设备归属
   残留在被查看的孩子身上。 */
const REVERT_KEY = 'eng-dict-revert-owner'

/** 家长中心切人查看的瞬间调用：记下该切回谁 */
export function markRevertOwner(id: string) {
  try { localStorage.setItem(REVERT_KEY, id) } catch { /* ignore */ }
}

/** 正常切回后调用：清掉标记 */
export function clearRevertOwner() {
  try { localStorage.removeItem(REVERT_KEY) } catch { /* ignore */ }
}

/** 启动兜底：发现回切标记且目标身份有效 → 恢复归属并清标记 */
export function consumeRevertOwner(): void {
  try {
    const id = localStorage.getItem(REVERT_KEY)
    if (!id) return
    localStorage.removeItem(REVERT_KEY)
    if (!loadProfiles().some(p => p.id === id)) return
    setDeviceOwner(id)
    setActiveProfileId(id)
  } catch { /* ignore */ }
}
// 模块加载即消费：store 初始化读 activeProfileId()、选人门读 deviceOwner() 之前生效
consumeRevertOwner()

export function todayStr(d?: Date): string {
  // v4 P0：全站「今天」唯一走北京时区。以前这里用本地时区，Cloudflare 边缘在 UTC、
  // 手机在 UTC+8，22:00 之后两边差一天，打卡/到期/战报日期全错。
  return bjDayKey(d ? d.getTime() : Date.now())
}

/** 本周一的日期串（yyyy-mm-dd，北京时区）。「每周换顺序」用它当盐 */
export function weekStartStr(d?: Date): string {
  return bjWeekStart(bjDayKey(d ? d.getTime() : Date.now()))
}

const DAY = 86400000

/** 把一个词加入错词本（或提升错误次数、重置复习阶段）。同时记入总历史（只增不删） */
export function addWrong(p: Progress, word: string, cn: string): Progress {
  const now = Date.now()
  const cur: WrongWord = p.wrong[word] || {
    word, cn, count: 0, streak: 0, addedAt: now, lastAt: now, dueAt: now, stage: 0,
  }
  cur.count += 1
  cur.streak = 0
  cur.stage = 0
  cur.lastAt = now
  cur.dueAt = now + REVIEW_STAGES[0] * DAY
  if (cn) cur.cn = cn
  p.wrong[word] = cur
  logWrong(p, word, cur.cn, false)
  return p
}

/** 总历史记账（v3.6）：bad/ok 只增不删，词毕业后仍保留全部战绩 */
export function logWrong(p: Progress, word: string, cn: string, ok: boolean, gradAt?: number): void {
  const now = Date.now()
  const log = p.wrongLog?.[word] || { word, cn, bad: 0, ok: 0, addedAt: now, lastAt: now, lastOk: 'bad' as const }
  if (cn) log.cn = cn
  if (ok) log.ok += 1; else log.bad += 1
  log.lastAt = now
  log.lastOk = ok ? 'ok' : 'bad'
  if (gradAt) log.gradAt = gradAt
  p.wrongLog = p.wrongLog || {}
  p.wrongLog[word] = log
}

/** 复习答对：推进阶段；满级后移出错词本（总历史保留，标记毕业时间） */
export function advanceWrong(p: Progress, word: string): { p: Progress; graduated: boolean } {
  const cur = p.wrong[word]
  if (!cur) return { p, graduated: false }
  cur.streak += 1
  cur.lastAt = Date.now()
  cur.okCount = (cur.okCount || 0) + 1
  if (cur.stage >= REVIEW_STAGES.length - 1) {
    delete p.wrong[word]
    logWrong(p, word, cur.cn, true, Date.now())
    return { p, graduated: true }
  }
  cur.stage += 1
  cur.dueAt = Date.now() + REVIEW_STAGES[cur.stage] * DAY
  logWrong(p, word, cur.cn, true)
  return { p, graduated: false }
}

/** 取今天该复习的错词（按天判到期，与复习队列同规——见 reviewQueue.isDueByDay） */
export function dueWrongWords(p: Progress): WrongWord[] {
  return Object.values(p.wrong)
    .filter(w => isDueByDay(w.dueAt))
    .sort((a, b) => a.dueAt - b.dueAt)
}

/**
 * 清洗测试污染数据（v3.9.1）：浏览器自动化测试期间误入真数据的样例词，
 * 释义带「测试词」标记。只清 wrong/wrongLog；复习队列不动——那几个词
 * （darling/ride/moment 等）全是教材真词，队列条目可能是孩子真实学习产生的，
 * 让它们按曲线走完自然毕业即可。
 * 启动时对每个身份跑一次（store 引导），返回是否有改动。
 */
/** word → 教材正式中文（cnFull 优先，带词性；与错词本其他条目格式一致） */
const WORD_CN: Record<string, string> = {}
for (const it of wordsJson as { word: string; cnFull?: string; cn?: string }[]) {
  WORD_CN[it.word] = it.cnFull || it.cn || ''
}

/**
 * 清洗测试词污染（v3.9.1）。历史上浏览器测试注入的词（cn=「测试词N」）混进了真身份数据，
 * 但实测这些条目（word 是教材真词）随后被孩子真实学习复用——count/ok/复习轮次都是真数据，
 * addWrong 对已存在的词只增 count 不更新 cn，所以「按 cn 删条目」会抹掉真实学习记录。
 * 因此语义定为：cn 含「测试词」且 word 是教材词 → 只把 cn 修正为教材正式中文（数据全保留）；
 * word 不是教材词（真垃圾）→ 删除条目。复习队列 review 一律不动。返回是否有变化。
 */
export function purgeTestData(p: Progress): boolean {
  let changed = false
  const isTest = (cn?: string) => !!cn && cn.includes('测试词')
  for (const w of Object.keys(p.wrong)) {
    const it = p.wrong[w]
    if (!isTest(it.cn)) continue
    const cn = WORD_CN[it.word]
    if (cn) { it.cn = cn; changed = true } else { delete p.wrong[w]; changed = true }
  }
  const wlog = p.wrongLog
  if (wlog) {
    for (const w of Object.keys(wlog)) {
      const it = wlog[w]
      if (!isTest(it.cn)) continue
      const cn = WORD_CN[it.word]
      if (cn) { it.cn = cn; changed = true } else { delete wlog[w]; changed = true }
    }
  }
  return changed
}

/** 打卡：返回是否新的一天 */
export function checkIn(p: Progress): boolean {
  const t = todayStr()
  if (p.lastDay === t) return false
  const y = todayStr(new Date(Date.now() - DAY))
  p.streakDays = p.lastDay === y ? p.streakDays + 1 : 1
  p.lastDay = t
  return true
}

/**
 * 判断答案是否正确（宽松判分：忽略大小写、首尾空格、多余空格、常见标点）。
 *
 * 撇号在剔除之前先归一：iOS 系统键盘、备忘录粘贴常给出弯撇号 `’`，
 * 反引号 `` ` `` 在自定义键盘上一度是唯一能打出来的近似字符。
 * 三种都归成 ASCII `'` 再剔除，避免「看着一样却判错」。
 */
export function judge(input: string, answer: string): boolean {
  const norm = (s: string) =>
    s.trim().toLowerCase()
      .replace(/[\u2018\u2019\u02BC\u00B4\u0060]/g, "'")
      .replace(/[.,!?;:'"\u2026]/g, '')
      .replace(/\s+/g, ' ')
  return norm(input) === norm(answer) && norm(input).length > 0
}

/**
 * 补全式判分（首字母填空专用，v3.5.1）：屏幕上首字母已经显示在提示里，
 * 孩子很自然只填「首字母后面的几位」——输入完整单词，或「首字母+输入」
 * 能拼成完整单词，都算对。
 * 空输入直接判错：单字母词（如 a）若不防护，空串会被「首字母+空串」误判成对。
 */
export function judgeWithFirst(input: string, answer: string): boolean {
  if (!input.trim()) return false
  return judge(input, answer) || judge(answer.slice(0, 1) + input, answer)
}

/**
 * 进度里是否含任何学习数据（v3.5.1 热修）。
 * 推送守卫用：刚装/无痕设备的进度是纯默认壳（只有 settings 可能不同），
 * 这种进度绝不许上云——推上去就把云端快照覆盖成空，别的设备的记录
 * 就此「消失」（实测踩坑：无痕设备 15s 后空推，云端 p1 被清空）。
 */
export function hasLearningData(p: Progress): boolean {
  const n = (o: unknown) => !!o && typeof o === 'object' && Object.keys(o as object).length > 0
  return !!(
    p.totalAnswers > 0 || p.points > 0 || p.streakDays > 0 || p.planDone > 0 ||
    (p.history && p.history.length > 0) ||
    n(p.best) || n(p.attempts) || n(p.wrong) || n(p.badges) || n(p.minutes) ||
    n(p.learned) || n(p.review) || n(p.reviewDone) || n(p.planLog) ||
    n(p.trioDone) || n(p.passed) || n(p.flow) || n(p.wrongLog) ||
    // v4：只在 Today 页学过（还没走老页面）也必须算有数据，否则快照上不了云
    n(p.wordState) || n(p.dayLog)
  )
}

/* ═══════════ v4 迁移：老队列 → 词级记忆强度 ═══════════ */

/**
 * 把 review / wrong / reviewDone 反推成 wordState。
 *
 * 幂等：migratedV4 已是当前版本就直接返回原对象（引用不变，不触发重渲染）。
 * 只跑一次——重复跑会用老 stage 覆盖掉新学出来的 S，那是真丢数据。
 *
 * 注意：**不清空老字段**。review/wrong 原样留着，老页面（/review、错词本）
 * 照常能用，回退零成本。
 */
export function migrateV4(p: Progress): Progress {
  if (p.migratedV4 === 1) return p
  const hasOld = Object.keys(p.review || {}).length + Object.keys(p.wrong || {}).length +
    Object.keys(p.reviewDone || {}).length
  // 爬坡起点：新流程第一次启用的那天。老数据也按「今天」算第一周——
  // 爬坡是为了缓冲「10 分钟 → 30 分钟」的落差，不是按注册天数补课。
  const rampFrom = p.rampFrom || bjDayKey()
  if (!hasOld) return { ...p, migratedV4: 1, rampFrom, wordState: p.wordState || {} }
  return { ...p, rampFrom, wordState: { ...migrateFromLegacy(p), ...(p.wordState || {}) }, migratedV4: 1 }
}
