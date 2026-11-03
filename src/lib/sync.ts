/**
 * 跨设备数据合并（v2.6）。
 *
 * 背景：此前身份档案（名字/头像）和进度（积分/错词本/成绩）只存本机 localStorage，
 * 换一台设备就「失忆」——用户报告改了名字别的客户端不变。
 *
 * 原则：localStorage 仍是第一真相源；云端快照用于「合并」，不用「覆盖」，
 * 合并规则全部是无损的（取高分/取最大值/并集），两边各做各的也能收敛到同一份。
 */
import type { Progress, Profile, WrongWord } from '../types'
import { fetchStudents, fetchProgressSnapshot, pushProgressSnapshot, syncStudent } from './api'
import { load, save, saveProfiles, hasLearningData, purgeTestData } from './storage'
import { migrateStudyCfg } from './plan'

/* ── 身份档案：云端为准 ─────────────────────────────────────────── */

/**
 * 用云端 students 合并本地身份列表：
 * - 名字/头像/颜色：云端为准（改名后别的设备能跟上）
 * - 云端有、本地没有 → 追加（新设备自动补档案）
 * - 本地有、云端没有 → 保留并推到云端（本地刚建还没同步出去）
 */
export async function syncProfiles(local: Profile[]): Promise<{ profiles: Profile[]; changed: boolean }> {
  const remote = await fetchStudents()          // 网络不通返回 []
  if (!remote.length) return { profiles: local, changed: false }
  const out = local.map(p => ({ ...p }))
  let changed = false

  const remoteIds = new Set<string>()
  for (const r of remote) {
    remoteIds.add(r.id)
    const i = out.findIndex(p => p.id === r.id)
    if (i >= 0) {
      // 云端为准覆盖展示信息（本地刚编辑过会推到云端，下次拉取一致）
      if (out[i].name !== r.name || out[i].emoji !== r.emoji || out[i].color !== r.color) {
        out[i] = { ...out[i], name: r.name, emoji: r.emoji, color: r.color }
        changed = true
      }
    } else {
      out.push({ id: r.id, name: r.name, emoji: r.emoji, color: r.color })
      changed = true
    }
  }
  // 本地独有的推上去
  for (const p of out) {
    if (!remoteIds.has(p.id)) void syncStudent(p)
  }
  if (changed) saveProfiles(out)
  return { profiles: out, changed }
}

/* ── 进度：字段级无损合并 ───────────────────────────────────────── */

const byIdKey = (h: { trackId: string; at: number; total: number; right: number }) =>
  `${h.trackId}|${h.at}|${h.total}|${h.right}`

/** 合并两份进度。a=本地，b=云端。settings 用 a（设备本地偏好不互相踩） */
export function mergeProgress(a: Progress, b: Progress): Progress {
  const max = (x: number, y: number) => Math.max(x || 0, y || 0)

  const best: Progress['best'] = { ...b.best }
  for (const [k, v] of Object.entries(a.best || {})) {
    const r = best[k]
    if (!r || v.score > r.score) best[k] = v
  }
  const attempts: Progress['attempts'] = { ...b.attempts }
  for (const [k, v] of Object.entries(a.attempts || {})) {
    attempts[k] = max(attempts[k] || 0, v)
  }
  const badges: Progress['badges'] = { ...b.badges }
  for (const [k, v] of Object.entries(a.badges || {})) {
    badges[k] = max(badges[k] || 0, v)
  }
  const minutes: Progress['minutes'] = { ...b.minutes }
  for (const [k, v] of Object.entries(a.minutes || {})) {
    minutes[k] = max(minutes[k] || 0, v)
  }
  // 错词本：错误次数多的那条整条胜（count 相同取本地）
  const wrong: Record<string, WrongWord> = { ...b.wrong }
  for (const [k, v] of Object.entries(a.wrong || {})) {
    const r = wrong[k]
    if (!r || v.count >= r.count) wrong[k] = v
  }
  // 历史：合并去重，按时间倒序截断
  const seen = new Set<string>()
  const history = [...a.history, ...b.history]
    .filter(h => {
      const key = byIdKey(h)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((x, y) => y.at - x.at)
    .slice(0, 200)

  // 学习环节（v2.7）：次数取多、时间取新、奖励日取非空（同天奖励两边都记了值相同）
  const learned: Progress['learned'] = { ...b.learned }
  for (const [k, v] of Object.entries(a.learned || {})) {
    const r = learned[k]
    if (!r) { learned[k] = v; continue }
    learned[k] = {
      count: max(r.count || 0, v.count || 0),
      at: Math.max(r.at || 0, v.at || 0),
      bonusDay: v.bonusDay || r.bonusDay,
    }
  }

  // 复习队列（v3.1）：每词保留进度更远的一档；同档取到期更早的（更保守，宁可多复习）
  const review: Progress['review'] = { ...(a.review || {}) }
  for (const [k, v] of Object.entries(b.review || {})) {
    const r = review[k]
    if (!r) { review[k] = v; continue }
    if (v.stage > r.stage || (v.stage === r.stage && v.dueAt < r.dueAt)) review[k] = v
  }

  // 已毕业词（v3.2）：并集，毕业时间取更早的（无损合并）
  const reviewDone: NonNullable<Progress['reviewDone']> = { ...(a.reviewDone || {}) }
  for (const [k, v] of Object.entries(b.reviewDone || {})) {
    reviewDone[k] = Math.min(reviewDone[k] ?? Infinity, v)
  }

  // 每日计划账本（v3.3）：并集，同一天取更早的完成日期（首次完成语义）
  const planLog: NonNullable<Progress['planLog']> = { ...(a.planLog || {}) }
  for (const [k, v] of Object.entries(b.planLog || {})) {
    const key = Number(k)
    planLog[key] = planLog[key] && planLog[key] < v ? planLog[key] : v
  }

  // 完美一天奖励（v3.3）：并集（true 即发过）
  const trioDone: NonNullable<Progress['trioDone']> = { ...(a.trioDone || {}) }
  for (const [k, v] of Object.entries(b.trioDone || {})) {
    trioDone[k] = trioDone[k] || v
  }

  // 单元过关记录（v3.4）：同单元取分数高者；同分取更早的过关时间（首次过关语义）
  const passed: NonNullable<Progress['passed']> = { ...(a.passed || {}) }
  for (const [k, v] of Object.entries(b.passed || {})) {
    const cur = passed[k]
    if (!cur) { passed[k] = v; continue }
    passed[k] = v.score > cur.score ? v : (v.score === cur.score && v.at < cur.at ? v : cur)
  }

  // 闯关进度（v3.5）：同一天取 step 大者（只进不退）
  // 单关成绩 steps（v3.7）：逐关取 at 更新的（最新一次口径）
  const flow: NonNullable<Progress['flow']> = { ...(a.flow || {}) }
  for (const [k, v] of Object.entries(b.flow || {})) {
    const cur = flow[k]
    if (!cur) { flow[k] = v; continue }
    type StepMap = NonNullable<NonNullable<Progress['flow']>[string]['steps']>
    const steps: StepMap = { ...(cur.steps || {}) }
    for (const [sn, sr] of Object.entries(v.steps || {})) {
      const c = steps[Number(sn)]
      steps[Number(sn)] = !c || sr.at > c.at ? sr : c
    }
    flow[k] = { step: Math.max(cur.step, v.step), steps }
  }

  // 错词总历史（v3.6）：bad/ok 取大者，lastAt 取新者；lastOk/gradAt/cn 跟随 lastAt 新的一方
  const wrongLog: NonNullable<Progress['wrongLog']> = { ...(a.wrongLog || {}) }
  for (const [k, v] of Object.entries(b.wrongLog || {})) {
    const cur = wrongLog[k]
    if (!cur) { wrongLog[k] = v; continue }
    wrongLog[k] = {
      ...cur,
      bad: max(cur.bad, v.bad),
      ok: max(cur.ok, v.ok),
      addedAt: Math.min(cur.addedAt, v.addedAt),
      cn: v.lastAt > cur.lastAt ? v.cn : cur.cn,
      lastAt: max(cur.lastAt, v.lastAt),
      lastOk: v.lastAt > cur.lastAt ? v.lastOk : cur.lastOk,
      gradAt: max(cur.gradAt || 0, v.gradAt || 0) || undefined,
    }
  }

  /* ── v4/v5 字段：以前整个漏掉，云端一拉就把本地词状态抹平 ── */
  // 词级状态：同一个词取「最近一次观测」（at 大者），同刻取作答数多的。
  // 不能用 max(S)：答错会把 S 打回 1，取大会把错词永远锁在高强度上。
  const wordState: NonNullable<Progress['wordState']> = { ...(b.wordState || {}) }
  for (const [k, v] of Object.entries(a.wordState || {})) {
    const r = wordState[k]
    if (!r) { wordState[k] = v; continue }
    wordState[k] = (v.at || 0) > (r.at || 0) ? v
      : (v.at || 0) === (r.at || 0) && (v.n || 0) > (r.n || 0) ? v : r
  }

  // 拼写错词（v11）：并集，同一个词取更晚的那天（越近越该练）。
  // 注意不能「取并集就算完」——一边拼对了会删词，另一边还留着旧的错记。
  // 这里没有「拼对」的时间戳可对比，所以宁可留着：多写一个已经会写的词，
  // 成本是多写一遍；漏写一个写不出的词，成本是明天再错一次。
  const spellMiss: NonNullable<Progress['spellMiss']> = { ...(b.spellMiss || {}) }
  for (const [k, v] of Object.entries(a.spellMiss || {})) {
    const r = spellMiss[k]
    if (!r || v > r) spellMiss[k] = v
  }

  // 日账本：同一天取最后写入的那份（同天重做以后一次为准）
  const dayLog: NonNullable<Progress['dayLog']> = { ...(b.dayLog || {}) }
  for (const [k, v] of Object.entries(a.dayLog || {})) {
    const r = dayLog[k]
    if (!r || (v.at || 0) >= (r.at || 0)) dayLog[k] = v
  }

  // 测验记录：按 id 并集（同一场重复上报取分高的那次）
  const tests: NonNullable<Progress['tests']> = [...(b.tests || [])]
  const testIds = new Set(tests.map(t => t.id))
  for (const t of a.tests || []) {
    if (!testIds.has(t.id)) tests.push(t)
  }
  tests.sort((x, y) => (x.at || 0) - (y.at || 0))

  // streakDays/lastDay 跟连续天数大的一方走
  const streakLocal = a.streakDays || 0
  const streakRemote = b.streakDays || 0

  return {
    best,
    attempts,
    wrong,
    wrongLog,
    points: max(a.points, b.points),
    streakDays: Math.max(streakLocal, streakRemote),
    lastDay: streakLocal >= streakRemote ? a.lastDay : b.lastDay,
    badges,
    totalAnswers: max(a.totalAnswers, b.totalAnswers),
    totalRight: max(a.totalRight, b.totalRight),
    history,
    minutes,
    planDone: max(a.planDone, b.planDone),
    learned,
    review,
    reviewDone,
    planLog,
    trioDone,
    passed,
    flow,
    settings: { ...a.settings },
    // v4/v5
    wordState,
    spellMiss,
    dayLog,
    tests,
    // 学习参数与迁移标记：本地优先（每台设备自己调过什么，不该被云端改回去）。
    // 但旧版（cfgRev 对不上）的那份配置要整份作废——否则 2026-10-29 改的新默认值
    // 会被云端快照里的「30 分钟下限 + 爬坡」盖回来，时间死锁原地复活。
    studyCfg: { ...(migrateStudyCfg(b.studyCfg) || {}), ...(migrateStudyCfg(a.studyCfg) || {}) },
    migratedV4: Math.max(a.migratedV4 || 0, b.migratedV4 || 0) || undefined,
    // 爬坡起点：有「完成过的一天」就按最早那天起算，都没完成过才用迁移日。
    // 直接取两边 rampFrom 的较早者不行——迁移日是 V4 上线的日子，
    // 孩子可能十几天后才真正开始，那样爬坡期会被空转掉（见 store.saveDay）
    rampFrom: (() => {
      const firstDone = (p: Progress) =>
        Object.keys(p.dayLog || {}).filter(k => p.dayLog?.[k]?.done).sort()[0] || ''
      const fd = [firstDone(a), firstDone(b)].filter(Boolean).sort()[0]
      return fd || [a.rampFrom, b.rampFrom].filter(Boolean).sort()[0]
    })(),
    // 未结算的当日会话不跨设备：本地有就用本地的
    liveSession: a.liveSession || null,
  }
}

/** 需要保存/更新的判定：内容不同才算（JSON 级比较，进度对象小，代价可忽略） */
export function progressChanged(a: Progress, b: Progress): boolean {
  return JSON.stringify(a) !== JSON.stringify(b)
}

/**
 * 拉云端快照并合并进本地。返回合并后的进度；云端没有/网络不通返回 null（不动本地）。
 *
 * 回推规则（v3.5.1 热修，关键）：只要「云端 ≠ 并集」就立即回推并集——
 * 设备本地数据比云端全时（云端被空快照/旧状态覆盖过），打开应用几秒内
 * 就把云端修回来，不再依赖 15s 定时器（要开满 15 秒）或退出冲刷
 * （pagehide 的 fetch 经常被浏览器掐断）。这是「打开设备 A 恢复云端」
 * 的唯一可靠路径。
 */
export async function pullAndMerge(profileId: string): Promise<Progress | null> {
  const got = await fetchProgressSnapshot(profileId)
  if (!got || !got.data || typeof got.data !== 'object') return null
  const snap = got.data as Progress
  const local = load(profileId)
  const merged = mergeProgress(local, snap as Progress)
  // 断档判定要认 sessions 里的最后练习日：这条线（每日计划）不写 lastDay，
  // 缺了它孩子学到 10-25 也会被判成「断档 22 天」→ 直接进重启档
  if (got.lastActiveDay) {
    if (!merged.lastActiveDay || got.lastActiveDay > merged.lastActiveDay) {
      merged.lastActiveDay = got.lastActiveDay
    }
  }
  // 手速兜底（v7）：sessions 表里近 7 天的秒数/题数。
  // 只在本地日账不足 10 题时才被 perItemSecOf 采用，所以直接覆盖没关系——
  // 下一次拉取必然是更新的 7 天窗口，旧的留着反而会拖后腿。
  // 数值没变就别刷 at：否则每次拉取都算「有差异」，白白把快照推一遍云端。
  if (got.recentPace) {
    const cur = merged.cloudPace
    const same = !!cur && cur.sec === got.recentPace.sec
      && cur.q === got.recentPace.q && cur.days === got.recentPace.days
    if (!same) merged.cloudPace = { ...got.recentPace, at: Date.now() }
  }
  // v3.9.1 清洗：云端快照可能带着历史测试词，合并后、diff 前清掉——
  // 这样 cloudDiffers 检出差异会把清洗版推回云端，本地+云端一次收敛
  purgeTestData(merged)
  const localDiffers = progressChanged(local, merged)
  const cloudDiffers = progressChanged(snap as Progress, merged)
  if (localDiffers) save(merged, profileId)
  if (cloudDiffers && hasLearningData(merged)) void pushProgressSnapshot(profileId, merged)
  if (!localDiffers && !cloudDiffers) return null
  return merged
}
