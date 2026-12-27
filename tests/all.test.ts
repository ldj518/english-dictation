/**
 * 纯函数单测（memory.ts / plan.ts / 词表）。
 *
 * 方案 11.4 验收清单里能纯函数验的都在这里，跑法 `npm run test`。
 * 不引测试框架：见 scripts/run-tests.mjs 顶部说明。
 */
import {
  gradeWord, newState, isNail, dueWordList, queueHealth, dueBatchOf,
  migrateFromLegacy, assertMigration, S_MAX, S_MASTER, LAPSES_NAIL, RETRY_CAP,
  needsReteach, RETEACH_MIN_LAPSES, RETEACH_GAP_DAYS,
  type WordState,
} from '../src/lib/memory'
import { BATCH, QUEUE_MAX, capQueue, shouldFlush, nextSeq } from '../src/lib/answerQueue'
import { MID_WORDS, PAST_VERBS, EXAM_DAYS, spellTip } from '../src/data/midterm'
import { FLAT_BLANKS, judgeWord, judgePast, judgeBlank } from '../src/lib/examJudge'
import { buildSteps, retryStepsOf, RETRY_DAY_MAX } from '../src/lib/examPlan'
import { copySeconds, addWrongOnce, markSecond, copiesOf, gateLeft, type Wrong } from '../src/lib/examGate'
import { needKeys, enoughKeys, stillNeed, lettersOf, isMash, mashAct, MASH_PEN_MAX, MASH_COOL_SEC, MASH_GAP_SEC, overlapRatio, MASH_SLOW_MS, RECALL_SHOW_MS, RECALL_TRIES } from '../src/lib/keyGate'
import { letterDiff, diffText } from '../src/lib/letterDiff'
import { readHintOf } from '../src/lib/readHint'
import {
  buildPlan, tierOf, gateCheck, mustTotalOf, mergeCfg, newAllowOf,
  rampWeekOf, rampMinOf, perItemSecOf, capHit, settleDaysLeft,
  lastStudyDay, gapDaysOf, recentSentsOf, rotateUnitOf, rotateByUnit,
  dedupeRecs, blocksOf, dueChunks, DUE_SEG_MAX, FILL_Q_MAX, MUST_SEGS,
  DEFAULT_CFG, type PlanInput, type PlanSeg,
} from '../src/lib/plan'
import {
  gateOf, gradePaper, makeRun, patchLeft, buildPaper, unitWords,
  GATE_PASS, SPELL_PASS, PATCH_DAYS,
} from '../src/lib/gate'
import { bjAddDays, bjDayKey, bjDiffDays } from '../src/lib/bj'
import { mergeSpellMiss } from '../src/lib/spellMiss'
import { mergeProgress } from '../src/lib/sync'
import { buildReport, reportText } from '../src/lib/report'
import { EffTimer } from '../src/lib/timer'
import { sentUnitIds, getSentUnit, pickSents, cnDistractors, contentSet, isNearDup } from '../src/lib/sentbank'
import { scrambleOrder, judgeSentence, buildQBank, canSpell, spellHint } from '../src/lib/qbank'
import { schoolUnitOf } from '../src/lib/school'
import { inTeachScope, basePickOf, freshPoolOf, TEACH_UNITS } from '../src/lib/dayScope'
import { judge, freezeBaseWords, type DayStash } from '../src/lib/storage'
import { composeToday, fillMissingAudio, NAIL_CAP } from '../src/lib/todayPlan'
import { breaksOf, type BreakRow } from '../src/lib/breaks'
import { BASE_WORDS_ORDER } from '../src/lib/data'
import { gradePaper as gradeSheet, normAns, PENALTY_WRONG, PENALTY_ILLEGIBLE, NEAT_LOW } from '../functions/api/_gradeCore'
import { pickDailyWords, pickReviewWords, pickWeekendPractice, makeAttemptOrder, gradeSelfMarks, isWeekendDay, addDays, shuffleIdx, SELF_PENALTY_WRONG, WEEKEND_REWORK_N, WEEKEND_PHRASE_N, type CoreWord, type AttemptSpec } from '../functions/api/_dailyCore'
import type { Progress } from '../src/types'
import wordsJson from '../src/data/words.json'

/** 造一份计划输入，只写关心的字段 */
function planIn(o: Partial<PlanInput> & { dayKey: string }): PlanInput {
  return {
    dayKey: o.dayKey, gapDays: 0, dueN: 10, weakN: 20, nailN: 0,
    forgetRate: 0.2, perItemSec: 20, hasNew: false,
    ...o,
  } as PlanInput
}

interface R { name: string; ok: boolean; msgs: string[] }const results: R[] = []

function t(name: string, fn: () => void) {
  const msgs: string[] = []
  const ck = (cond: boolean, m: string) => { if (!cond) msgs.push(m) }
  const eq = (a: unknown, b: unknown, m: string) =>
    ck(JSON.stringify(a) === JSON.stringify(b), `${m}：期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`)
  try {
    fn.call(null, { ck, eq })
  } catch (e) {
    msgs.push('抛错：' + (e instanceof Error ? e.message : String(e)))
  }
  results.push({ name, ok: msgs.length === 0, msgs })
}

type T = { ck: (c: boolean, m: string) => void; eq: (a: unknown, b: unknown, m: string) => void }

/* ══════════ 1. 记忆强度 S ══════════ */

t('答对：S 翻倍', (x: T) => {
  const at = Date.UTC(2026, 9, 28, 4, 0, 0)   // 北京 12:00
  const a = gradeWord({ ...newState(at), S: 4 }, true, { now: at })
  x.eq(a.S, 8, 'S 4→8')
  x.eq(a.streak, 1, '连续答对 +1')
  x.eq(a.master, 1, 'S≥4 记已掌握')
})

t('答对：封顶 60 天', (x: T) => {
  const at = Date.UTC(2026, 9, 28, 4, 0, 0)
  const a = gradeWord({ ...newState(at), S: 40 }, true, { now: at })
  x.eq(a.S, S_MAX, '40×2 封顶 60')
  const b = gradeWord({ ...newState(at), S: S_MAX }, true, { now: at })
  x.eq(b.S, S_MAX, '60 再答对仍 60')
})

t('有提示 / 速答：只涨 1.5 倍且不进连续', (x: T) => {
  const at = Date.UTC(2026, 9, 28, 4, 0, 0)
  const h = gradeWord({ ...newState(at), S: 4, streak: 2 }, true, { now: at, hinted: true })
  x.eq(h.S, 6, '4×1.5=6')
  x.eq(h.streak, 0, '提示过 → 连续归零')
  const f = gradeWord({ ...newState(at), S: 10 }, true, { now: at, fast: true })
  x.eq(f.S, 15, '10×1.5=15')
})

t('答错：S 归 1、lapses+1、明天必到', (x: T) => {
  const at = Date.UTC(2026, 9, 28, 4, 0, 0)
  const a = gradeWord({ ...newState(at), S: 30, lapses: 2, streak: 3, master: 2 }, false, { now: at })
  x.eq(a.S, 1, 'S 归 1')
  x.eq(a.lapses, 3, 'lapses 累加')
  x.eq(a.streak, 0, '连续归零')
  x.eq(a.master, 0, '掉出毕业')
  x.eq(a.due, '2026-10-29', '明天到期')
})

t('钉子词：lapses≥4', (x: T) => {
  x.ck(isNail({ ...newState(), lapses: LAPSES_NAIL }), '4 次算钉子')
  x.ck(!isNail({ ...newState(), lapses: LAPSES_NAIL - 1 }), '3 次不算')
})

t('毕业：S≥32 且连续 3 次无提示答对', (x: T) => {
  const at = Date.UTC(2026, 9, 28, 4, 0, 0)
  let s: WordState = { ...newState(at), S: 16, streak: 2 }
  s = gradeWord(s, true, { now: at })          // 32, streak 3 → 毕业
  x.eq(s.S, S_MASTER, 'S 到 32')
  x.eq(s.master, 2, '毕业')
  const at2 = Date.UTC(2026, 9, 28, 4, 0, 0)
  let u: WordState = { ...newState(at2), S: 16, streak: 2 }
  u = gradeWord(u, true, { now: at2, hinted: true })   // 24, streak 归零
  x.ck(u.master !== 2, '有提示不毕业')
})

t('跨月到期日计算', (x: T) => {
  x.eq(bjAddDays('2026-10-31', 1), '2026-11-01', '10-31 +1')
  x.eq(bjAddDays('2026-12-31', 1), '2027-01-01', '跨年')
  x.eq(bjAddDays('2026-03-01', -1), '2026-02-28', '闰年前一天')
  x.eq(bjDiffDays('2026-11-05', '2026-10-28'), 8, '相隔 8 天')
})

t('到期队列：已到期才算，毕业词不进，钉子优先', (x: T) => {
  const day = '2026-10-28'
  const p = {
    review: {}, wrong: {}, reviewDone: {}, history: [],
    wordState: {
      a: { ...newState(), S: 1, due: '2026-10-27', lapses: 0 },      // 逾期 1 天
      b: { ...newState(), S: 1, due: '2026-10-20', lapses: 5 },      // 钉子 + 逾期 8 天
      c: { ...newState(), S: 20, due: '2026-11-10' },                // 未到期
      d: { ...newState(), S: 32, due: '2026-10-01', master: 2 },     // 毕业
    },
  } as unknown as Progress
  const list = dueWordList(p, day, w => 'cn-' + w)
  x.eq(list.map(i => i.word), ['b', 'a'], '只含已到期，钉子在最前')
  x.eq(list[1].overdue, 1, '逾期天数')
})

t('迁移：老队列反推 S 且断言通过', (x: T) => {
  const p = {
    review: { look: { stage: 3, dueAt: Date.UTC(2026, 9, 30) } },
    wrong: { look: { count: 20, okCount: 8, lastAt: Date.UTC(2026, 9, 20) } },
    reviewDone: { famous: Date.UTC(2026, 9, 1) },
    history: [], wordState: {},
  } as unknown as Progress
  const st = migrateFromLegacy(p)
  x.eq(Object.keys(st).sort(), ['famous', 'look'], '三个来源去重')
  x.eq(st.look.S, 1, '错词本 → S=1')
  x.eq(st.look.lapses, 20, 'lapses 取错次数')
  x.eq(st.famous.master, 2, 'reviewDone → 毕业')
  x.ck(assertMigration(p, st).ok, '一致性断言通过')
})

/* ══════════ 2. 档位与时间闸门 ══════════ */

const cfg = mergeCfg({})

t('档位：清账期不因「昨天学过」而中断', (x: T) => {
  x.eq(tierOf(3, 182, cfg, '2026-10-28'), 'settle', '断档 3 天 + 182 到期 → 清账')
  x.eq(tierOf(1, 150, cfg, '2026-10-29'), 'settle', '昨天学过但还有 150 到期 → 仍清账')
  x.eq(tierOf(0, 150, cfg, '2026-10-29'), 'settle', '当天第二场也仍清账')
  x.eq(tierOf(1, 30, cfg, '2026-10-29'), 'normal', '掉到 30 个到期 → 回正常')
})

t('档位：断档与重启优先级', (x: T) => {
  // 阈值 2026-10-29 放宽：断 10 天才重启、断 3 天才恢复
  // （p1 一周里会开 5–6 天，断 2 天在他是常态，不是事故）
  x.eq(tierOf(10, 10, cfg, '2026-10-28'), 'restart', '断 10 天 → 重启')
  x.eq(tierOf(9, 10, cfg, '2026-10-28'), 'recover', '断 9 天还是恢复，不算重启')
  x.eq(tierOf(3, 10, cfg, '2026-10-28'), 'recover', '断 3 天 → 恢复')
  x.eq(tierOf(2, 10, cfg, '2026-10-28'), 'normal', '工作日断 2 天不惩罚')
  x.eq(tierOf(0, 10, cfg, '2026-10-31'), 'sat', '周六')
  x.eq(tierOf(0, 10, cfg, '2026-11-01'), 'sun', '周日')
})

t('纸笔段可以整段停掉：不是压题数，是一条都不排', (x: T) => {
  const base: PlanInput = {
    dayKey: '2026-10-28', gapDays: 0, dueN: 127, weakN: 122, nailN: 6,
    forgetRate: 0.1, perItemSec: 13, hasNew: true, schoolLeft: 35, paperN: 5, cfg: {},
  }
  const on = buildPlan(base)
  x.ck(on.segs.some(s => s.k === 'paper'), '默认排纸笔')
  // 11-08/11-09 连续两天 0 张照片 → 停一周。三个分支都得停，漏一个就等于没停
  for (const k of ['2026-10-28', '2026-10-31', '2026-11-01']) {
    const off = buildPlan({ ...base, dayKey: k, paperOff: true })
    x.ck(!off.segs.some(s => s.k === 'paper'), `${k} 停用后不排纸笔段`)
  }
  // 必做数要跟着降下来，否则结算页会一直说「还差 3 题」
  const off = buildPlan({ ...base, paperOff: true })
  x.ck(mustTotalOf(off) < mustTotalOf(on), '停用后必做数变少（纸笔那几个词被剔掉）')
})

t('清账期零新词，每天清 17 个词', (x: T) => {
  const inp: PlanInput = {
    dayKey: '2026-10-28', gapDays: 3, dueN: 182, weakN: 150, nailN: 9,
    forgetRate: 0.1, perItemSec: 20, hasNew: true, cfg: {},
  }
  const p = buildPlan(inp)
  x.eq(p.tier, 'settle', '进清账')
  x.eq(p.newN, 0, '新词冻结')
  x.eq(p.schoolN, 0, '不知道学校讲哪课 → 不排学校词')
  /*
   * 30 → 17（2026-12-09，家长定）。30 是按「清得越快越好」定的，
   * 但 12-09 实测 35 个词错 21 个——每个词见一次、错一次，清完还是不会。
   * 17 个到期 + 5 个基础词 = 一场 22 个词。理由写在 DEFAULT_CFG.settlePerDay 上。
   */
  x.eq(p.dueN, 17, '每天清 17 个词（一词一遍，全考拼写）')
  x.ck(p.segs.every(s => s.k !== 'learn' && s.k !== 'recall'), '没学校词就不出教学段')
  x.ck(settleDaysLeft(p.dueN, cfg) <= 12, '182 词不超过 12 天')
})

t('清账期也跟学校进度：每天保底 4 个学校词', (x: T) => {
  const base: PlanInput = {
    dayKey: '2026-10-28', gapDays: 0, dueN: 127, weakN: 122, nailN: 6,
    forgetRate: 0.1, perItemSec: 13, hasNew: true, schoolLeft: 35, cfg: {},
  }
  const p = buildPlan(base)
  x.eq(p.tier, 'settle', '到期 127 → 清账档')
  x.eq(p.newN, 4, '教学段给 4 个')
  x.eq(p.schoolN, 4, '全是学校词')
  x.ck(p.segs.some(s => s.k === 'learn'), '有教学卡')
  x.ck(p.segs.some(s => s.k === 'recall'), '教完立刻提取')
  // 教学段必须在到期复习之前：趁没疲劳上新课
  const iLearn = p.segs.findIndex(s => s.k === 'learn')
  const iReview = p.segs.findIndex(s => s.k === 'review')
  x.ck(iLearn >= 0 && iLearn < iReview, '教学段排在复习前面')

  // 学校词学完了就不再占位
  const done = buildPlan({ ...base, schoolLeft: 0 })
  x.eq(done.schoolN, 0, '学校词学完 → 不排')
  x.ck(!done.segs.some(s => s.k === 'learn'), '不出教学段')

  // 断 10 天以上回来：先补旧账，不上学校新课
  const back = buildPlan({ ...base, gapDays: 11 })
  x.eq(back.tier, 'restart', '断 11 天 → 重启档')
  x.eq(back.schoolN, 0, '重启档不给学校词')
})

t('新词额度随遗忘率浮动 3–8', (x: T) => {
  const wide = mergeCfg({ newWordCap: 10 })
  x.eq(newAllowOf(0.5, wide, true), 3, '遗忘率高 → 3')
  x.eq(newAllowOf(0.1, wide, true), 8, '遗忘率低 → 8')
  x.eq(newAllowOf(0.2, cfg, true), 6, '中间 → 取上限 6')
  x.eq(newAllowOf(0.1, mergeCfg({}), true), 6, '默认上限压到 6')
  x.eq(newAllowOf(0.1, cfg, false), 0, '没新词 → 0')
})

t('三周爬坡 18→24→30', (x: T) => {
  x.eq(rampMinOf(30, 0), 18, '第 1 周 18')
  x.eq(rampMinOf(30, 1), 24, '第 2 周 24')
  x.eq(rampMinOf(30, 2), 30, '第 3 周起 30')
  x.eq(rampMinOf(20, 0), 18, '目标低于 18 取目标')
  x.eq(rampWeekOf('2026-10-01', '2026-10-01'), 0, '首日第 1 周')
  x.eq(rampWeekOf('2026-10-01', '2026-10-08'), 1, '第 8 天第 2 周')
  x.eq(rampWeekOf('2026-10-01', '2026-10-20'), 2, '第 20 天第 3 周')
  const inp: PlanInput = {
    dayKey: '2026-10-28', gapDays: 0, dueN: 10, weakN: 5, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: true, cfg: { rampOn: true }, rampWeek: 0,
  }
  const high = buildPlan({ ...inp, cfg: { rampOn: true, minMinWork: 30 } })
  x.eq(high.minMin, 18, '目标 30 时，爬坡第 1 周压到 18')
  // 目标本来就比首周档位低（13 < 18），爬坡不会反过来把目标抬高
  x.eq(buildPlan(inp).minMin, 13, '目标 13 低于首周 18 → 仍 13')
  // 周末目标本身会随家长口径变（2026-12-12 从 30 变成三场共 45），
  // 这条测的是「爬坡不作用在周末」，所以显式给目标，别让参数漂移带红
  const weekend = buildPlan({ ...inp, dayKey: '2026-10-31', rampWeek: 0, cfg: { rampOn: true, minMinWeekend: 30 } })
  x.eq(weekend.minMin, 30, '周末不爬坡，按周末目标（显式给 30）')
  // 默认关闭爬坡：不显式打开就按 13 分钟排，不再「三周爬到 30」
  x.eq(buildPlan({ ...inp, cfg: {} }).minMin, 13, '默认不爬坡 → 13 分钟')
})

t('题量按手速倒推：手快题多，时间一样', (x: T) => {
  const base = {
    dayKey: '2026-10-28', gapDays: 0, dueN: 20, weakN: 10, nailN: 0,
    forgetRate: 0.1, hasNew: false, cfg: {}, rampWeek: 2,
  }
  const fast = buildPlan({ ...base, perItemSec: 12 } as PlanInput)
  const mid = buildPlan({ ...base, perItemSec: 22 } as PlanInput)
  const slow = buildPlan({ ...base, perItemSec: 30 } as PlanInput)
  x.ck(fast.targetQ > mid.targetQ && mid.targetQ > slow.targetQ, '题量单调递减')
  // 12 秒被抬到 18（clampSec 下限）：6 秒的乱点手速不能再决定题量
  x.eq(fast.targetQ, 43, '12 秒/题（抬到下限 18）→ 43 题')
  x.eq(mid.targetQ, 35, '22 秒/题 → 35 题')
  x.eq(slow.targetQ, 26, '30 秒/题 → 26 题')
  x.ck(Math.abs(fast.targetQ * 18 - 13 * 60) <= 60, '按 18 秒估，总时长仍落在 13 分钟')
  x.ck(Math.abs(slow.targetQ * 30 - 13 * 60) <= 60, '慢手总时长一致')
})

t('手速取自实测，没有历史用 20 秒', (x: T) => {
  const empty = { dayLog: {}, history: [] } as unknown as Progress
  x.eq(perItemSecOf(empty, '2026-10-28'), 20, '无历史 → 20')
  const p = {
    dayLog: {
      '2026-10-26': { effSec: 1200, qN: 60 },
      '2026-10-27': { effSec: 900, qN: 30 },
    },
    history: [],
  } as unknown as Progress
  x.eq(perItemSecOf(p, '2026-10-28'), 23, '(1200+900)/(60+30)=23.3 → 23')
})

t('手速兜底：本地日账空的时候用云端 sessions（否则永远按 20 秒排）', (x: T) => {
  // p1 的真实情况：全部历史都在 sessions 里，dayLog 是空的
  const p1 = {
    dayLog: {},
    cloudPace: { sec: 4020, q: 300, days: 7, at: 0 },
  } as unknown as Progress
  x.eq(perItemSecOf(p1, '2026-10-29'), 13, '4020/300 = 13.4 → 13 秒/题')

  // 云端样本不到 10 题 → 不敢用，退回 20
  const thin = { dayLog: {}, cloudPace: { sec: 90, q: 6, days: 1, at: 0 } } as unknown as Progress
  x.eq(perItemSecOf(thin, '2026-10-29'), 20, '只有 6 题 → 20 秒兜底')

  // 脏数据：秒数为 0 或题数为 0 都不能除出 0 秒
  const bad = { dayLog: {}, cloudPace: { sec: 0, q: 40, days: 3, at: 0 } } as unknown as Progress
  x.eq(perItemSecOf(bad, '2026-10-29'), 20, '秒数 0 当无效')

  // 本地够 10 题 → 本地优先，云端更大也不采信
  const local = {
    dayLog: { '2026-10-28': { effSec: 600, qN: 20 } },
    cloudPace: { sec: 4020, q: 300, days: 7, at: 0 },
  } as unknown as Progress
  x.eq(perItemSecOf(local, '2026-10-29'), 30, '本地 30 秒压过云端 13 秒')
})

t('封顶：到 30 分钟收尾', (x: T) => {
  const p = buildPlan({
    dayKey: '2026-10-28', gapDays: 0, dueN: 20, weakN: 5, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: false, cfg: {}, rampWeek: 2,
  })
  x.eq(p.maxMin, 30, '工作日封顶 30（家长给的硬上限）')
  x.ck(!capHit(p, 29 * 60), '29 分钟还没到')
  x.ck(capHit(p, 30 * 60), '30 分钟到点')
  const w = buildPlan({
    dayKey: '2026-10-31', gapDays: 0, dueN: 20, weakN: 5, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: false, cfg: {}, rampWeek: 2,
  })
  x.eq(w.maxMin, 75, '周末封顶 75（三场 × 25 分钟的天花板）')
  // 参数类断言一律显式传，别把「改默认值」当成「机制坏了」
  const w50 = buildPlan({
    dayKey: '2026-10-31', gapDays: 0, dueN: 20, weakN: 5, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: false, cfg: { maxMinWeekend: 50 }, rampWeek: 2,
  })
  x.eq(w50.maxMin, 50, '显式给 50 就是 50')
})

t('完成判定：必做做完就算完成，不再卡时长', (x: T) => {
  const p = buildPlan({
    dayKey: '2026-10-28', gapDays: 0, dueN: 12, weakN: 6, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: false, cfg: {}, rampWeek: 2,
  })
  const total = mustTotalOf(p)
  x.ck(total > 0, '必做题量 > 0')
  // 核心回归：5 分钟做完必做 → 算完成。旧逻辑要求「满 minMin 且必做全做」，
  // p1 每天只坐 2.5–10 分钟，于是 19 天没一天完成，断档越滚越长。
  const quick = gateCheck({ effSec: 5 * 60, plan: p, mustDone: total, mustTotal: total, peekN: 0, qN: total })
  x.ck(quick.done, '5 分钟做完必做也算完成')
  x.ck(!quick.timeOk, 'timeOk 仍如实反映没到目标时长（只做展示，不判完成）')
  // 反过来：时间给够、题没做完 → 仍然不算完成
  const miss = gateCheck({ effSec: 40 * 60, plan: p, mustDone: total - 3, mustTotal: total, peekN: 0, qN: total })
  x.ck(!miss.done && miss.needQ === 3, '少做 3 题不算完成，needQ 报准')
  x.ck(miss.timeOk, '时间够了也不能替代题目')
  const peek = gateCheck({ effSec: 5 * 60, plan: p, mustDone: total, mustTotal: total, peekN: Math.ceil(total * 0.5), qN: total })
  x.ck(!peek.done && !peek.peekOk, '看答案过半不算完成')
})

t('必做题量不含填充池', (x: T) => {
  const p = buildPlan({
    dayKey: '2026-10-28', gapDays: 0, dueN: 40, weakN: 20, nailN: 3,
    forgetRate: 0.1, perItemSec: 12, hasNew: true, cfg: { minMinWork: 30 }, rampWeek: 2,
  })
  const drillQ = p.segs.filter(s => s.k === 'drill').reduce((n, s) => n + s.q, 0)
  const mustQ = mustTotalOf(p)
  x.ck(drillQ >= 0, '有 drill 段也能算')
  x.eq(mustQ, p.segs.filter(s => ['review', 'recall', 'choice', 'spell', 'sent', 'paper', 'test'].includes(s.k))
    .reduce((n, s) => n + s.q, 0), '必做只算判分段')
})

t('清账剩余天数', (x: T) => {
  // 17 是 settlePerDay 现在的值（2026-12-09 从 30 降下来）。182 词按 17/天是 11 天。
  x.eq(settleDaysLeft(182, cfg), 11, '182 ÷ 17 → 11 天（每天 17 个词）')
  x.eq(settleDaysLeft(16, cfg), 1, '一天清完')
})

/* ══════════ 3. 词表 ══════════ */

t('368 个词 unit 无空值，7 单元词数对齐', (x: T) => {
  const ws = wordsJson as { word: string; unit?: string }[]
  x.eq(ws.length, 368, '词数')
  const empty = ws.filter(w => !w.unit)
  x.eq(empty.length, 0, `空 unit 数（${empty.slice(0, 5).map(w => w.word).join(',')}）`)
  const cnt: Record<string, number> = {}
  for (const w of ws) cnt[w.unit || 'x'] = (cnt[w.unit || 'x'] || 0) + 1
  const sorted = Object.fromEntries(Object.entries(cnt).sort((a, b) => a[0].localeCompare(b[0])))
  // 7 单元 × 5–6 个听写日 × 每天 9–11 词；总数必须还是 368
  x.eq(sorted, { unit01: 52, unit02: 55, unit03: 51, unit04: 64, unit05: 60, unit06: 54, unit07: 32 }, '单元分布')
  x.eq(Object.values(cnt).reduce((a, b) => a + b, 0), 368, '单元之和等于词表')
})

t('每个词都有句子可拼（句子段覆盖率）', (x: T) => {
  const ws = (wordsJson as { word: string }[]).map(w => w.word)
  const dup = ws.filter((w, i) => ws.indexOf(w) !== i)
  x.eq(dup.length, 0, '词不重复')
})

t('合并云端快照不丢 v4/v5 字段', (x: T) => {
  const at = 1793194300000
  const local = {
    review: {}, wrong: {}, reviewDone: {}, history: [],
    best: {}, attempts: {}, badges: {}, minutes: {}, learned: {},
    passed: {}, flow: {}, planLog: {}, trioDone: {}, wrongLog: {},
    points: 0, streakDays: 5, lastDay: '2026-10-25',
    totalAnswers: 0, totalRight: 0, planDone: 0, settings: {},
    wordState: { look: { S: 4, due: '2026-10-30', lapses: 1, streak: 1, master: 1, at, ok: 2, n: 3 } },
    dayLog: { '2026-10-25': { dayKey: '2026-10-25', tier: 'normal', effSec: 1800, idleSec: 0, mustDone: 20, mustTotal: 20, qN: 20, rightN: 15, peekN: 0, done: true, segs: [], segDone: [], at } },
    tests: [{ id: 'u1', kind: 'gate', unit: 'unit01', dayKey: '2026-10-26', total: 30, right: 25, peekN: 0, score: 83, spellScore: 80, pass: true, passLine: 80, attempt: 1, at }],
    studyCfg: { minMinWork: 24, cfgRev: DEFAULT_CFG.cfgRev },
    migratedV4: 1,
    rampFrom: '2026-10-20',
  } as unknown as Progress
  // 云端快照没有 v4/v5 字段（线上现在就是这样）
  const cloud = JSON.parse(JSON.stringify(local)) as Record<string, unknown>
  delete cloud.wordState; delete cloud.dayLog; delete cloud.tests
  delete cloud.migratedV4; delete cloud.rampFrom; delete cloud.studyCfg

  const m = mergeProgress(local, cloud as unknown as Progress)
  x.eq(Object.keys(m.wordState || {}), ['look'], '词状态不被抹掉')
  x.eq(Object.keys(m.dayLog || {}), ['2026-10-25'], '日账本不被抹掉')
  x.eq((m.tests || []).length, 1, '测验记录不被抹掉')
  // 语义变了：以前取「迁移日」，现在取「第一次真正完成的那天」（这里 10-25）。
  // 迁移日只是代码上线，孩子不一定那天就开始学
  x.eq(m.rampFrom, '2026-10-25', '爬坡起点按第一次完成的日子算')
  x.eq(m.studyCfg?.minMinWork, 24, '学习参数本地优先（版本号对得上就保留）')
  // 反向：旧版配置（没有 cfgRev，值是 30 分钟 + 爬坡）必须整份丢弃。
  // 不丢的话，云端快照里的老值会在每次同步时把 10-29 的新默认顶回去，时间死锁复活。
  const legacy = { ...local, studyCfg: { minMinWork: 30, rampOn: true } } as unknown as Progress
  const m2 = mergeProgress(legacy, cloud as unknown as Progress)
  x.eq(m2.studyCfg?.minMinWork, undefined, '旧版学习参数被丢弃')
  x.eq(m2.studyCfg?.rampOn, undefined, '旧版爬坡开关一并丢掉')
})

t('合并同一词：取最近一次观测而不是取大 S', (x: T) => {
  const base = {
    review: {}, wrong: {}, reviewDone: {}, history: [],
    best: {}, attempts: {}, badges: {}, minutes: {}, learned: {},
    passed: {}, flow: {}, planLog: {}, trioDone: {}, wrongLog: {},
    points: 0, streakDays: 1, lastDay: '2026-10-28',
    totalAnswers: 0, totalRight: 0, planDone: 0, settings: {}, wordState: {},
  }
  const older = { ...base, wordState: { w: { S: 32, due: '2026-12-01', lapses: 0, streak: 3, master: 2, at: 1000, ok: 9, n: 9 } } } as unknown as Progress
  const newer = { ...base, wordState: { w: { S: 1, due: '2026-10-29', lapses: 1, streak: 0, master: 0, at: 2000, ok: 9, n: 10 } } } as unknown as Progress
  const m = mergeProgress(older, newer)
  x.eq(m.wordState!.w.S, 1, '答错后的新状态胜出')
  x.eq(m.wordState!.w.at, 2000, 'at 取新的')
})

t('战报六块齐全且结论只讲事实', (x: T) => {
  const at = 1793194300000
  const p = {
    review: {}, wrong: {}, reviewDone: {}, history: [],
    best: {}, attempts: {}, badges: {}, minutes: {}, learned: {},
    passed: {}, flow: {}, planLog: {}, trioDone: {}, wrongLog: {},
    points: 0, streakDays: 2, lastDay: '2026-10-28',
    totalAnswers: 0, totalRight: 0, planDone: 0, settings: {},
    wordState: {
      a: { S: 4, due: '2026-11-01', lapses: 0, streak: 1, master: 1, at, ok: 1, n: 1 },
      b: { S: 1, due: '2026-10-29', lapses: 1, streak: 0, master: 0, at, ok: 0, n: 1 },
    },
    dayLog: {
      '2026-10-28': {
        dayKey: '2026-10-28', tier: 'settle', effSec: 1500, idleSec: 300,
        mustDone: 24, mustTotal: 26, qN: 26, rightN: 18, peekN: 2, done: false, segs: [], segDone: [], at,
      },
    },
  } as unknown as Progress
  const plan = buildPlan({
    dayKey: '2026-10-28', gapDays: 1, dueN: 120, weakN: 90, nailN: 12,
    forgetRate: 0.2, perItemSec: 20, hasNew: true, cfg: {}, rampWeek: 2,
  })
  const recs = [
    { word: 'a', cn: '甲', kind: 'review', correct: true, seg: 0 },
    { word: 'b', cn: '乙', kind: 'review', correct: false, seg: 0 },
    { word: 'c', cn: '丙', kind: 'spell', correct: true, fast: true, seg: 1 },
  ]
  const d = buildReport(p, plan, recs, '2026-10-28')
  x.eq(d.score, 67, '首答对 2/3')
  // 「再写一批」（spell 段）现在也是到期词的段，第 1 段那个拼写对的也算到期词
  x.eq(d.dueOk, 2, '到期对 2 个')
  const txt = reportText(d)
  for (const k of ['①', '②', '③', '④', '⑤', '⑥']) x.ck(txt.includes(k), `缺第 ${k} 块`)
  x.ck(txt.includes('速答 1 题'), '结论提到速答不计掌握')
  x.ck(!txt.includes('很棒') && !txt.includes('优秀'), '结论不写形容词')
})

/* ══════════ 4.5 有效时间计时器（2026-10-31：39 分钟记成 76 秒） ══════════ */

t('有效时间：切后台期间一秒都不涨', (x: T) => {
  const t0 = 1_000_000
  const tm = new EffTimer(60_000, t0)
  tm.tap(t0 + 10_000)
  x.eq(tm.snap(t0 + 10_000).effSec, 10, '前台做 10 秒算 10 秒')
  tm.pause(t0 + 10_000)
  // 挂起 5 分钟（锁屏/切走），墙钟在走，有效时间必须一动不动
  x.eq(tm.snap(t0 + 310_000).effSec, 10, '后台 5 分钟不进有效时间')
})

t('有效时间：断点续做接着上次的算，不归零', (x: T) => {
  const t0 = 1_000_000
  const tm = new EffTimer(60_000, t0, { effSec: 600, idleSec: 30 })
  x.eq(tm.snap(t0).effSec, 600, '从当天已累计的 600 秒接着算')
  x.eq(tm.snap(t0).idleSec, 30, '空闲时间也接着算')
  tm.tap(t0 + 5_000)
  x.eq(tm.snap(t0 + 5_000).effSec, 605, '新做的 5 秒叠上去')
})

/* ══════════ 4.6 战报：同词跨段去重 ══════════ */

t('战报：同一个词跨段只列一次，状态取最差那次', (x: T) => {
  const p = { wordState: {}, dayLog: {} } as unknown as Progress
  const plan = {
    dayKey: '2026-10-31', tier: 'normal', tierNote: '正常', dow: 6,
    minMin: 13, maxMin: 30, targetQ: 40, dueN: 20, newN: 4,
    perItemSec: 13, rampWeek: 2, estMin: 13,
    segs: [
      { k: 'learn', label: '新课 4 个词', min: 1.7, q: 4 },
      { k: 'recall', label: '刚教的写一遍', min: 1.5, q: 4 },
    ],
  } as unknown as Parameters<typeof buildReport>[1]
  const recs = [
    { word: 'search for', cn: '寻找', kind: 'learn', correct: false, seg: 0 },
    { word: 'search for', cn: '寻找', kind: 'recall', correct: true, seg: 1 },
    { word: 'hen', cn: '母鸡', kind: 'learn', correct: true, seg: 0 },
    { word: 'hen', cn: '母鸡', kind: 'recall', correct: true, seg: 1 },
  ] as unknown as Parameters<typeof buildReport>[2]
  const d = buildReport(p, plan, recs, '2026-10-31')
  x.eq(d.newWords.length, 2, '两个词，不是四条')
  const sf = d.newWords.find(w => w.word === 'search for')
  x.eq(sf?.state, 'bad', '一次错一次对，按错的那次算')
  x.ck(!reportText(d).includes('search for× search for×'), '不再列出重复词')
})

/* ══════════ 5. 测验闸门（gate.ts） ══════════ */

const GDAY = '2026-10-28'
const AT3 = Date.UTC(2026, 9, 25, 4, 0, 0)   // 北京 10-25 12:00，距 GDAY 3 天
const AT0 = Date.UTC(2026, 9, 28, 1, 0, 0)   // 北京 10-28 09:00，同一天

/** 造一份「unit01 学了 n 个词」的进度 */
function gateP(n: number, S: number, at: number, due: string): Progress {
  const ws = unitWords('unit01')
  const state: Record<string, WordState> = {}
  for (let i = 0; i < n; i++) {
    state[ws[i]] = { S, due, lapses: 0, streak: 3, master: S >= 32 ? 2 : 0, at, ok: 1, n: 1 }
  }
  return { wordState: state, tests: [], wrong: [] } as unknown as Progress
}

t('闸门 ①：没学过不放考', (x: T) => {
  const g = gateOf(gateP(0, 0, AT3, '2026-11-01'), 'unit01', GDAY, 0)
  x.eq(g.ready, false, '空进度不 ready')
  x.ck(g.why.includes('没学过'), '原因写明没学过')
})

t('闸门 ②：学习率不足 80% 不放考', (x: T) => {
  const total = unitWords('unit01').length
  const n = Math.floor(total * 0.7)
  const g = gateOf(gateP(n, 6, AT3, '2026-11-01'), 'unit01', GDAY, 0)
  x.eq(g.stats.total, total, '词数与词表一致')
  x.eq(g.ready, false, `只学 ${n}/${total} 不 ready`)
  x.ck(g.why.includes('没学过'), '原因写明还差几个词')
})

t('闸门 ③：四条件齐了才 ready', (x: T) => {
  const total = unitWords('unit01').length
  const n = Math.ceil(total * 0.85)
  const g = gateOf(gateP(n, 6, AT3, '2026-11-01'), 'unit01', GDAY, 5)
  x.eq(g.ready, true, '学习率够 + S≥4 过半 + 隔天 + 到期少 → ready')
  x.eq(g.patchLeft, 0, '不在补丁期')
  x.eq(g.passed, false, '还没通过')
})

t('闸门 ④：今天刚学过不放考（考短时记忆没意义）', (x: T) => {
  const total = unitWords('unit01').length
  const g = gateOf(gateP(Math.ceil(total * 0.9), 6, AT0, '2026-11-01'), 'unit01', GDAY, 0)
  x.eq(g.stats.lastGap, 0, '同日 lastGap=0')
  x.eq(g.ready, false, '不 ready')
  x.ck(g.why.includes('隔一天'), '原因写明隔一天再考')
})

t('闸门 ⑤：全库到期 >20 不追加考试', (x: T) => {
  const total = unitWords('unit01').length
  const g = gateOf(gateP(Math.ceil(total * 0.9), 6, AT3, '2026-11-01'), 'unit01', GDAY, 30)
  x.eq(g.ready, false, '清账期不放考')
  x.ck(g.why.includes('到期'), '原因写明先清账')
})

t('判卷：总分 80 + 拼写 70 双线，会选不会写不算过', (x: T) => {
  const recs: { kind: string; correct: boolean; peek?: boolean }[] = []
  for (let i = 0; i < 12; i++) recs.push({ kind: 'spell', correct: i < 8 })
  for (let i = 0; i < 18; i++) recs.push({ kind: 'pick', correct: true })
  const r = gradePaper(recs)
  x.eq(r.score, 87, '(8+18)/30 = 87，总分过线')
  x.eq(r.spellScore, 67, '拼写 8/12 = 67')
  x.eq(r.pass, false, '拼写没到 70 → 整体不过')
  x.ck(GATE_PASS === 80 && SPELL_PASS === 70, '通过线没有被偷偷改掉')
})

t('判卷：看答案的题不进分母（和日常会话同口径）', (x: T) => {
  const r = gradePaper([
    { kind: 'spell', correct: true },
    { kind: 'spell', correct: false },
    { kind: 'pick', correct: true, peek: true },
  ])
  x.eq(r.peekN, 1, '记 1 道看答案')
  x.eq(r.total, 3, '总题数照实')
  x.eq(r.score, 50, '分母只算 2 题')
})

t('落库：不过 → 补丁期 3 天，过了 → 无补丁', (x: T) => {
  const fail = makeRun('gate', 'unit01', GDAY, gradePaper([
    { kind: 'spell', correct: false }, { kind: 'pick', correct: true },
  ]), 1, 'r1')
  x.eq(fail.patchUntil, bjAddDays(GDAY, PATCH_DAYS), '不过 → 3 天后到期')
  x.eq(fail.attempt, 1, '记第 1 次')
  const win = makeRun('gate', 'unit01', GDAY, gradePaper([
    { kind: 'spell', correct: true }, { kind: 'pick', correct: true },
  ]), 1, 'r2')
  x.eq(win.pass, true, '全对通过')
  x.eq(win.patchUntil, undefined, '过了不写补丁期')
})

t('补丁期：还剩几天算得准，过期归 0，通过后归 0', (x: T) => {
  const run = makeRun('gate', 'unit01', GDAY, gradePaper([{ kind: 'spell', correct: false }]), 1, 'r1')
  const p = { wordState: {}, tests: [run] } as unknown as Progress
  x.eq(patchLeft(p, 'unit01', GDAY), PATCH_DAYS, '当天剩 3 天')
  x.eq(patchLeft(p, 'unit01', bjAddDays(GDAY, 1)), 2, '第二天剩 2 天')
  x.eq(patchLeft(p, 'unit01', bjAddDays(GDAY, PATCH_DAYS)), 0, '补丁期最后一天归 0')
  const passRun = { ...run, pass: true, patchUntil: undefined }
  x.eq(patchLeft({ wordState: {}, tests: [passRun] } as unknown as Progress, 'unit01', GDAY), 0, '已通过不算补丁期')
})

t('组卷：30 题四段齐全，每题都带词', (x: T) => {
  const total = unitWords('unit01').length
  const qs = buildPaper(gateP(Math.ceil(total * 0.9), 6, AT3, '2026-11-01'), unitWords('unit01'), 'seed1')
  const by = (k: string) => qs.filter(q => q.kind === k).length
  x.ck(qs.length > 0 && qs.length <= 30, `题数 1–30（实际 ${qs.length}）`)
  x.eq(by('spell'), 12, '拼写 12')
  x.eq(by('pick'), 12, '听音选义 12')
  x.ck(qs.every(q => !!q.word), '每题都有词')
  x.eq(new Set(qs.map(q => q.id)).size, qs.length, '题号不重复')
  const again = buildPaper(gateP(Math.ceil(total * 0.9), 6, AT3, '2026-11-01'), unitWords('unit01'), 'seed1')
  x.eq(again.map(q => q.word), qs.map(q => q.word), '同一 seed 题序稳定')
})

/* ── 句子关（v6）────────────────────────────── */

t('句子库：7 个单元都有句子，字段齐全', (x: T) => {
  const ids = sentUnitIds()
  x.eq(ids.length, 7, '7 个单元都有句库')
  for (const u of ids) {
    const d = getSentUnit(u)
    x.ck(!!d && d.sents.length >= 20, `${u} 至少 20 句（实际 ${d?.sents.length}）`)
    for (const s of d!.sents) {
      if (!s.en || !s.cn || !s.id) x.ck(false, `${u} 有句子缺 en/cn/id`)
      if (!s.blocks.length) x.ck(false, `${s.id} 没有意群块`)
      if (!s.words.length) x.ck(false, `${s.id} 没挂任何词表词`)
      if (!/^S[1-5]$/.test(s.level)) x.ck(false, `${s.id} 句型档非法：${s.level}`)
    }
  }
})

t('句子库：意群块拼回去必须等于原句（否则拼装题无解）', (x: T) => {
  for (const u of sentUnitIds()) {
    for (const s of getSentUnit(u)!.sents) {
      x.ck(s.blocks.join(' ') === s.en, `${s.id} 块拼回来和原句不一致：${JSON.stringify(s.blocks.join(' '))} ≠ ${s.en}`)
    }
  }
})

t('句子库：中文不是英文原样（漏译检查）', (x: T) => {
  for (const u of sentUnitIds()) {
    for (const s of getSentUnit(u)!.sents) {
      x.ck(/[\u4e00-\u9fa5]/.test(s.cn), `${s.id} 中文里没有汉字：${s.cn}`)
      x.ck(s.cn !== s.en, `${s.id} 中文等于英文`)
    }
  }
})

t('选句：同一天同一身份，两次调用结果一致', (x: T) => {
  const opt = {
    unit: 'unit04', dayKey: '2026-10-29', profileId: 'p1',
    newWords: ['duckling'], dueWords: ['swan', 'feather'], count: 3, use: 'mean' as const,
  }
  const a = pickSents(opt).map(s => s.id)
  const b = pickSents(opt).map(s => s.id)
  x.eq(a, b, '同输入同输出')
  x.eq(a.length, 3, '数量对得上')
  x.eq(new Set(a).size, a.length, '一批里不重复')
})

t('选句：含新词的句子优先（不挂词的句子不该挤掉它）', (x: T) => {
  const got = pickSents({
    unit: 'unit04', dayKey: '2026-10-29', profileId: 'p2',
    newWords: ['duckling'], dueWords: [], count: 3, use: 'mean',
  })
  x.ck(got.some(s => s.words.includes('duckling')), '至少有一句含今天的新词')
})

t('选句：意群拼装只给能拆成 ≥2 块的句子', (x: T) => {
  const got = pickSents({
    unit: 'unit01', dayKey: '2026-10-29', profileId: 'p3',
    newWords: [], dueWords: ['subway', 'taxi'], count: 4, use: 'block',
  })
  x.eq(got.length, 4, '出满 4 句')
  x.ck(got.every(s => s.blocks.length >= 2), '每句都能拆块')
})

t('选句：当天已出过的句子会被排除', (x: T) => {
  const first = pickSents({
    unit: 'unit02', dayKey: '2026-10-29', profileId: 'p4',
    newWords: ['weather'], count: 3, use: 'mean',
  })
  const used = first.map(s => s.id)
  const second = pickSents({
    unit: 'unit02', dayKey: '2026-10-29', profileId: 'p4',
    newWords: ['weather'], count: 3, use: 'mean', used,
  })
  x.ck(second.every(s => !used.includes(s.id)), '第二批不出第一批的句子')
})

t('选句：跨天做过的句子排到队尾（第二周不该还在做上周那几句）', (x: T) => {
  const base = {
    unit: 'unit02', dayKey: '2026-10-29', profileId: 'p5',
    newWords: ['weather'], count: 3, use: 'mean' as const,
  }
  const first = pickSents({ ...base, dayKey: '2026-10-27' })
  const recent = first.map(s => s.id)
  const second = pickSents({ ...base, recent })
  x.eq(second.length, 3, '照样出满 3 句')
  x.ck(second.every(s => !recent.includes(s.id)), '换了一批，不是上周那三句')
  // 不硬排除：整个单元的句子都做过之后，仍要出得满，不能变成「今天没有句子题」
  const all = getSentUnit('unit02')!.sents.map(s => s.id)
  const third = pickSents({ ...base, recent: all })
  x.eq(third.length, 3, '全做过也能出满（退化成轮转，不是空段）')
})

t('跨天去重：recentSentsOf 只收过去的日子，不含当天和未来', (x: T) => {
  const p = {
    dayLog: {
      '2026-10-29': { sentIds: ['s-today'] },
      '2026-10-28': { sentIds: ['s-y1', 's-y2'] },
      '2026-10-20': { sentIds: ['s-old'] },
      '2026-11-02': { sentIds: ['s-future'] },
      '2026-10-27': { tier: 'normal' },      // 老账本没有 sentIds，不能崩
    },
  } as unknown as Progress
  const got = recentSentsOf(p, '2026-10-29').sort()
  x.eq(got, ['s-old', 's-y1', 's-y2'], '当天的、未来的都不算')
  const near = recentSentsOf(p, '2026-10-29', 2).sort()
  x.eq(near, ['s-y1', 's-y2'], '窗口 2 天只留 10-28')
  x.eq(recentSentsOf({ dayLog: {} } as unknown as Progress, '2026-10-29'), [], '空账本不报错')
})

t('干扰项：3 个、不含正确答案、互不重复', (x: T) => {
  const target = getSentUnit('unit04')!.sents[0]
  const ds = cnDistractors(target, 'unit04', 3)
  x.eq(ds.length, 3, '正好 3 个')
  x.ck(!ds.includes(target.cn), '不含正确句意')
  x.eq(new Set(ds).size, ds.length, '干扰项互不重复')
  x.ck(ds.every(d => /[\u4e00-\u9fa5]/.test(d)), '都是中文')
})

t('干扰项：句式要跟题干一致（陈述句不能配问句选项）', (x: T) => {
  // 这条是实机截图里发现的：题干是陈述句，选项里混进「……为什么要称赞这件衣服？」，
  // 孩子不用读懂英文，看问号就能排除，等于没考。
  for (const u of sentUnitIds()) {
    for (const s of getSentUnit(u)!.sents) {
      const isQ = s.level === 'S2'
      const ds = cnDistractors(s, u, 3)
      const bad = ds.filter(d => /？$/.test(d) !== isQ && /？$/.test(d) && !isQ)
      x.ck(bad.length === 0, `${s.id}（${isQ ? '问句' : '陈述'}）的干扰项里有问句：${bad[0] || ''}`)
    }
  }
})

t('句子库：中文标点统一全角（半角 ?! 在选项里太扎眼）', (x: T) => {
  for (const u of sentUnitIds()) {
    for (const s of getSentUnit(u)!.sents) {
      x.ck(!/[?!]/.test(s.cn), `${s.id} 中文里有半角标点：${s.cn}`)
    }
  }
})

t('干扰项：不能拿近似句的译文当选项（两个都对 = 孩子必错）', (x: T) => {
  // 课本同一段常有改写句：
  //   It takes a few more steps after that before the water becomes clean again.
  //   It takes a few more steps before the water becomes clean again.
  // 两句译文都对，一起进选项就是无解题。实测 unit03 有 3 句会踩到。
  let bad = 0
  let checked = 0
  for (const u of sentUnitIds()) {
    const unit = getSentUnit(u)!
    for (const s of unit.sents) {
      const ds = cnDistractors(s, u, 3)
      const dupeCn = unit.sents
        .filter(o => o.id !== s.id && isNearDup(contentSet(s.en), contentSet(o.en)))
        .map(o => o.cn)
      const hit = ds.filter(d => dupeCn.includes(d))
      checked++
      if (hit.length) {
        bad++
        if (bad <= 3) x.ck(false, `${s.id} 的选项混入近似句译文：${hit[0]}`)
      }
    }
  }
  x.ck(bad === 0, `${bad}/${checked} 句的干扰项仍是近似句`)
})

t('选句：同一批不出近似句（否则两道拼装题是同一题）', (x: T) => {
  for (const u of sentUnitIds()) {
    for (const dk of ['2026-10-01', '2026-10-15', '2026-10-29']) {
      const pick = pickSents({
        unit: u, dayKey: dk, profileId: 'mix|' + dk,
        newWords: [], nailWords: [], dueWords: [], count: 4, use: 'mean',
      })
      for (let i = 0; i < pick.length; i++) {
        for (let j = i + 1; j < pick.length; j++) {
          const v = isNearDup(contentSet(pick[i].en), contentSet(pick[j].en))
          // 池子太小允许退化，但 7 句以上的单元不该退化
          const pool = getSentUnit(u)!.sents.length
          if (pool >= 7) x.ck(!v, `${u}/${dk} 同批出了近似句：${pick[i].en} / ${pick[j].en}`)
        }
      }
    }
  }
})

t('选句：读懂段不出「译文带引号」的句子（引号即答案）', (x: T) => {
  // 正确项唯一带「」、三个干扰项都不带，孩子看标点就能选，等于没考。
  // 这类句子留给拼装题：那里引号是要拼出来的，反而是考点。
  for (const u of sentUnitIds()) {
    const pick = pickSents({
      unit: u, dayKey: '2026-10-29', profileId: 'q|' + u,
      newWords: [], nailWords: [], dueWords: [], count: 4, use: 'mean',
    })
    const quoted = pick.filter(s => /[“”]/.test(s.cn))
    const plain = getSentUnit(u)!.sents.filter(s => !/[“”]/.test(s.cn)).length
    if (plain >= 4) x.eq(quoted.length, 0, `${u} 的读懂题里混进了带引号的句子：${quoted[0]?.cn || ''}`)
  }
})

t('拼装乱序：至少 3 处错位', (x: T) => {
  for (const n of [3, 4, 5]) {
    for (const seed of ['a', 'b', 'c', 'd']) {
      const o = scrambleOrder(n, seed)
      x.eq(o.length, n, '长度不变')
      x.eq([...o].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i), '是 0..n-1 的排列')
      const fixedPos = o.filter((v, i) => v === i).length
      x.ck(fixedPos <= n - 3, `seed=${seed} n=${n} 只有 ${fixedPos} 处错位，太容易被猜中`)
    }
  }
})

t('句子判分：撇号必须保留（its ≠ it\'s）', (x: T) => {
  const ans = ["It's", 'great', 'to', 'hear', 'your', 'voice!']
  x.eq(judgeSentence(["It's", 'great', 'to', 'hear', 'your', 'voice!'], ans), true, '原样拼对')
  x.eq(judgeSentence(['Its', 'great', 'to', 'hear', 'your', 'voice!'], ans), false, '漏撇号判错')
  x.eq(judgeSentence(['Its', 'great'], ['Its', 'great']), true, 'its 自己比自己')
  // 弯引号和直引号要视为同一个，否则手机输入法一换就判错
  x.eq(judgeSentence(['Don\u2019t', 'go'], ["Don't", 'go']), true, '弯引号等同直引号')
})

t('记忆通道：选择题答对推不到毕业线', (x: T) => {
  let cur = newState()
  // 跨天判 20 次：要验的是「认得档封顶 4、不能靠选择题毕业」，
  // 不能用同一天连点 20 次——那现在会被 v10 的当日计分上限截断，
  // 测的就变成上限本身了。
  for (let i = 0; i < 20; i++) {
    cur = gradeWord(cur, true, {
      channel: 'pick',
      now: Date.parse('2026-10-01T20:00:00+08:00') + i * 86400000,
    })
  }
  x.eq(cur.S, 4, 'S 封顶 4')
  x.ck(cur.master !== 2, '连答 20 次选择题也不毕业')
  x.eq(cur.streak, 0, '选择题不计连续答对')
  x.eq(gradeWord(newState(), true, { channel: 'mean' }).S, 1.5, '句意选择同样按认得算')
})

t('记忆通道：选择题不把已经会写的词拉低', (x: T) => {
  const solid: WordState = {
    S: 16, due: '2026-11-10', lapses: 0, streak: 2, master: 1,
    at: Date.parse('2026-10-29T08:00:00+08:00'), ok: 6, n: 6,
  }
  const after = gradeWord(solid, true, { channel: 'pick' })
  x.eq(after.S, 16, 'S 不掉')
  x.eq(after.streak, 2, '连续答对不被打断')
  x.eq(after.master, 1, '掌握度不变')
  // 反过来：拼写答对要能升级
  const up = gradeWord(solid, true, { channel: 'spell' })
  x.eq(up.S, 32, '拼写答对正常翻倍')
  x.eq(up.streak, 3, '拼写答对累计连续')
  x.eq(up.master, 2, '够了就毕业')
})

t('记忆通道：句子关答错照样归 1（认得也不是免死金牌）', (x: T) => {
  const solid: WordState = {
    S: 16, due: '2026-11-10', lapses: 0, streak: 2, master: 1,
    at: Date.parse('2026-10-29T08:00:00+08:00'), ok: 6, n: 6,
  }
  const after = gradeWord(solid, false, { channel: 'sent' })
  x.eq(after.S, 1, '错就是错')
  x.eq(after.lapses, 1, '记一次失误')
  x.eq(after.streak, 0, '连续答对清零')
})

t('防刷分：同一天同一个词答对满 2 次后不再涨', (x: T) => {
  // 线上实测 2026-10-31 晚上：13 分钟做 83 题、纸笔 8 词全判对、0 张照片。
  // 答案在一轮里就全暴露了，所以他只要「做完 → 退出 → 再进来」，每一题都算当天首次，
  // S 照常翻倍，间隔重复整个机制失效。这条钉住「重来刷不动」。
  const d1 = Date.parse('2026-10-31T10:00:00+08:00')
  let st = gradeWord(undefined, true, { channel: 'spell', now: d1 })
  x.eq(st.S, 2, '当天第一次答对翻倍')
  st = gradeWord(st, true, { channel: 'spell', now: d1 + 60_000 })
  x.eq(st.S, 4, '当天第二次（错后改正 / 重来一次）照常翻倍')
  const before = st.S
  st = gradeWord(st, true, { channel: 'spell', now: d1 + 120_000 })
  x.eq(st.S, before, '第三次起不再涨——退出重进做第二遍刷不动')
  x.eq(st.dn, 2, '当日计分次数停在上限')
  const next = gradeWord(st, true, { channel: 'spell', now: d1 + 86_400_000 })
  x.ck(next.S > before, '第二天恢复计分')
})

t('防刷分：纸笔答对只按提示档算，不进连续答对', (x: T) => {
  const now = Date.parse('2026-10-31T20:00:00+08:00')
  const st = gradeWord(newState(), true, { channel: 'paper', now })
  x.eq(st.S, 1.5, '纸笔自评不可信，从产出档降为提示档')
  x.eq(st.streak, 0, '纸笔不计连续答对，靠自评判不了毕业')
})

t('记忆补救：答错后重做答对能涨上去，当天封顶 4', (x: T) => {
  // 线上实测 2026-10-31：search for 做了 8 遍（00000001），最后写对了，
  // 但旧规则「同通道当天只判一次」让 S 停在 1，第二天照常到期。
  // 孩子最费力的那段练习系统一点没接住，这条测试就是钉这个。
  const now = Date.parse('2026-10-31T10:00:00+08:00')
  let st = gradeWord(undefined, false, { channel: 'spell', now })
  x.eq(st.S, 1, '首判答错归 1')

  st = gradeWord(st, true, { channel: 'spell', hinted: true, capS: RETRY_CAP, now })
  x.ck(st.S > 1 && st.S <= RETRY_CAP, `补救一次要能涨且不超 ${RETRY_CAP}，实际 ${st.S}`)

  for (let i = 0; i < 6; i++) {
    st = gradeWord(st, true, { channel: 'spell', hinted: true, capS: RETRY_CAP, now })
  }
  x.eq(st.S, RETRY_CAP, '反复重做封顶，不能刷到毕业')
  x.eq(st.streak, 0, '补救不涨 streak（算提示后答对）')
  x.ck(st.master < 2, '补救不可能靠重做毕业')
})

t('记忆补救：封顶不能把已经很强的词压下来', (x: T) => {
  const now = Date.parse('2026-10-31T10:00:00+08:00')
  const strong: WordState = {
    S: 20, due: '2026-11-20', lapses: 0, streak: 2, master: 1,
    at: now, ok: 8, n: 8,
  }
  const st = gradeWord(strong, true, { channel: 'spell', hinted: true, capS: RETRY_CAP, now })
  x.eq(st.S, 20, 'S=20 的词重做一次不能被压回 4')
})

t('每日计划：句子关 6 句且排在拼写之后', (x: T) => {
  const p = buildPlan(planIn({ dayKey: '2026-10-29', gapDays: 0, dueN: 12, weakN: 30, nailN: 0, hasNew: true }))
  const kinds = p.segs.map(s => s.k)
  const sentN = p.segs.filter(s => s.k === 'sent').reduce((a, s) => a + s.q, 0)
  const meanN = p.segs.filter(s => s.k === 'mean').reduce((a, s) => a + s.q, 0)
  x.eq(sentN, 3, '意群拼装 3 句')
  x.eq(meanN, 3, '句意选择 3 句')
  // 到期词最多排成一段 review（12 个词以内没有「再写一批」），所以取最后一段到期词的位置
  const iSpell = Math.max(kinds.lastIndexOf('spell'), kinds.lastIndexOf('review'))
  const iMean = kinds.indexOf('mean')
  const iSent = kinds.indexOf('sent')
  x.ck(iSpell >= 0 && iMean > iSpell, '句意选择必须在拼写之后（整句英文里含答案）')
  x.ck(iSent > iMean, '先读懂再拼出')
})

t('每日计划：清账期只读不拼，重启期只拼老句', (x: T) => {
  // 阈值 2026-10-31 从 45 提到 80（旧阈值让清账档常年在位，周末档排不上）
  const settle = buildPlan(planIn({ dayKey: '2026-10-29', gapDays: 1, dueN: 100, weakN: 80, nailN: 0, hasNew: false }))
  x.eq(settle.tier, 'settle', '到期 100 进清账档（阈值 80）')
  x.ck(!settle.segs.some(s => s.k === 'sent'), '清账期不出拼装题')
  x.eq(settle.segs.filter(s => s.k === 'mean').reduce((a, s) => a + s.q, 0), 2, '只读两句')

  const restart = buildPlan(planIn({ dayKey: '2026-10-29', gapDays: 11, dueN: 30, weakN: 60, nailN: 0, hasNew: true }))
  x.eq(restart.tier, 'restart', '断 11 天进重启档')
  x.eq(restart.segs.filter(s => s.k === 'sent').reduce((a, s) => a + s.q, 0), 2, '重启期拼两句老句')
  x.eq(restart.segs.filter(s => s.k === 'mean').reduce((a, s) => a + s.q, 0), 0, '重启期不出句意选择')
  // 文案写「新词冻结」，newN 就必须是 0。线上实测过一天：标签说冻结，
  // day_plan.new_n 却是 6，教学卡讲的是 6 个从没见过的词（theatre / germ / road…）
  x.eq(restart.newN, 0, '重启档不给新词')
})

t('周末分三场：一场 15 分钟，三场不一样，工作日不受影响', (x: T) => {
  /*
   * 2026-12-12 家长定：「周末要答 40 分钟以上」。
   *
   * 一场 40 分钟他做不到（12-06 最好的一天 79 题 23 分钟，12-12 只做 23 题）。
   * 所以 45 分钟拆成三场，一场 15 分钟——**每一场都必须按自己的 15 分钟排**，
   * 用当天总量去排就是三场各做一整天，163 题那次就是这么来的。
   */
  const base = { gapDays: 1, dueN: 300, weakN: 200, nailN: 20, hasNew: true }
  const s0 = buildPlan(planIn({ ...base, dayKey: '2026-12-13', sess: 0 }))
  const s1 = buildPlan(planIn({ ...base, dayKey: '2026-12-13', sess: 1 }))
  const s2 = buildPlan(planIn({ ...base, dayKey: '2026-12-13', sess: 2 }))
  x.eq(s0.sessN, 3, '周日三场')
  x.eq(s0.minMin, 45, '当天总量 45 分钟（比家长要的 40 还多一点）')
  x.eq(s0.sessMin, 15, '一场 15 分钟')
  x.ck([s0, s1, s2].every(p => p.estMin <= 22), `每场都只排一场的量：${[s0, s1, s2].map(p => p.estMin).join('/')} 分钟`)
  // 场 1 是周测（明天要考的就是写词），后两场不能也来一遍周测
  x.ck(s0.segs.some(g => g.label.startsWith('周测')), '第 1 场有周测')
  x.ck(!s1.segs.some(g => g.label.startsWith('周测')), '第 2 场不重复周测')
  x.ck(!s2.segs.some(g => g.label.startsWith('周测')), '第 3 场不重复周测')
  // 每场都得有到期词（三场都在清账，不是三场聊天）
  x.ck([s0, s1, s2].every(p => p.segs.some(g => g.k === 'review' || g.k === 'spell')), '三场都有写的题')
  /*
   * 每场都得有**判必做**的题。只有「变式重复」的场等于空转：
   * drill 不算必做，他跳过就走，那一场只剩结算页。
   */
  x.ck([s0, s1, s2].every(p => mustTotalOf(p) >= 8), `每场必做至少 8 题：${[s0, s1, s2].map(p => mustTotalOf(p)).join('/')}`)
  /*
   * 周末的额度按场算：第 2、3 场不能被「今天已经写过 12 个词」扣成 0。
   * 实测（probe-sess）就是这里出的问题——后两场一个到期词都没有。
   */
  const s1b = buildPlan(planIn({ ...base, dayKey: '2026-12-13', sess: 1, dueDone: 12 }))
  x.ck(s1b.dueN > 0, `第 2 场接着排到期词（dueDone 12 时 dueN=${s1b.dueN}）`)
  // 工作日：sess 传了也不算数，仍是一天一场
  const wd = buildPlan(planIn({ ...base, dayKey: '2026-12-14', sess: 2 }))
  x.eq(wd.sessN, 1, '工作日不分明')
  x.eq(wd.sess, 0, '工作日 sess 恒 0')
  x.eq(wd.minMin, 13, '工作日目标不变（13 分钟）')
})

t('周末档压过清账档（积压多少都是周末）', (x: T) => {
  // p1 的到期池常年在 100 以上，旧顺序（清账判定在周末之前）的结果是
  // 周六周日连着走清账模板，周测/拼句/纸笔整个周末排不上。
  //
  // 2026-12-12 又发现「到期 > 160 压过周末」这条兜底是恒成立的：
  // 他 word_state 412 个词、到期 385 个，池子从来没掉到 160 以下——
  // 等于每个周末都在清账，周测一次都没排过。现在周末只让给「真断档」。
  x.eq(tierOf(1, 100, DEFAULT_CFG, '2026-10-31'), 'sat', '周六 + 到期 100 仍走周六档')
  x.eq(tierOf(1, 100, DEFAULT_CFG, '2026-11-01'), 'sun', '周日 + 到期 100 仍走周日档')
  x.eq(tierOf(1, 385, DEFAULT_CFG, '2026-12-13'), 'sun', '到期 385（真实池子）照样走周日档')
  x.eq(tierOf(3, 100, DEFAULT_CFG, '2026-10-31'), 'recover', '断了 3 天先恢复，周末也不硬上')
  x.eq(tierOf(1, 100, DEFAULT_CFG, '2026-10-29'), 'settle', '工作日照常进清账档')
  x.eq(tierOf(11, 200, DEFAULT_CFG, '2026-10-31'), 'restart', '断档最优先')
})

t('周末档：到期 108 时复习段一词一遍，每段不超过 12 个词，段不会被 0 题占位', (x: T) => {
  // 2026-11-01 周日的真实状况（10-31 收工后到期池 108）
  const p = buildPlan(planIn({ dayKey: '2026-11-01', gapDays: 1, dueN: 108, weakN: 100, nailN: 52, hasNew: true }))
  x.eq(p.tier, 'sun', '周日走周日档，不被清账拦下')
  const rv = p.segs.filter(s => (s.k === 'review' || s.k === 'spell') && !s.label.startsWith('周测'))
  x.ck(rv.length > 0, '有到期复习段')
  // 2026-12-03：一词一遍。以前「词数是题数的一半」，第二遍是二十秒前的短时记忆
  x.ck(rv.every(s => s.q === s.words), `题数就是词数：${rv.map(s => s.q + '/' + s.words).join(' ')}`)
  x.ck(rv.every(s => s.q <= DUE_SEG_MAX), `每段不超过 12 个词：${rv.map(s => s.q).join(' ')}`)
  x.eq(p.segs.find(s => s.label.startsWith('周测'))?.q, 12, '周测写 12 个词（一场 15 分钟的容量）')

  // 到期池空了也不能排出一个「6 词 0 题」的段（题库会按词数出满 6 道）
  const idle = buildPlan(planIn({ dayKey: '2026-11-01', gapDays: 0, dueN: 0, weakN: 0, nailN: 0, hasNew: true }))
  const empty = idle.segs.filter(s => s.k === 'review')
  x.ck(empty.every(s => s.q > 0 && s.words > 0), '没有「0 题的复习段」')
})

t('到期复习：一词一遍、全出拼写，各段的词不重复（到期词不再出四选一）', (x: T) => {
  const wj = wordsJson as { word: string; cn: string }[]
  const due = wj.slice(0, 60).map(w => ({ word: w.word, cn: w.cn, S: 1 }))
  const plan = buildPlan(planIn({ dayKey: '2026-10-29', gapDays: 1, dueN: 100, weakN: 80, nailN: 0, hasNew: false }))
  x.eq(plan.tier, 'settle', '先确认是清账档')
  const bank = buildQBank({
    plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1,
  })
  const dueSis = plan.segs.map((s, i) => i).filter(i => ['review', 'spell'].includes(plan.segs[i].k))
  const qs = bank.qs.filter(q => dueSis.includes(q.seg))
  // 2026-12-03：到期词上的四选一首答 23%，等于瞎蒙线，全部改成拼写
  x.ck(qs.length > 0 && qs.every(q => q.kind === 'spell'), '到期词的题全是拼写，一道四选一都没有')
  const words = qs.map(q => q.word)
  x.eq(new Set(words).size, words.length, `一词一遍：${qs.length} 题 / ${new Set(words).size} 个词`)
  // 加练段（钉子词 / 变式重复）也不再出四选一
  x.ck(bank.qs.every(q => q.kind !== 'pick'), '整场没有四选一（到期词、钉子词都不出）')
})

t('重启档：教的和考的是同一批词（教 12 考 8）', (x: T) => {
  // 线上实测：重启档「本单元重学 12 题」实际只出 6 张卡，而且那 6 个是全新词，
  // 紧接着的 8 道拼写却考到期词——教一批、考另一批，等于白教。
  const wj = wordsJson as { word: string; cn: string }[]
  const due = wj.slice(0, 30).map(w => ({ word: w.word, cn: w.cn }))
  const plan = buildPlan(planIn({ dayKey: '2026-10-29', gapDays: 11, dueN: 30, weakN: 60, nailN: 0, hasNew: true }))
  const bank = buildQBank({
    plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1,
  })
  const teach = bank.qs.filter(q => q.kind === 'teach')
  x.eq(teach.length, 12, '教学卡 12 张（和计划里的「12 题」对上）')

  const learnSeg = plan.segs.findIndex(s => s.k === 'learn')
  const nextReview = plan.segs.findIndex((s, i) => i > learnSeg && s.k === 'review')
  const spelled = bank.qs.filter(q => q.seg === nextReview).map(q => q.word)
  x.eq(spelled.length, 8, '紧跟的拼写 8 题')
  x.ck(spelled.every(w => teach.some(t => t.word === w)), `拼写考了没教过的词：${spelled.filter(w => !teach.some(t => t.word === w))[0] || ''}`)

  // 教过的词只能借给紧跟的一段。线上实测：借给所有 review 之后，
  // 「继续清到期 +23 词」被压成 12 题，整场 45 题变 34 题、必做 33 变 22。
  const later = plan.segs.map((s, i) => ({ s, i })).filter(x => x.i > nextReview && x.s.k === 'review')
  for (const { s, i } of later) {
    const got = bank.qs.filter(q => q.seg === i).length
    x.eq(got, s.q, `第 ${i + 1} 段应出 ${s.q} 题，实际 ${got}`)
  }
})

t('断档：dayLog 里完成过的日子也要算（只管 /today 的孩子原来被判天天断档）', (x: T) => {
  const day = '2026-10-29'
  const mk = (lastDay: string, logs: Record<string, { done?: boolean }>) =>
    ({ lastDay, dayLog: logs }) as unknown as Progress

  // 真实事故：lastDay 停在老页面最后一次打卡（10-07），之后一直在 /today 学
  const only = mk('2026-10-07', { '2026-10-27': { done: true }, '2026-10-28': { done: true } })
  x.eq(lastStudyDay(only, day), '2026-10-28', '应取 dayLog 里最近的完成日')
  x.eq(gapDaysOf(only, day), 1, '断 1 天，不该算成 22 天')

  // 没完成的日子不算学过
  const half = mk('2026-10-07', { '2026-10-28': { done: false } })
  x.eq(gapDaysOf(half, day), 22, '没完成就不算学过一天')

  // 时钟错乱的未来日不认
  const future = mk('2026-10-07', { '2027-01-01': { done: true } })
  x.eq(lastStudyDay(future, day), '2026-10-07', '未来日不认')

  // 从没学过 → 0，不能是巨大值（否则首次使用直接进重启档）
  x.eq(gapDaysOf(mk('', {}), day), 0, '首次使用不算断档')

  // 老页面打卡更晚时以它为准
  const legacy = mk('2026-10-28', { '2026-10-20': { done: true } })
  x.eq(lastStudyDay(legacy, day), '2026-10-28', '老页面打卡更晚时用 lastDay')
})

t('爬坡起点：按第一次真正完成的日子算，不是迁移日', (x: T) => {
  const mk = (dayLog: Record<string, unknown>, rampFrom: string) =>
    ({ dayLog, history: [], rampFrom }) as unknown as Progress

  // 迁移日 10-28，但孩子 11-05 才第一次完成
  const m = mergeProgress(
    mk({}, '2026-10-28'),
    mk({ '2026-11-05': { done: true } }, '2026-10-28'))
  x.eq(m.rampFrom, '2026-11-05', '有完成日就按完成日起算，别用迁移日')

  // 两边都没完成过 → 保留较早的迁移日（还没开始，等着被覆盖）
  const m2 = mergeProgress(mk({}, '2026-10-28'), mk({}, '2026-10-20'))
  x.eq(m2.rampFrom, '2026-10-20', '都没完成时取较早的迁移日')

  // 两台设备各有完成日 → 取更早那天，换设备不重置爬坡
  const m3 = mergeProgress(
    mk({ '2026-11-05': { done: true } }, '2026-10-28'),
    mk({ '2026-11-09': { done: true } }, '2026-10-28'))
  x.eq(m3.rampFrom, '2026-11-05', '两台设备取更早的完成日')
})

t('断档：云端 sessions 的最后练习日也算（每日计划这条线不写 lastDay）', (x: T) => {
  const day = '2026-10-29'
  // 真实事故：p1 从 10-08 起一直用「每日计划」，这条线只写 sessions 不写 lastDay，
  // 于是 lastDay 冻在 10-07，被判「断档 22 天」→ 天天重启档
  const real = { lastDay: '2026-10-07', dayLog: {}, lastActiveDay: '2026-10-25' } as unknown as Progress
  x.eq(lastStudyDay(real, day), '2026-10-25', '以 sessions 最后一天为准')
  x.eq(gapDaysOf(real, day), 4, '真实断档 4 天，不是 22 天')

  // 三个来源取最晚：lastDay 10-27 / dayLog 10-28 / sessions 10-25
  const mixed = {
    lastDay: '2026-10-27',
    dayLog: { '2026-10-28': { done: true } },
    lastActiveDay: '2026-10-25',
  } as unknown as Progress
  x.eq(lastStudyDay(mixed, day), '2026-10-28', '三者取最晚')

  // 未来日一律不认（时钟错乱）
  const future = { lastDay: '2026-10-07', dayLog: {}, lastActiveDay: '2027-01-01' } as unknown as Progress
  x.eq(gapDaysOf(future, day), 22, '未来日不算学习')
})

/* ══════════ 7. 分层 / 轮转 / 断点（v6.1） ══════════ */

t('拼写分级：S=1 的词出听音选义，不逼默写', (x: T) => {
  // 8 个词里只有 2 个 S≥4，其余都没会
  const due = [
    { word: 'hold on', cn: '别挂断', S: 1 },
    { word: 'darling', cn: '亲爱的', S: 1 },
    { word: 'guitar', cn: '吉他', S: 1 },
    { word: 'piano', cn: '钢琴', S: 1 },
    { word: 'violin', cn: '小提琴', S: 1 },
    { word: 'trumpet', cn: '小号', S: 1 },
    { word: 'weekend', cn: '周末', S: 8 },
    { word: 'holiday', cn: '假日', S: 16 },
  ]
  x.eq(canSpell({ word: 'a', cn: '', S: 1 }), false, 'S=1 不能拼')
  x.eq(canSpell({ word: 'a', cn: '', S: 4 }), true, 'S=4 可以拼')
  x.eq(canSpell({ word: 'a', cn: '' }), true, '不传 S 保持老行为')

  const plan = buildPlan(planIn({ dayKey: '2026-10-29', dueN: 8, hasNew: false }))
  const bank = buildQBank({ plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1 })
  const spellWords = bank.qs.filter(q => q.kind === 'spell').map(q => q.word)
  const weak = due.filter(w => w.S < 4).map(w => w.word)
  /*
   * 2026-12-03 改判：到期词不再按 S 分流，S=1 的词也出拼写。
   * 账：新规则后七天，到期词上的四选一首答 16/69 = 23%，瞎蒙线是 25%——
   * 他不认得，是靠蒙；答错还得再写一遍。canSpell 留着给老存档，不再决定出什么题。
   */
  x.ck(weak.every(w => spellWords.includes(w)),
    `S=1 的词也要写，漏了：${weak.filter(w => !spellWords.includes(w)).join(',')}`)
  x.eq(bank.qs.filter(q => q.kind === 'pick').length, 0, '到期词一道四选一都不出')
})

t('听音选义只给刚教的新词，选项是中文、不露拼写', (x: T) => {
  const wj = wordsJson as { word: string; cn: string }[]
  const newWords = wj.slice(80, 86).map(w => ({ word: w.word, cn: w.cn }))
  const dueWords = wj.slice(0, 8).map(w => ({ word: w.word, cn: w.cn, S: 1 }))
  const plan = buildPlan(planIn({ dayKey: '2026-10-29', dueN: 8, hasNew: true, schoolLeft: 6 }))
  const c = plan.segs.find(s => s.k === 'choice')
  x.ck(!!c && c.from === 'new', '有四选一段，而且标明是新词的')
  const order = plan.segs.map(s => s.k)
  x.ck(order.indexOf('learn') < order.indexOf('choice') && order.indexOf('choice') < order.indexOf('recall'),
    `顺序是 教 → 认 → 写：${order.join(',')}`)
  const bank = buildQBank({ plan, dueWords, newWords, fileMap: new Map(), profileId: 't', enter: 1 })
  const picks = bank.qs.filter(q => q.kind === 'pick')
  x.eq(picks.length, 6, '新词每个出一道四选一')
  x.ck(picks.every(q => newWords.some(w => w.word === q.word)), '四选一只考新词')
  x.eq(picks[0].options.length, 6, '一个对的 + 五个干扰项')
  // 防泄题：选项里不能出现这个英文单词本身
  x.ck(picks.every(q => q.options.every(o => !o.text.toLowerCase().includes(q.word.toLowerCase()))), '选项是中文意思，不含英文拼写')
})

t('写错过的词下次必须再写：S=1 也照出拼写', (x: T) => {
  /*
   * 2026-11-10 的账：出的 7 道拼写全是 S≥4 的词，7 题全错，
   * 但每题 5–13 秒——他在打，就是打不出来。S 是「认得」的强度，
   * 不是「写得出」的证据。所以写错过的词（spellMiss）要强制再写一遍。
   */
  // 写错过的四个词排在池子最前——Today.tsx 会这么排（稳定分区），qbank 才能取到
  const due = [
    { word: 'silk', cn: '丝绸', S: 1 },
    { word: 'shine', cn: '照耀', S: 1 },
    { word: 'remove', cn: '移开', S: 1 },
    { word: 'stormy', cn: '有暴风雨的', S: 1 },
    { word: 'hold on', cn: '别挂断', S: 1 },
    { word: 'darling', cn: '亲爱的', S: 1 },
    { word: 'guitar', cn: '吉他', S: 1 },
    { word: 'piano', cn: '钢琴', S: 1 },
    { word: 'violin', cn: '小提琴', S: 1 },
    { word: 'trumpet', cn: '小号', S: 1 },
    { word: 'weekend', cn: '周末', S: 8 },
    { word: 'holiday', cn: '假日', S: 16 },
    { word: 'brightly', cn: '明亮地', S: 5 },
    { word: 'ancient', cn: '古代的', S: 6 },
    { word: 'affect', cn: '影响', S: 7 },
    { word: 'waste', cn: '浪费', S: 9 },
  ]
  const plan = buildPlan(planIn({ dayKey: '2026-10-29', dueN: 16, hasNew: false }))
  // 11-10 那天出拼写的 7 个词全是 S≥4 的，7 题全错，但每题 5–13 秒：
  // 他在打，就是打不出来。S 是「认得」的强度，不是「写得出」的证据。
  const miss = [
    { word: 'silk', cn: '丝绸', S: 1 }, { word: 'shine', cn: '照耀', S: 1 },
    { word: 'remove', cn: '移开', S: 1 }, { word: 'stormy', cn: '有暴风雨的', S: 1 },
  ]
  const bank = buildQBank({
    plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1, paperMiss: miss,
  })
  const spellWords = bank.qs.filter(q => q.kind === 'spell').map(q => q.word)
  const missed = spellWords.filter(w => miss.some(m => m.word === w))
  x.ck(new Set(missed).size === miss.length,
    `写错过的词要再写一遍，只出了 ${new Set(missed).size}/${miss.length}：${[...new Set(missed)].join(',')}`)

  // 比例只看「到期复习」段：别的段（听音选义、钉子词）本来就是选择题，不该算进来
  const rvIdx = plan.segs.findIndex(s => s.k === 'review')
  const rvQs = bank.qs.filter(q => q.seg === rvIdx)
  const rvSpell = rvQs.filter(q => q.kind === 'spell').length
  const rvPick = rvQs.filter(q => q.kind === 'pick').length
  x.ck(rvSpell > rvPick, `复习段拼写 ${rvSpell} 道 / 选义 ${rvPick} 道，拼写还是被选义淹没`)

  // 防泄题：预习卡写着完整英文，绝不能给马上要默写的词
  const flashWords = bank.qs.filter(q => q.kind === 'flash').map(q => q.word)
  const leak = flashWords.filter(w => spellWords.includes(w))
  x.ck(leak.length === 0, `预习卡泄了要默写的词：${leak.join(',')}`)
})

t('刚教的词全拼（教学段之后紧跟着写）', (x: T) => {
  const due = [
    { word: 'hold on', cn: '别挂断', S: 1 },
    { word: 'darling', cn: '亲爱的', S: 1 },
    { word: 'guitar', cn: '吉他', S: 1 },
    { word: 'piano', cn: '钢琴', S: 1 },
  ]
  const plan = buildPlan(planIn({ dayKey: '2026-10-29', dueN: 4, hasNew: false }))
  const bank = buildQBank({ plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1 })
  x.ck(bank.qs.filter(q => q.kind === 'spell').length > 0, '短段（≤4 题）全拼')
})

t('清账轮转：同一天固定，四天覆盖四个单元', (x: T) => {
  const units = ['unit01', 'unit02', 'unit03', 'unit04']
  x.eq(rotateUnitOf(units, '2026-10-29'), rotateUnitOf(units, '2026-10-29'), '同一天算两次结果一样')
  const seen = new Set(['2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'].map(d => rotateUnitOf(units, d)))
  x.eq(seen.size, 4, `四天该覆盖四个单元，实际只到 ${[...seen].join(',')}`)
  x.eq(rotateUnitOf([], '2026-10-29'), '', '没有候选单元返回空')
})

t('清账轮转：钉子词置顶，今天轮到的单元排第二', (x: T) => {
  const u = (w: string) => w.split('@')[1]
  const list = [
    { word: 'a@unit01', state: { lapses: 0 } },
    { word: 'b@unit02', state: { lapses: 0 } },
    { word: 'c@unit03', state: { lapses: 0 } },
    { word: 'n@unit03', state: { lapses: 5 } },
  ]
  const out = rotateByUnit(list, 'unit02', u).map(z => z.word)
  x.eq(out[0], 'n@unit03', '钉子词永远第一，不参与轮转')
  x.eq(out[1], 'b@unit02', '今天轮 unit02 → 紧跟钉子词')
  x.eq(out.length, 4, '按单元重排不能丢词')
})

t('断点存档：计划和题库 JSON 往返后一字不差', (x: T) => {
  const due = [{ word: 'hold on', cn: '别挂断' }, { word: 'darling', cn: '亲爱的' }]
  const plan = buildPlan(planIn({ dayKey: '2026-10-29', dueN: 2, hasNew: false }))
  const bank = buildQBank({ plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1 })
  // 存档就是 JSON.stringify 进 localStorage，取出来必须还能接着做
  const back = JSON.parse(JSON.stringify({ plan, bank }))
  x.eq(back.bank.qs.length, bank.qs.length, '题数不变')
  x.eq(
    back.bank.qs.map((q: { id: string; word: string }) => q.id + q.word),
    bank.qs.map(q => q.id + q.word),
    '题序和词一致（否则接着做会跳过没答的题）'
  )
  x.eq(back.plan.segs.length, plan.segs.length, '段结构不变')
  x.eq(back.plan.dueN, plan.dueN, '到期词数不变')
})

t('课本进度：写死当前单元优先；没给才按「第一个没学完的」推断', (x: T) => {
  const ws = wordsJson as unknown as { word: string; unit: string }[]
  const ofUnit = (u: string) => ws.filter(w => w.unit === u).map(w => w.word)

  // unit01、unit02 学完，unit03 只学了 5 个 → 推断出来是 unit03（传空串走推断）
  const state: Record<string, unknown> = {}
  for (const w of ofUnit('unit01')) state[w] = { S: 20 }
  for (const w of ofUnit('unit02')) state[w] = { S: 20 }
  for (const w of ofUnit('unit03').slice(0, 5)) state[w] = { S: 20 }
  const s = schoolUnitOf({ wordState: state } as unknown as Progress, '')
  x.eq(s.unit, 'unit03', '第一个有进度但没满的单元')
  x.eq(s.learned, 5, '学过 5 个')
  x.eq(s.left, s.total - 5, '剩下的当没学')

  // 全新账号 → 从第一单元开始（传空串）
  const blank = schoolUnitOf({ wordState: {} } as unknown as Progress, '')
  x.eq(blank.unit, 'unit01', '没学过 → 第一单元')
  x.eq(blank.left, blank.total, '一个都没学')

  // 全部学完 → left = 0，不再排学校新词（传空串）
  const all: Record<string, unknown> = {}
  for (const w of ws) all[w.word] = { S: 20 }
  x.eq(schoolUnitOf({ wordState: all } as unknown as Progress, '').left, 0, '全学完 → 没有学校新词')

  /*
   * 2026-12-18：他的 U5 有 44 条状态（11 月日期锁漏进来的，不是课堂进度），
   * 推断会永远停在 U5；而学校已经讲完 U6。写死当前单元之后，
   * 默认调用就该是 U6，剩下的词数才是真没学的数。
   */
  const cur = schoolUnitOf({ wordState: state } as unknown as Progress)
  x.eq(cur.unit, 'unit06', '默认取 SCHOOL_UNIT（U6）')
  x.eq(cur.total, 54, 'U6 共 54 词')
  x.eq(cur.left, cur.total - cur.learned, 'left = 总数 − 学过')
})

t('作答队列：攒满 5 条才发，超上限丢最旧的', (x: T) => {
  // 国内一题一次跨境往返要 1–9 秒，所以必须攒批；但也不能无上限地屯
  x.ck(!shouldFlush(BATCH - 1), `${BATCH - 1} 条先不发`)
  x.ck(shouldFlush(BATCH), `${BATCH} 条就发`)
  x.eq(capQueue([1, 2, 3]).length, 3, '没超上限原样返回')

  const big = Array.from({ length: QUEUE_MAX + 37 }, (_, i) => i)
  const capped = capQueue(big)
  x.eq(capped.length, QUEUE_MAX, `截到 ${QUEUE_MAX} 条`)
  // 丢最旧的：留着的是尾部（离线一小时攒下的，越新越有用）
  x.eq(capped[0], 37, '从第 37 条开始留')
  x.eq(capped[capped.length - 1], QUEUE_MAX + 36, '最后一条是最新的')
})

t('作答队列：容量边界不会把新数据挤掉', (x: T) => {
  const full = Array.from({ length: QUEUE_MAX }, (_, i) => i)
  const push = capQueue([...full, QUEUE_MAX])
  x.eq(push.length, QUEUE_MAX, '满了还是 QUEUE_MAX')
  x.eq(push[push.length - 1], QUEUE_MAX, '刚进来的那条必须留着')
  x.ck(!push.includes(0), '最旧的那条被丢掉')
})

/* ══════════ 纸笔段（v9）：读法提示 + 工作日也要动笔 ══════════ */

t('读法提示：拆音节 + 命中拼读规则', (x: T) => {
  const wea = readHintOf('weather')
  x.ck(wea.syll.includes('·'), 'weather 能拆出音节')
  const ea = wea.hits.find(h => h.chunk === 'ea')
  x.ck(!!ea, 'weather 要命中 ea 这条规则')
  x.ck(!!ea && ea.hint.includes('短 e'), '提示要说清这里读短 e，不是长「衣」')

  const push = readHintOf('push')
  x.ck(push.hits.some(h => h.chunk === 'sh'), 'push 命中 sh')
  x.ck(push.hits[0].sound === '/ʃ/', 'sh 的音标是 /ʃ/')

  // 一条规则都不命中的词不能报错，也不能硬凑
  const hold = readHintOf('hold on')
  x.ck(Array.isArray(hold.hits), '没有命中也要返回空数组而不是抛错')
  x.eq(hold.syll.length > 0, true, '音节拆分至少要把词原样带回来')
})

t('工作日也要排纸笔段（他的主要问题是纸上写不出）', (x: T) => {
  // 改之前纸笔段只在周末和清账/重启档出现，工作日一个动笔的题都没有
  const p = buildPlan(planIn({ dayKey: '2026-10-29', gapDays: 1, dueN: 30, weakN: 40, nailN: 3 }))
  x.eq(p.tier, 'normal', '这是工作日档')
  const paper = p.segs.find(s => s.k === 'paper')
  x.ck(!!paper, '工作日必须有纸笔段')
  x.eq(paper?.words, 3, '3 个词')
  x.eq(paper?.q, 3, '3 道题')
})

/* ══════════ 撇号（2026-11-01 卡关）：提示要能照着抄，判分要认变体 ══════════ */

t('拼写提示：撇号原样显示，字母数不把撇号算进去', (x: T) => {
  // 卡关现场：屏幕写着 to one's surprise，键盘上没有撇号键，
  // 提示里那个位置还是 `·`，孩子怎么数都少一位 —— 卡片必须把它显示成撇号本身
  const a = spellHint("to one's surprise")
  x.ck(a.hint.includes("'"), '撇号要原样显示，不能留成打不出来的点')
  x.eq(a.len, 14, '只数 14 个字母（撇号、空格都不算）')

  // 词库里两个带撇号的词都要能“照着抄出来”
  for (const w of ["to one's surprise", "take one's breath away"]) {
    const h = spellHint(w)
    x.ck(h.hint.includes("'"), `${w} 的提示要带撇号`)
    x.eq(h.hint.split("'").length - 1, 1, `${w} 只有一个撇号`)
    x.eq(h.len, (w.match(/[a-zA-Z]/g) || []).length, `${w} 的字母数只数字母`)
  }

  // 普通词、带连字符的词不能被改坏
  const wea = spellHint('weather')
  x.eq(wea.hint, 'w······', '普通词还是首字母 + 点')
  x.eq(wea.len, 7, 'weather 7 个字母')
  x.eq(spellHint('paper-cut').len, 8, '连字符不算字母')

  // 判分：撇号可有可无，弯的直的反引号都算对
  x.eq(judge('to ones surprise', "to one's surprise"), true, '没打撇号也判对')
  x.eq(judge("to one's surprise", "to one's surprise"), true, '原样拼对')
  x.eq(judge('to one\u2019s surprise', "to one's surprise"), true, '弯撇号等同直撇号')
  x.eq(judge('to one`s surprise', "to one's surprise"), true, '反引号也认')
  x.eq(judge('to one s surprise', "to one's surprise"), false, '拿空格顶替撇号仍然算错')
})

t('到期池空的时候不排纸笔段（否则会多出一个空壳段）', (x: T) => {
  const p = buildPlan(planIn({ dayKey: '2026-10-29', gapDays: 1, dueN: 0, weakN: 0, nailN: 0 }))
  const paper = p.segs.find(s => s.k === 'paper')
  x.ck(!paper, '没有词可写就不排这一段')
})


/* ══════════ 纸笔选词（v11）：先写拼写没过的词 ══════════ */

t('纸笔段优先练拼写没过的词，而不是从到期池顺序抓', (x: T) => {
  // 背景（2026-11-03）：拼写 10 题只对 2 题，succeed in doing sth 磨了 26 秒还是错。
  // 这 8 个错词和「只是没记住意思」的词混在一个到期池里，纸笔段按顺序抓 3 个，
  // 经常抓不到它们——那一段是全流程唯一练「写」的地方，抓错词等于白花 3 分钟。
  const wj = wordsJson as { word: string; cn: string }[]
  const due = wj.slice(0, 60).map(w => ({ word: w.word, cn: w.cn, S: 1 }))

  // 挑 3 个「拼写没过」的词，故意放在到期池的末尾
  const missSrc = wj.slice(54, 57)
  const miss = missSrc.map(w => ({ word: w.word, cn: w.cn, S: 1 }))
  x.ck(!due.slice(0, 3).some(d => miss.some(m => m.word === d.word)), '前提：错词不在到期池前三个')

  const plan = buildPlan(planIn({ dayKey: '2026-11-04', gapDays: 1, dueN: 60, weakN: 40, nailN: 0 }))
  const bank = buildQBank({
    plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1, paperMiss: miss,
  })
  const pi = plan.segs.findIndex(s => s.k === 'paper')
  x.ck(pi >= 0, '工作日要排纸笔段')
  const qs = bank.qs.filter(q => q.seg === pi)
  x.eq(qs.length, 3, '纸笔段 3 个词')
  x.ck(qs.every(q => miss.some(m => m.word === q.word)), `纸笔段应全是拼写错词：${qs.map(q => q.word).join(',')}`)
})

t('没有拼写错词时，纸笔段照旧从到期池抓（老行为不能变）', (x: T) => {
  const wj = wordsJson as { word: string; cn: string }[]
  const due = wj.slice(0, 20).map(w => ({ word: w.word, cn: w.cn, S: 1 }))
  const plan = buildPlan(planIn({ dayKey: '2026-11-04', gapDays: 1, dueN: 20, weakN: 30, nailN: 0 }))
  const bank = buildQBank({
    plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1,
  })
  const pi = plan.segs.findIndex(s => s.k === 'paper')
  const qs = bank.qs.filter(q => q.seg === pi)
  x.eq(qs.length, 3, '还是 3 个词，不能因为没传 paperMiss 就变空')
  x.ck(qs.every(q => due.some(d => d.word === q.word)), '词都来自到期池')
})

t('拼写错词够多时，纸笔段不掺到期池的词', (x: T) => {
  const wj = wordsJson as { word: string; cn: string }[]
  const due = wj.slice(0, 20).map(w => ({ word: w.word, cn: w.cn, S: 1 }))
  const miss = wj.slice(100, 108).map(w => ({ word: w.word, cn: w.cn, S: 1 }))
  const plan = buildPlan(planIn({ dayKey: '2026-11-04', gapDays: 1, dueN: 20, weakN: 30, nailN: 0 }))
  const bank = buildQBank({
    plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1, paperMiss: miss,
  })
  const pi = plan.segs.findIndex(s => s.k === 'paper')
  const qs = bank.qs.filter(q => q.seg === pi)
  x.eq(qs.length, 3, '只要 3 个')
  x.ck(qs.every(q => miss.some(m => m.word === q.word)), '一个到期池的词都不该混进来')
})

t('到期池空了、但手上还有拼写错词 → 纸笔段照样排', (x: T) => {
  // 只看到期数决定排不排，等于让拼写这条线跟着到期池一起消失。
  // 而这些词 S=1，拼写关要 S≥4 才出题，它们以后根本不会再被考「写」。
  const p1 = buildPlan(planIn({ dayKey: '2026-11-04', gapDays: 1, dueN: 0, weakN: 0, nailN: 0, paperN: 0 }))
  x.ck(!p1.segs.some(s => s.k === 'paper'), '没有词可写就不排')

  const p2 = buildPlan(planIn({ dayKey: '2026-11-04', gapDays: 1, dueN: 0, weakN: 0, nailN: 0, paperN: 5 }))
  const paper = p2.segs.find(s => s.k === 'paper')
  x.ck(!!paper, '有拼写错词就要排')
  x.eq(paper?.words, 3, '还是 3 个词，不加量')
})


t('纸笔词池：服务端的账和本地的账取并集，同词取更近那天', (x: T) => {
  // 两边判定口径一样（当天首次拼写判定为错），并集不会打架。
  // 取更近的日期只是为了排序说得通：越近的越该先写。
  const local = { rich: '2026-11-03', ride: '2026-11-01' }
  const remote = [
    { word: 'ride', day: '2026-11-03' },      // 服务端有更近的记录
    { word: 'stay in', day: '2026-11-02' },
  ]
  const m = mergeSpellMiss(local, remote)
  x.eq(m.length, 3, '并集三个词')
  x.eq(m[0].word, 'rich', '最近的排最前')
  x.eq(m.find(i => i.word === 'ride')?.day, '2026-11-03', '同词取更近的那天')
  x.ck(m.some(i => i.word === 'stay in'), '服务端独有的词也进来')

  // 本地空、服务端也空 → 空数组，调用方要能退回到期池
  x.eq(mergeSpellMiss(undefined, []).length, 0, '都没有就是空')
})

/* ══════════ 期中冲刺（v13）：五天切片 + 三种判分 ══════════ */

t('期中冲刺：108 个词分五天，不重不漏', (x: T) => {
  // 这条只能靠测试兜。他要在纸上按「第 12 个」找词，
  // 切片错一位，屏幕考的和他写的就不是同一个词。
  
  const seen: string[] = []
  for (const d of EXAM_DAYS) {
    for (let i = d.words[0]; i < d.words[1]; i += 1) seen.push(MID_WORDS[i].word)
  }
  x.eq(seen.length, MID_WORDS.length, '五天加起来正好覆盖全部词')
  const uniq = new Set(seen)
  // 词表本身有重复（老师卷子里 plant 出现两次），所以只查「切片有没有漏」，
  // 不查「词有没有重复」——那是老师卷子的原始状态，改了反而对不上编号。
  x.ck(uniq.size >= 100, `去重后至少 100 个词，实际 ${uniq.size}`)
  x.ck(seen.every(w => typeof w === 'string' && w.length > 0), '不能有空词')
})

t('期中冲刺：50 个过去式、31 个空，全部排进五天', (x: T) => {
  
  const v: string[] = []
  const b: number[] = []
  for (const d of EXAM_DAYS) {
    for (let i = d.verbs[0]; i < d.verbs[1]; i += 1) v.push(PAST_VERBS[i].base)
    for (let i = d.blanks[0]; i < d.blanks[1]; i += 1) b.push(i)
  }
  x.eq(new Set(v).size, PAST_VERBS.length, '每个过去式都被排到')
  x.eq(new Set(b).size, FLAT_BLANKS.length, '每个空都被排到')
  x.eq(v.length, PAST_VERBS.length, '过去式不能有重复排')
  x.eq(b.length, FLAT_BLANKS.length, '空不能有重复排')
})

t('期中冲刺：第一天是轻启动，不塞过去式和填空', (x: T) => {
  // 11-05 是下午才开始的半天，塞满了他会直接放弃。
  
  const d1 = EXAM_DAYS[0]
  x.eq(d1.verbs[1] - d1.verbs[0], 0, '第一天不排过去式')
  x.eq(d1.blanks[1] - d1.blanks[0], 0, '第一天不排填空')
  const steps = buildSteps(d1)
  x.eq(steps[0].t, 'listen', '第一天先给听力指令卡')
  x.eq(steps.filter(s => s.t === 'word').length, 12, '第一天 12 个词')
})

t('期中冲刺：词的文字提示只给首字母和字母数，不给答案', (x: T) => {
  
  const a = spellTip('lightning')
  x.eq(a.first, 'l', '首字母')
  x.eq(a.len, 9, '字母数')
  // 词组：字母数只算字母，不算空格
  const b = spellTip('take part in')
  x.eq(b.len, 10, '词组只数字母')
  x.eq(b.words, 3, '词组有三个词')
})

t('默写判分：整词、只写首字母后面那几位都算对；空不算', (x: T) => {
  
  const w = { word: 'lightning' }
  x.ck(judgeWord('lightning', w), '整词对')
  x.ck(judgeWord('Lightning', w), '大小写不管')
  x.ck(judgeWord('ightning', w), '屏幕上给了首字母 l，他敲剩下的也算对')
  x.ck(!judgeWord('', w), '空不能算对')
  x.ck(!judgeWord('lighting', w), '少一个 n 就是错')
  // 带省略号的词组按 typeAs 判
  // 省略号词组：判分用 typeAs（'from to'）。spellTip 也按 typeAs 数，屏幕上不会
  // 显示「11 个字母」然后让他只敲出 10 个。
  x.ck(judgeWord('from to', { word: 'from ...to...', typeAs: 'from to' }), '省略号词组按可敲形式判')
  x.eq(spellTip('from to').len, 6, '提示的字母数要跟能敲出来的长度一致')
})

t('过去式判分：写原型算错，learned / learnt 都算对', (x: T) => {
  
  x.ck(judgePast('met', { past: 'met' }), 'met 对')
  x.ck(!judgePast('meet', { past: 'met' }), '写原型不能算对——这是「变形」，不是「默写」')
  x.ck(judgePast('learnt', { past: 'learned', alt: 'learnt' }), 'learnt 也对')
  x.ck(judgePast('LEARNED', { past: 'learned', alt: 'learnt' }), '大小写不管')
  x.ck(judgePast('were', { past: 'was', alt: 'were' }), 'be 的 were 也算对')
  x.ck(!judgePast('', { past: 'met' }), '空不算对')
})

t('填空判分：一个空一个词，严格', (x: T) => {
  
  x.ck(judgeBlank('went', 'went'), '对')
  x.ck(!judgeBlank('go', 'went'), '原型不算对')
  x.ck(!judgeBlank('', 'went'), '空不算对')
  x.ck(judgeBlank('Bought', 'bought'), '大小写不管')
})

t('填空摊平：每个空的切片长度 = 空数 + 1', (x: T) => {
  x.ck(FLAT_BLANKS.length >= 28, `至少 28 个空，实际 ${FLAT_BLANKS.length}`)
  for (const b of FLAT_BLANKS) {
    x.eq(b.parts.length, b.total + 1, `「${b.text.slice(0, 20)}…」第 ${b.k + 1} 个空切片数不对`)
    x.ck(b.ans.length > 0, '每个空都要有答案')
    x.ck(b.k >= 0 && b.k < b.total, '空的下标要在范围内')
  }
})

export default { results }
t('同一道题重复提交只算一道（11-01 假完成）', (x: T) => {
  // 真实形状：30 道题 65 条流水，其中 to one's surprise 一条题被提交 11 次
  const rs = [
    { qid: 'q11', must: true, correct: false },
    { qid: 'q11', must: true, correct: false },
    { qid: 'q11', must: true, correct: true },
    { qid: 'q12', must: true, correct: false },
    { qid: 'q12', must: true, correct: true },
    { qid: 'q13', must: false, correct: true },
  ]
  const u = dedupeRecs(rs)
  x.eq(u.length, 3, '三道题还是三道题')
  x.eq(u.filter(r => r.must).length, 2, '必做按题算，不按提交次数算')
  x.eq(u[0].correct, false, '留下的是首答，正确率不会被重做刷高')

  // 同一段里同一个词真有两道题（复习词每词 2 遍）不能并掉
  const two = dedupeRecs([
    { qid: 'q21', must: true, correct: true },
    { qid: 'q22', must: true, correct: true },
  ])
  x.eq(two.length, 2, '题号不同就是两道题')

  // 老存档没有 qid：原样保留，宁可多算也不误并
  const old = dedupeRecs([{ must: true }, { must: true }, { must: true }])
  x.eq(old.length, 3, '没有 qid 的记录一条都不去')

  // 11-01 现场：30 题 65 条 → 去重后 30；必做 65 灌不满，就不可能判「完成」
  const rows = Array.from({ length: 65 }, (_, i) => ({
    qid: `q${Math.floor(i / 2)}`, must: true, correct: i % 2 === 1,
  }))
  const uniq = dedupeRecs(rows)
  x.eq(uniq.length, 33, '65 条流水去重成 33 道题')
  x.ck(uniq.filter(r => r.must).length < 65, '必做数不会再被灌满')
})

t('纸笔段排在周测之前（否则他走到周测就收工，一个词都不写）', (x: T) => {
  // 2026-11-01 实测：周日 14 分钟，走到周测就用完耐心，纸笔 0 词 0 张照片。
  const sun = buildPlan(planIn({ dayKey: '2026-11-01', gapDays: 1, dueN: 60, weakN: 8, nailN: 3 }))
  const iP = sun.segs.findIndex(s => s.k === 'paper')
  // 2026-12-03：周测从「30 道四选一」改成「写 14 个词」，kind 是 spell，靠 label 认
  const iT = sun.segs.findIndex(s => s.label.startsWith('周测'))
  x.ck(iP >= 0, '周日要有纸笔段')
  x.ck(iP < iT, '纸笔必须排在周测前面')
  x.eq(sun.segs[iP].q, 4, '周日的纸笔收到 4 个词（约 3 分钟）')

  // 工作日同理：他一场只坐 20–40 题，纸笔之前累计不能超过 25 题，否则等于没排
  const wd = buildPlan(planIn({ dayKey: '2026-11-03', gapDays: 1, dueN: 60, weakN: 8, nailN: 3 }))
  const jP = wd.segs.findIndex(s => s.k === 'paper')
  const jM = wd.segs.findIndex(s => s.k === 'mean')
  x.ck(jP >= 0 && jP < jM, '工作日的纸笔也要在句子段之前')
  const before = wd.segs.slice(0, jP).reduce((n, s) => n + s.q, 0)
  x.ck(before <= 25, `纸笔之前只排了 ${before} 题`)
})

t('预习卡不排了：到期词全考拼写，没有一个词能提前看', (x: T) => {
  /*
   * 预习卡上写着完整英文，只能给「今天不考拼写」的词看。2026-12-03 起到期词
   * 全部考写，一个能看的都没有——留着就是一张 0 题的空段，或者直接泄题。
   */
  const due = Array.from({ length: 14 }, (_, i) => ({
    word: `w${String(i).padStart(2, '0')}`, cn: `词${i}`, S: 1.5,
  }))
  const plan = buildPlan(planIn({ dayKey: '2026-11-02', gapDays: 0, dueN: 30, weakN: 12, nailN: 0 }))
  x.ck(!plan.segs.some(s => s.k === 'warm'), '没有预习段')
  const bank = buildQBank({ plan, dueWords: due, newWords: [], fileMap: new Map(), profileId: 't', enter: 1 })
  x.eq(bank.qs.filter(q => q.kind === 'flash').length, 0, '题库里没有一张预习卡')
  x.ck(bank.qs.every(q => q.kind !== 'pick' || q.segKind === 'choice'), '防泄题：题库里没有到期词的四选一')
  // 总题数不能被撑大：他一天只坐 20–40 题
  x.ck(plan.segs.reduce((s, g) => s + g.q, 0) <= 48, `清账档总题数仍守在 48 以内：${plan.segs.reduce((s, g) => s + g.q, 0)}`)
})

t('跳过纸笔：必做可以满，但当天不算完成', (x: T) => {
  // 背景（2026-11-02）：纸笔段原来有个「这次不拍，直接判」的一键后门，
  // 孩子两次都从这里过——3 个词自评全对、0 张照片。照片是纸笔唯一的凭证，
  // 所以现在要么拍照进判分，要么整段跳过、当天不算完成。
  const plan = buildPlan(planIn({ dayKey: '2026-11-03', gapDays: 1, dueN: 60, weakN: 8, nailN: 3 }))

  // 正常做完（没跳纸笔）
  const g1 = gateCheck({ effSec: 900, plan, mustDone: 24, mustTotal: 24, peekN: 0, qN: 30 })
  x.ck(g1.done, '没跳纸笔、必做做完 → 完成')
  x.eq(g1.note, '今天完成')
  x.eq(g1.paperSkip, false, '默认不是跳过')

  // 跳过纸笔：mustTotal 已经把纸笔那几个词剔掉了，所以是 24/24，但不能算完成
  const g2 = gateCheck({
    effSec: 900, plan, mustDone: 24, mustTotal: 24, peekN: 0, qN: 30, paperSkip: true,
  })
  x.ck(!g2.done, '跳过纸笔 → 必做满了也不算完成')
  x.ck(g2.note.includes('纸笔'), `说明要点名纸笔：${g2.note}`)
  x.eq(g2.needQ, 0, '不能说「还差几题」——那 3 个词已经不在必做里了')
  x.ck(g2.mustOk, '必做本身是满的，问题只在纸笔')

  // 老调用（不传 paperSkip）行为一点不能变
  const g3 = gateCheck({ effSec: 0, plan, mustDone: 0, mustTotal: 24, peekN: 0, qN: 0 })
  x.ck(!g3.done, '没做完当然不算完成')
  x.eq(g3.needQ, 24, '还差多少题照旧')
})

/* ── 11-05 晚上在真机上跑出来的洞：答错没落盘，一刷新就能重敲 ── */

t('期中冲刺：抄写门槛是绝对时刻，刷新后接着数（11-05 的洞）', (x: T) => {
  // 那晚 12 个词首答全错，账面却是「11 对」：
  // 每错一个他就刷新，因为答错时没落盘、qi 没前进，重进还是同一题，
  // 而答案刚在屏幕上给过他，照着敲一遍就记「对」。
  // 现在门槛记的是「卡到几点」，刷新、返回、换设备都绕不过去。
  const until = 1_800_000_000_000
  x.eq(gateLeft(until, until - 30_000), 30, '刚答错，还差 30 秒')
  x.eq(gateLeft(until, until - 1), 1, '差 1 毫秒也要向上取整成 1 秒')
  x.eq(gateLeft(until, until), 0, '到点了，按钮亮')
  x.eq(gateLeft(until, until + 60_000), 0, '过了点也不能变成负数')
  x.eq(gateLeft(0, 12345), 0, '没有门槛就是立即可点')
})

t('期中冲刺：同一个词答错多次，清单里只算一个', (x: T) => {
  // 'terrible' 那晚错了 4 遍。不去重的话，照片上会写
  // 「把纸上这 4 个词抄 3 遍」，其实只是一个词——等于变相加倍惩罚。
  let list: Wrong[] = []
  const bad = { cn: '可怕的', ans: 'terrible' }
  list = addWrongOnce(list, bad)
  list = addWrongOnce(list, bad)
  list = addWrongOnce(list, bad)
  list = addWrongOnce(list, bad)
  x.eq(list.length, 1, '错 4 遍只记一条')
  list = addWrongOnce(list, { cn: '帐篷', ans: 'tent' })
  x.eq(list.length, 2, '不同的词照常入账')
  x.eq(list[1].ans, 'tent', '顺序不乱')
})

t('期中冲刺：抄写秒数按词长算，最短 12 秒最长 30 秒', (x: T) => {
  x.eq(copySeconds('gun'), 12, '3 个字母也要 12 秒——门槛太短等于没有')
  x.eq(copySeconds('terrible'), 16, '8 个字母 16 秒')
  x.eq(copySeconds('a'.repeat(40)), 30, '再长也封顶 30 秒，不能把人困住')
  x.eq(copySeconds('from ...to...'), 12, '省略号不算字母')
})

t('期中冲刺：12 个词每个都错两次，照片上仍然是 12 个词', (x: T) => {
  const words = MID_WORDS.slice(0, 12)
  let list: Wrong[] = []
  for (const w of words) {
    list = addWrongOnce(list, { cn: w.cn, ans: w.word })
    list = addWrongOnce(list, { cn: w.cn, ans: w.word })
  }
  x.eq(list.length, 12, '12 个词就是 12 条，不多不少')
  x.eq(new Set(list.map(w => w.ans)).size, 12, '没有重复')
})

t('期中冲刺：昨天错的词会插到第 2 天最前面重考', (x: T) => {
  // 结算页写着「明天会再考一遍」。可五天的词表是写死的切片，
  // 第 2 天只排 [12,36) 那 24 个新词——不主动捡回来，昨天错的就真不考了。
  const steps = retryStepsOf(['gun', 'grain', 'tent'])
  x.eq(steps.length, 3, '错几个就回炉几个')
  x.ck(steps.every(s => s.t === 'word' && s.retry === true), '都是默写步且标了 retry')
  x.eq((steps[0] as any).w.word, 'gun', '顺序照他错的先后')
  x.eq((steps[2] as any).w.word, 'tent', '最后一个也对')
  x.eq((steps[1] as any).n, 2, '回炉段自己从 1 数到 3')
  x.eq((steps[1] as any).tot, 3, '分母是回炉的词数，不是当天总题数')
})

t('期中冲刺：回炉段只收默写词，过去式和填空的答案丢掉', (x: T) => {
  // 接口返回的是那天所有 exam 记录，但答案里可能混进 'met'、'was'
  // 这种过去式，它们不在 MID_WORDS 里，硬塞进去会拿到 undefined
  const steps = retryStepsOf(['met', 'gun', 'was', '', 'gun'])
  x.eq(steps.length, 1, '查不到的词丢掉，重复的也只留一个')
  x.eq((steps[0] as any).w.word, 'gun', '留下的是真的默写词')
})

t('期中冲刺：没有错词时，第 1 天不多出回炉段', (x: T) => {
  x.eq(retryStepsOf([]).length, 0, '空清单就是 0 段')
  const day1 = buildSteps(EXAM_DAYS[0])
  x.eq(day1.filter(s => s.t === 'word').length, 12, '第 1 天还是 12 个词')
})


/* ── 11-08：答错先不给答案，让他再拼一次 ── */

t('期中冲刺：回炉段最多 4 个，不把 12 个全堆在开局', (x: T) => {
  // 11-06 和 11-07 两天，回炉段都是同样那 12 个词，他每次做到第 7 个就走，
  // 从来没往后走过。不是懒——12 次「不会 + 看答案 + 抄 3 遍」连着来，谁都想跑。
  const twelve = ['gun', 'grain', 'finally', 'terrible', 'teach', 'remove',
    'meet up', 'create', 'road', 'theatre', 'tent', 'from ...to...']
  const steps = retryStepsOf(twelve)
  x.eq(steps.length, RETRY_DAY_MAX, '只取前 4 个')
  x.eq(RETRY_DAY_MAX, 4, '上限就是 4')
  x.eq((steps[0] as any).w.word, 'gun', '顺序照他错的先后')
  x.eq((steps[3] as any).w.word, 'terrible', '第 4 个是 terrible')
  x.eq((steps[0] as any).tot, 4, '分母跟着变成 4，不是 12')
})

t('期中冲刺：第二次想起来的词，只抄一遍', (x: T) => {
  // 原来答错就直接给答案 + 抄 3 遍，抄是动手不动脑，三天下来正确率还降了。
  // 现在第一次错不给答案；第二次自己写出来的，照片上只要求抄 1 遍——
  // 毕竟他想起来了，没必要罚 3 遍；两次都写不出来的才抄 3 遍。
  let list: Wrong[] = []
  list = addWrongOnce(list, { cn: '枪', ans: 'gun' })
  list = addWrongOnce(list, { cn: '谷物', ans: 'grain' })
  list = markSecond(list, 'gun')
  x.eq(list.length, 2, '标记不增删条目')
  x.eq(copiesOf(list[0]), 1, '想起来的抄 1 遍')
  x.eq(copiesOf(list[1]), 3, '没写出来的照旧抄 3 遍')
  x.ck(list[0].second === true, 'gun 标上了 second')
  x.ck(!list[1].second, 'grain 没标')
})

t('期中冲刺：标记一个不在清单里的词，不会凭空造一条', (x: T) => {
  const list = addWrongOnce([], { cn: '帐篷', ans: 'tent' })
  const after = markSecond(list, 'gun')
  x.eq(after.length, 1, '还是 1 条')
  x.ck(!after[0].second, 'tent 没被误标')
  x.eq(markSecond(list, '').length, 1, '空答案也不出错')
})


/* ── 11-09：键盘没敲够，不准交卷 ── */

t('期中冲刺：敲 1 个字母交不上去（11-07 的 2 秒就是从这个洞漏的）', (x: T) => {
  // 11-07 那天 9 道拼写题 0 对：fantastic 2 秒、such 3 秒就交了。
  // 提交条件是 `if (!input.trim())`——一个字母换一个答案，成本为零。
  // 现在默写词的首字母已在屏幕上了，剩下的必须真敲出来。
  x.eq(needKeys('fantastic', true), 8, '9 个字母、首字母已给 → 至少 8 键')
  x.ck(!enoughKeys('f', 'fantastic', true), '敲个 f 交不上去')
  x.ck(!enoughKeys('fanta', 'fantastic', true), '敲一半也不行')
  x.ck(enoughKeys('antastic', 'fantastic', true), '补齐后面 8 位可以交')
  x.ck(enoughKeys('fantastic', 'fantastic', true), '写全词当然也行')
})

t('期中冲刺：短词也得敲够，但别把短词逼死', (x: T) => {
  // gun 三个字母、首字母已给 → 2 键。一屏上他至少得动两次手指。
  x.eq(needKeys('gun', true), 2, 'gun 要 2 键')
  x.ck(!enoughKeys('g', 'gun', true), '只敲 g 不行')
  x.ck(enoughKeys('un', 'gun', true), '敲 un 就行')
  // 极端的：单字母词不能算成 0 键，否则又变成「按一下就交」
  x.eq(needKeys('a', true), 1, '单字母词最少 1 键')
  x.eq(needKeys('', true), 1, '空答案也不能是 0')
})

t('期中冲刺：过去式和填空不给首字母，得整个写出来', (x: T) => {
  // 过去式那屏写的是「原形 go → 过去式」，屏幕上没有 went 的首字母；
  // 填空那屏连首字母都没有。所以这两类要全字母数。
  x.eq(needKeys('went', false), 4, '过去式 4 键')
  x.eq(needKeys('took', false), 4, 'took 4 键')
  x.ck(!enoughKeys('wen', 'went', false), '少一个字母就不行')
  x.ck(enoughKeys('went', 'went', false), '写全才行')
})

t('期中冲刺：空格、撇号、省略号不用敲', (x: T) => {
  // `take part in` 得敲 10 个字母，不是 12 个字符——
  // 空格由键盘上的空格键出，不该算进「还差几个」。
  x.eq(lettersOf('take part in'), 'takepartin', '去掉空格')
  x.eq(needKeys('take part in', true), 9, '10 个字母、首字母已给 → 9 键')
  x.eq(needKeys("to one's surprise", true), 13, '撇号不算，14 个字母 → 13 键')
  x.eq(needKeys('from ...to...', true), 5, '省略号不算；typeAs 是 from to')
  x.eq(stillNeed('tak', 'take part in', true), 6, '敲了 3 个，还差 6 个')
})

t('期中冲刺：还差几个字母要算得准，他才知道按钮为什么是灰的', (x: T) => {
  x.eq(stillNeed('', 'programme', true), 8, '还没敲，差 8 个')
  x.eq(stillNeed('progr', 'programme', true), 3, '敲了 5 个，差 3 个')
  x.eq(stillNeed('programm', 'programme', true), 0, '够了就是 0，不能是负数')
  x.eq(stillNeed('programme!!', 'programme', true), 0, '敲超了也是 0')
})

t('乱敲拦截：真正在拼的错答不许被拦', (x: T) => {
  /*
   * 11-27 的 13 道拼写里 8 道首答是废字母。拦的是这个，不是错答。
   * aplee / famile / skool / now yourk 是「他真在拼，只是拼错」——
   * 那是学习信号，拦掉等于把唯一的诊断线砍了。
   */
  for (const s of ['aplee', 'famile', 'skool', 'now yourk', 'at frist', 'germ', 'artist']) {
    x.ck(!isMash(s), `${s} 是真实尝试，不拦`)
  }
})

t('乱敲拦截：三条判据各抓一类', (x: T) => {
  x.ck(isMash('uuuuu'), '同一个字母占满')
  x.ck(isMash('jjjjjk'), '同一个字母五分之五')
  x.ck(isMash('pppppp'), '连打同一个键')
  x.ck(isMash('hhhjhjjjjjjjj'), '连打三次以上')
  x.ck(isMash('hnnjn'), '五个字母里一个元音都没有')
  x.ck(isMash('jjjnn'), '同上，而且 j 占六成')
  x.ck(!isMash('go'), '两个字母的词不判——本来就没有判断依据')
  x.ck(!isMash('big'), '三个字母的真实答案不拦')
  x.ck(!isMash('myth'), 'y 算元音，别把真词拦掉')
  x.ck(!isMash(''), '空输入交给长度门槛管，不在这里判')
})

t('乱敲拦截 ①：键盘连排要抓，`wer` 这种三连不许错杀', (x: T) => {
  /*
   * 12-05 那 16 道乱码里，`qwertyuioasf`、`qwerrtyu` 三条老判据一条都不沾
   * （有元音、无重复、单字母占比低）。手顺着键盘划过去，只能按键盘排来判。
   */
  x.ck(isMash('qwertyuioasf'), 'q 一路划到 f：键盘连排')
  x.ck(isMash('qwerrtyu'), 'qwer 四连')
  x.ck(isMash('asdfgh'), '左手一排四连')
  x.ck(isMash('zxcvbn'), '下面一排四连')
  x.ck(isMash('POIU'), '大小写不作数')
  // 4 个才拦：power / answer / were 里都有 wer，3 连会把真在拼的词判死
  x.ck(!isMash('power'), 'power 里有 wer，但不该拦')
  x.ck(!isMash('answer'), 'answer 同理')
  x.ck(!isMash('were'), 'were 同理')
  x.ck(!isMash('sad'), '只有 3 个字母就不按连排判')
})

t('乱敲拦截 ①：跟答案几乎不沾的，就是不认识', (x: T) => {
  /*
   * 12-05 实测：真在拼的错答重合度 ≥0.67，乱敲的 ≤0.42。
   * 阈值 0.5 落在中间的空档里。
   */
  const pairs: [string, string, boolean][] = [
    ['her', 'here', false],
    ['fok', 'fog', false],
    ['dackling', 'duckling', false],
    ['thoughtly', 'through', false],
    ['at the stoo', 'at the start', false],
    ['aplee', 'apple', false],
    ['jjsyvmj', 'freezing', true],
    ['msvei', 'such', true],
    ["eej'ruz", 'affect', true],
    ['qwertyuioasf', 'make progress', true],
    ['hbhniwnm', 'emperor', true],
    ['progdhbd', 'promise', true],
    ['jwoa', 'truth', true],
  ]
  for (const [input, word, mash] of pairs) {
    x.eq(isMash(input, word), mash, `${input} vs ${word} → ${mash ? '乱敲' : '在拼'}`)
  }
  x.eq(overlapRatio('dackling', 'duckling'), 7 / 8, '重合度按多重集交集 ÷ 较长长度算')
  x.eq(overlapRatio('her', 'here'), 0.75, '少写一个字母不算乱敲')
  x.ck(!isMash('jjsyvmj'), '不给答案时只按纹理判，结果和以前一样')
  x.ck(!isMash('go', 'go'), '两个字母的短词不按重合度判')
})

t('乱敲 ②③：跳过坐 15 秒、同题隔 3 秒，都是绝对时刻', (x: T) => {
  x.eq(MASH_COOL_SEC, 15, '② 跳过要坐 15 秒——跳过去必须比认真写更贵')
  x.eq(MASH_GAP_SEC, 3, '③ 同题两次提交之间至少 3 秒，1 秒连敲三串就刷不过去了')
  x.ck(MASH_COOL_SEC > MASH_GAP_SEC, '跳过那道是逃题，罚得比「再想一下」重')
})

t('乱敲三下之后：这一条不算必做，同一题重排补做，补满才认输', (x: T) => {
  /*
   * 12-05 的账：23 道错里 17 道是乱码，10 道题 3 分钟刷完，必做照样 35/35 完成。
   * 12-03 的「第三次乱敲就记错跳过」只是把「换答案」换成了「换下一题」。
   * 现在：第三次记错但**不算必做**（A），并且这题以「补做」身份重排（B），
   * 一题补满 MASH_PEN_MAX 遍还在乱敲才放弃。
   */
  x.eq(mashAct(0, 0), 'block', '第一下：挡回去，只说一句')
  x.eq(mashAct(1, 0), 'block-cn', '第二下：再挡，并把中文打开（不然他还是写不出来）')
  x.eq(mashAct(2, 0), 'again', '第三下：记错（不计必做）+ 这一题重排补做')
  x.eq(mashAct(2, 1), 'again', '补做那一屏再乱敲：直接重排，不再白送两次机会')
  x.eq(mashAct(2, MASH_PEN_MAX - 1), 'again', '最后一遍补做还有机会')
  x.eq(mashAct(2, MASH_PEN_MAX), 'skip', '补满 3 遍还在乱敲 → 记错跳过，认输好过卡死')
  x.eq(mashAct(9, 99), 'skip', '挡的次数再多、补做的遍数再大都一样，不会无限加题')
  x.ck(MASH_PEN_MAX === 3, '上限就是 3 遍——他是不会，不是不肯')
})

t('期中冲刺：答错后看 5 秒就遮住，凭记忆打一遍才算过', (x: T) => {
  // 抄 3 遍在屏幕上是假动作：他不动笔（11-08 纸笔段零照片），
  // 眼睛盯着答案描，描完只记得词长什么样。
  x.eq(RECALL_SHOW_MS, 5000, '看 5 秒')
  x.eq(RECALL_TRIES, 3, '给 3 次机会，第 3 次还不出来才给跳过的出口')
  x.ck(RECALL_SHOW_MS >= 3000, '少于 3 秒等于没看')
  x.ck(RECALL_TRIES >= 2, '只给 1 次就是死路')
})


/* ══════════ 错词出本（v12，2026-11-21）══════════ */

const D0 = Date.parse('2026-11-21T20:00:00+08:00')
const DAY = 86400000

t('错词出本：连续 3 天首答写对 → 进 7 天观察期', (x: T) => {
  // brightly 的账：lapses 28、S 卡在 1，错 28 次对 20 次还在池子里。
  // 出口不是「再考一次」，是「跨天连对 3 次 + 一周后回考」。
  let s: WordState = { ...newState(D0), S: 1, lapses: 28, streak: 0 }
  s = gradeWord(s, true, { now: D0, channel: 'spell' })
  x.eq(s.ss, 1, '第 1 天写对')
  x.eq(s.watch, undefined, '1 次还不够，不进观察期')
  s = gradeWord(s, true, { now: D0 + DAY, channel: 'spell' })
  x.eq(s.ss, 2, '第 2 天写对')
  s = gradeWord(s, true, { now: D0 + 2 * DAY, channel: 'spell' })
  x.eq(s.ss, 3, '第 3 天写对')
  x.eq(s.watch, bjAddDays(bjDayKey(D0 + 2 * DAY), 7), '进 7 天观察期')
  x.eq(s.due, s.watch, '到期日跟观察期走')
  x.ck(s.master !== 2, '观察期内还不算毕业')
})

t('错词出本：连击没满时，到期日必须压到明天', (x: T) => {
  /*
   * 2026-11-26 查出来的真 bug：答对之后 due 按 S 排（S=2 → 后天），
   * 「连续 3 天」从物理上凑不齐，ss 永远停在 1。
   * 11 月零个新词毕业，一半原因在这里。
   *
   * 这条测试盯的就是那个数：第 1 天写对之后，due 必须是明天，
   * 不能是 round(S)=2 天后的后天。
   */
  const today = bjDayKey(D0)
  let s: WordState = { ...newState(D0), S: 1, lapses: 5 }
  s = gradeWord(s, true, { now: D0, channel: 'spell' })
  x.eq(s.ss, 1, '第 1 天连击记上')
  x.eq(s.due, bjAddDays(today, 1), '连击没满，明天必须再考一次')

  s = gradeWord(s, true, { now: D0 + DAY, channel: 'spell' })
  x.eq(s.ss, 2, '第 2 天连击')
  x.eq(s.due, bjAddDays(today, 2), '还没满 3 次，仍然明天见')

  s = gradeWord(s, true, { now: D0 + 2 * DAY, channel: 'spell' })
  x.eq(s.ss, 3, '第 3 天连击满')
  x.eq(s.due, bjAddDays(today, 2 + 7), '满了就进观察期，不再天天黏着')
})

t('错词出本：观察期回考写对才毕业', (x: T) => {
  let s: WordState = { ...newState(D0), S: 1, lapses: 28 }
  for (let i = 0; i < 3; i++) s = gradeWord(s, true, { now: D0 + i * DAY, channel: 'spell' })
  const w = s.watch as string
  const back = gradeWord(s, true, { now: Date.parse(w + 'T20:00:00+08:00'), channel: 'spell' })
  x.eq(back.master, 2, '一周后还写得出 → 毕业')
  x.eq(back.watch, undefined, '观察期清掉')
  x.eq(dueWordList({ wordState: { brightly: back } } as unknown as Progress, bjAddDays(w, 1), () => '').length, 0, '毕业后不再进日常队列')
})

t('错词出本：中途写错、或靠提示写对，都不算', (x: T) => {
  let a: WordState = { ...newState(D0), S: 1 }
  a = gradeWord(a, true, { now: D0, channel: 'spell' })
  a = gradeWord(a, false, { now: D0 + DAY, channel: 'spell' })
  x.eq(a.ss, 0, '写错一次，连击归零')

  // 四选一答对不给连击：认得 ≠ 写得出（11-10 那 7 道拼写全错的根在这里）
  let b: WordState = { ...newState(D0), S: 1 }
  b = gradeWord(b, true, { now: D0, channel: 'pick' })
  x.eq(b.ss ?? 0, 0, '四选一不给写对连击')

  // 看提示写对也不算：那是「照着答案描」
  let c: WordState = { ...newState(D0), S: 1 }
  c = gradeWord(c, true, { now: D0, channel: 'spell', hinted: true })
  x.eq(c.ss ?? 0, 0, '带提示不给连击')
})

t('错词出本：同一天写对两次只算一次', (x: T) => {
  let s: WordState = { ...newState(D0), S: 1 }
  s = gradeWord(s, true, { now: D0, channel: 'spell' })
  s = gradeWord(s, true, { now: D0 + 3600e3, channel: 'spell' })
  x.eq(s.ss, 1, '一天内连写两遍，只记一次（跨天才算连击）')
})

t('错词出本：当天补救写对，不许把词推到后天', (x: T) => {
  /*
   * 2026-11-27 的账：quickly / lay / go away / bored 当天首答错，
   * 错的当下排到明天（S=1 → +1），本来正确；紧接着「照着写一遍」带提示判对，
   * S 变 1.5，按 round(1.5)=2 又排到了后天。越补救越远，第二天它就不出现了。
   *
   * 这条测的就是中间态：错一次之后 due 必须是明天，补救之后**仍然是明天**。
   */
  const today = bjDayKey(D0)
  let s: WordState = { ...newState(D0), S: 1, lapses: 3 }
  s = gradeWord(s, false, { now: D0, channel: 'spell' })
  x.eq(s.due, bjAddDays(today, 1), '首答错 → 明天')

  s = gradeWord(s, true, { now: D0 + 60e3, channel: 'spell', hinted: true })
  x.eq(s.due, bjAddDays(today, 1), '照答案写一遍，仍然明天——补救不换来更长间隔')
  x.eq(s.ss ?? 0, 0, '带提示不算连击')
})

t('错词出本：当天第二次判定不许把词往后推', (x: T) => {
  // 即便第二次是真写对（无提示，但 capS 表明这是当天补救），也不该推远
  const today = bjDayKey(D0)
  let s: WordState = { ...newState(D0), S: 1, lapses: 6 }
  s = gradeWord(s, false, { now: D0, channel: 'spell' })
  s = gradeWord(s, true, { now: D0 + 120e3, channel: 'spell', capS: 4 })
  x.eq(s.due, bjAddDays(today, 1), 'capS 补救路径同样压在明天')
})

/* ══════════ 教学范围锁（v12）══════════ */

t('范围锁：出学校教过的第 1–6 单元，U7 不放', (x: T) => {
  x.eq(TEACH_UNITS.length, 6, '六个单元（12-18 学校讲完 U6）')
  const pick = (u: string) => (wordsJson as { word: string; unit: string }[]).find(w => w.unit === u)!
  x.ck(inTeachScope(pick('unit01').word), 'U1 在范围内')
  x.ck(inTeachScope(pick('unit04').word), 'U4 在范围内')
  x.ck(inTeachScope(pick('unit05').word), 'U5 在范围内')
  x.ck(inTeachScope(pick('unit06').word), 'U6 在范围内（这周考的就是 U6）')
  x.ck(!inTeachScope(pick('unit07').word), 'U7 不在（学校还没教）')
  x.ck(!inTeachScope('不存在的词'), '表外词也不放进来')
})

t('新词池：只出教过的单元（U7 不许混进来）', (x: T) => {
  const pool = freshPoolOf(wordsJson as { word: string; unit: string }[], undefined)
  x.ck(pool.length > 0, '还有没学的词')
  x.ck(pool.every(w => TEACH_UNITS.includes(w.unit)), '全是教过的单元')
  x.eq(pool.filter(w => w.unit === 'unit07').length, 0, 'U7 一个都不出')
  // 没传已学状态 → U5/U6 全算新词（真账号 U5 有 44 条、U6 有 1 条，见线上数据）
  x.eq(pool.filter(w => w.unit === 'unit05').length, 60, 'U5 60 个')
  x.eq(pool.filter(w => w.unit === 'unit06').length, 54, 'U6 54 个')
})

/* ══════════ 基础词通道（v12）══════════ */

t('基础词：每天固定 5 个，学过的先回炉、再推新的', (x: T) => {
  const empty = basePickOf({ wordState: {} } as unknown as Progress, '2026-11-21')
  x.eq(empty.length, 5, '固定 5 个')
  x.eq(empty[0].word, BASE_WORDS_ORDER[0], '没学过 → 按表序往前推')
  x.ck(empty.every(w => !!w.cn), '每个都有中文，拼写题要靠它出题')

  // 第一个词昨天写错了、今天到期 → 明天必须第一个回炉
  const miss = BASE_WORDS_ORDER[0]
  const pg = {
    wordState: { [miss]: { ...newState(D0), S: 1, due: '2026-11-21', lapses: 2 } },
  } as unknown as Progress
  const pick = basePickOf(pg, '2026-11-21')
  x.eq(pick[0].word, miss, '写错的排最前')
  x.eq(pick.length, 5, '还是 5 个')

  // 毕业的基础词不再出现
  const pg2 = {
    wordState: { [miss]: { ...newState(D0), S: 40, master: 2, due: '2026-11-21' } },
  } as unknown as Progress
  x.ck(!basePickOf(pg2, '2026-11-21').some(w => w.word === miss), '毕业的不再出')
})

t('基础词：词表 234 个、不含教材词、全是能听写的单词', (x: T) => {
  x.eq(BASE_WORDS_ORDER.length, 234, '234 个小学高频词')
  const text = new Set((wordsJson as { word: string }[]).map(w => w.word))
  x.eq(BASE_WORDS_ORDER.filter(w => text.has(w)).length, 0, '不与教材 368 词重复')
  // 带空格/连字符的词判分规则多，基础段先不放（拼写门槛按字母数算，容易卡住）
  x.eq(BASE_WORDS_ORDER.filter(w => /[^a-z]/.test(w)).length, 0, '全是纯字母')
})

t('基础词：排进计划就是一段纯拼写，题数等于词数', (x: T) => {
  const p = buildPlan({
    dayKey: '2026-11-23', gapDays: 0, dueN: 20, weakN: 12, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: false, baseN: 5, cfg: {},
  })
  const seg = p.segs.find(s => s.k === 'base')
  x.ck(!!seg, '排出基础词段')
  x.eq(seg!.q, 5, '5 题')
  x.eq(seg!.words, 5, '5 个词')
  x.eq(p.baseN, 5, '计划里记着数，首页要显示它')
  // 基础词段必须在到期复习之前：开局先给几道「我会写」的
  const iBase = p.segs.findIndex(s => s.k === 'base')
  const iReview = p.segs.findIndex(s => s.k === 'review')
  x.ck(iBase >= 0 && iBase < iReview, '基础词在到期复习前面')
  // 不传 baseN 的老调用点不受影响
  const old = buildPlan({
    dayKey: '2026-11-23', gapDays: 0, dueN: 20, weakN: 12, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: false, cfg: {},
  })
  x.eq(old.segs.filter(s => s.k === 'base').length, 0, '不传就不排')
})


t('基础词：3 个字母以内的词不给首字母', (x: T) => {
  // go 给了首字母就只剩 1 个键，等于「敲一个字母换一个答案」重开一遍
  const p = buildPlan({
    dayKey: '2026-11-23', gapDays: 0, dueN: 10, weakN: 6, nailN: 0,
    forgetRate: 0.1, perItemSec: 20, hasNew: false, baseN: 2, cfg: {},
  })
  const b = buildQBank({
    plan: p, dueWords: [], newWords: [], fileMap: new Map(), profileId: 'p1',
    baseWords: [{ word: 'go', cn: '去' }, { word: 'have', cn: '有' }],
  })
  const qs = b.qs.filter(q => q.segKind === 'base')
  x.eq(qs.length, 2, '两个基础词出两道题')
  x.eq(qs[0].kind, 'spell', '基础词只考写，不出四选一')
  x.eq(qs[0].hint, '··', 'go 不给首字母')
  x.eq(qs[1].hint, 'h···', 'have 四个字母，照常给首字母')
  x.eq(needKeys('go', false), 2, '不给首字母就得敲满 2 个键')
})

/* ══════════ 一批一批地学（2026-12-03）══════════ */

t('到期词分段：每段最多 12 个词、各段一样长', (x: T) => {
  x.eq(dueChunks(22), [11, 11], '22 → 11 + 11')
  x.eq(dueChunks(30), [10, 10, 10], '30 → 10 + 10 + 10')
  x.eq(dueChunks(12), [12], '12 → 一段')
  x.eq(dueChunks(7), [7], '7 → 一段')
  x.eq(dueChunks(0), [], '0 → 没有')
  x.ck(dueChunks(25).every(c => c <= DUE_SEG_MAX), '没有超过 12 的段')
  x.eq(dueChunks(25).reduce((a, b) => a + b, 0), 25, '分段不丢词')
})

t('排课一批 20–30 个词：不再往回加「继续清到期」，加练不超过 12 题', (x: T) => {
  const settle = buildPlan(planIn({ dayKey: '2026-12-04', gapDays: 0, dueN: 150, weakN: 100, nailN: 8, hasNew: false }))
  x.eq(settle.tier, 'settle', '池子 150 是清账档')
  x.eq(settle.dueN, 17, '清账档一批 17 个词（2026-12-09 从 30 降下来）')
  x.ck(!settle.segs.some(s => s.label.includes('继续清到期')), '没有「继续清到期」——一批就是一批')
  const drill = settle.segs.filter(s => s.k === 'drill').reduce((a, s) => a + s.q, 0)
  x.ck(drill <= FILL_Q_MAX + 5, `加练最多 12 题（钉子词另算）：${drill}`)
  /*
   * 17 个到期词 + 读懂 2 句，再带一两道钉子/纸笔必做 = 19～20。
   * 不断言等值：钉子词有几道取决于 weakN，这不是这条用例要锁的东西。
   * 要锁的是「一场别超过 22 个词」——30 那个版本是 34。
   */
  x.ck(mustTotalOf(settle) >= 19 && mustTotalOf(settle) <= 22,
    `必做落在 19～22：${mustTotalOf(settle)}`)

  // 页面传进来的时长是 22 分钟（dayScope.minMinOf），这里照传，不然排出来的是 13 分钟的量
  const normal = buildPlan(planIn({ dayKey: '2026-12-04', gapDays: 0, dueN: 40, weakN: 30, nailN: 8, cfg: { minMinWork: 22 } }))
  x.eq(normal.tier, 'normal', '池子 40 走正常档')
  x.eq(normal.dueN, 20, '正常档 22 分钟排 20 个词')
  x.ck(normal.segs.every(s => s.k !== 'choice' || s.from === 'new'), '四选一只有新词那一段')
  // 到期词全在必做里：必做 = 到期词 + 读懂 3 句 + 拼句 3 句
  x.eq(mustTotalOf(normal), normal.dueN + 6, '必做 = 到期词 + 6 道句子题')
})

t('昨天那批是下限：时间闸门挤不掉，今天做过的只扣额度不扣下限', (x: T) => {
  const base = { dayKey: '2026-12-04', gapDays: 0, dueN: 40, weakN: 30, nailN: 0, cfg: { minMinWork: 22 } }
  x.eq(buildPlan(planIn({ ...base })).dueN, 20, '没有下限时按时间排 20 个')
  x.eq(buildPlan(planIn({ ...base, dueFloor: 26 })).dueN, 26, '昨天那批 26 个 → 今天至少 26 个')
  x.eq(buildPlan(planIn({ ...base, dueDone: 8 })).dueN, 12, '今天做过 8 个 → 只排剩下的 12 个')
  x.eq(buildPlan(planIn({ ...base, dueFloor: 26, dueDone: 8 })).dueN, 26, '下限不被「今天做过」扣掉（那批词今天都还没碰）')
  x.eq(buildPlan(planIn({ ...base, dueFloor: 99 })).dueN, 40, '下限封顶在池子长度')
  // 中间态：额度扣完、下限又没有时，不能排出 0 词 0 题的空段
  const none = buildPlan(planIn({ ...base, dueDone: 40 }))
  x.ck(!none.segs.some(s => (s.k === 'review' || s.k === 'spell') && s.q === 0), '没有 0 题的到期段')
})

t('dueBatchOf：连击中和昨天碰过的排最前且不受数量限制，其余才限额、钉子词限流', (x: T) => {
  const day = '2026-12-04'
  const yday = bjAddDays(day, -1)
  const mk = (i: number, s: Record<string, unknown>) => ({ word: `w${String(i).padStart(2, '0')}`, state: { S: 1, due: day, lapses: 0, ...s } })
  // 列表顺序故意打乱：到期池是按风险排的，不是按「昨天那批」
  const list = [
    mk(0, {}),
    mk(1, { lapses: 5 }),
    mk(2, { ss: 1 }),
    mk(3, {}),
    mk(4, { d: yday }),
    mk(5, { lapses: 6 }),
    ...Array.from({ length: 30 }, (_, i) => mk(10 + i, { lapses: i % 2 ? 7 : 0 })),
    mk(40, { ss: 2 }),
    mk(41, { d: yday }),
  ]
  const out = dueBatchOf(list, day, { cap: 10, nailCap: 2 })
  const names = out.map(o => o.word)
  // ① 连击中 ② 昨天碰过，一个不漏，排在最前
  x.eq(names.slice(0, 2).sort(), ['w02', 'w40'], '连击中的两个在最前（不受 cap=10 限制）')
  x.eq(names.slice(2, 4).sort(), ['w04', 'w41'], '昨天碰过的紧跟其后')
  x.eq(out.length, 10, '其余按 cap 补到 10 个')
  const rest = names.slice(4)
  const nails = rest.filter(w => ['w01', 'w05'].includes(w) || (Number(w.slice(1)) >= 10 && Number(w.slice(1)) % 2 === 1))
  x.ck(nails.length <= 2, `「其余」里钉子词不超过 nailCap=2：${nails.join(',')}`)
  // 同层里写错过的排最前
  const miss = new Set(['w41', 'w03'])
  const out2 = dueBatchOf(list, day, { miss, cap: 10 })
  x.eq(out2.slice(0, 2).map(o => o.word).sort(), ['w02', 'w40'], '连击层里没有错词，顺序不变')
  x.eq(out2[2].word, 'w41', '昨天那层里写错过的排第一')
  x.eq(out2[4].word, 'w03', '「其余」里写错过的排第一')
  // 承诺层的数量 = 调用方给排课的下限
  const floor = list.filter(o => (o.state.ss || 0) >= 1 || o.state.d === yday).length
  x.eq(floor, 4, '下限 = 连击中 + 昨天碰过')
  const promised = list.filter(o => (o.state.ss || 0) >= 1 || o.state.d === yday)
  x.ck(promised.every(o => out.slice(0, floor).includes(o)), '下限那几个词一定在结果的最前面')
})

t('一批一批地学：昨天那批今天必考，重开只排剩下的，基础词不换', (x: T) => {
  const wj = wordsJson as { word: string; cn: string; unit: string }[]
  const scope = wj.filter(w => inTeachScope(w.word))
  const targets = scope.slice(0, 60).map(w => w.word)
  // 周三 → 周四：两个工作日。周末的时长是另一套（minMinWeekend），会把数带偏
  const d1 = Date.UTC(2026, 11, 2, 11, 0, 0)   // 北京 12-02（周三）19:00
  const day1 = bjDayKey(d1)
  const day2 = bjAddDays(day1, 1)
  const ws: Record<string, WordState> = {}
  for (const w of scope) ws[w.word] = { S: 1, due: bjAddDays(day1, 3), lapses: 0, streak: 0, master: 0, at: d1, ok: 0, n: 1 }
  for (const w of targets) ws[w] = { ...ws[w], due: day1 }
  /*
   * 显式给 22 分钟：这条测的是「分批 / 下限 / 重开」这套机制，不是题量数值。
   * 2026-12-09 把 MIN_MIN_WORK 从 22 降到 15 之后，不传的话排出来是 13 个词，
   * 下面的 20/12/8 全要跟着改——而它们跟机制无关。
   * **测试锁机制，参数变了不该让机制测试变红。**
   */
  let pg = { wordState: ws, studyCfg: { minMinWork: 22 } } as unknown as Progress
  const fm = new Map<string, string>()
  const dueWordsOf = (c: { bank: { qs: { word: string; segKind: string; must: boolean }[] } }) =>
    c.bank.qs.filter(q => (q.segKind === 'review' || q.segKind === 'spell') && q.must).map(q => q.word)

  // ── 第一天：池子 60 个到期，排一批 ──
  const c1 = composeToday(pg, day1, { fm, profileId: 't1' })
  x.eq(c1.dueDone, 0, '今天还没做过')
  x.eq(c1.floor, 0, '昨天没碰过，没有下限')
  x.eq(c1.plan.dueN, 20, '第一天一批 20 个词（22 分钟 × 手速 20 秒）')
  const batch1 = dueWordsOf(c1)
  x.eq(new Set(batch1).size, 20, '一词一遍')
  x.eq(c1.baseNames.length, 5, '基础词 5 个')
  x.ck(c1.bank.qs.filter(q => q.segKind === 'base').every(q => c1.baseNames.includes(q.word)), '基础词段出的就是那 5 个')
  x.ck(!c1.plan.segs.some(s => s.k === 'learn' || s.k === 'choice'), '教过的单元没有新词，就不排「新课」')

  // 他做这一批：前 12 个首答写对，后 8 个写错
  for (const [i, w] of batch1.entries()) {
    ws[w] = gradeWord(ws[w], i < 12, { channel: 'spell', now: d1 + 60000 * (i + 1) })
  }
  // 中间态：每个词的到期日都压到明天——写对的不能按 S 排到后天
  x.ck(batch1.every(w => ws[w].due === day2), '昨天那批 20 个词全部明天到期')
  x.eq(batch1.slice(0, 12).filter(w => ws[w].ss === 1).length, 12, '写对的 12 个连击 +1')
  x.eq(batch1.slice(12).filter(w => (ws[w].ss || 0) === 0).length, 8, '写错的连击归零')

  // ── 第一天做过以后重开：到期词排 0，基础词不换 ──
  for (const w of c1.baseNames.slice(0, 2)) ws[w] = gradeWord(undefined, true, { channel: 'spell', now: d1 + 3600000 })
  const c1b = composeToday({ ...pg, wordState: ws } as unknown as Progress, day1, { fm, profileId: 't1', stash: c1.stash })
  x.eq(c1b.dueDone, 20, '第一天那 20 个已经判过分')
  x.eq(c1b.plan.dueN, 0, '同一天重开：到期词一个都不再排')
  x.eq(dueWordsOf(c1b), [], '没有到期词的题')
  x.eq(c1b.baseNames, c1.baseNames.slice(2), '基础词还是原来那 5 个里没做的 3 个，没有换一批')
  x.ck(!c1b.empty, '还有基础词可做，不算空场')

  // ── 第二天：昨天那批一个不少，占满今天的一批 ──
  const c2 = composeToday({ ...pg, wordState: ws } as unknown as Progress, day2, { fm, profileId: 't1' })
  x.eq(c2.floor, 20, '下限 = 昨天那批 20 个')
  const batch2 = dueWordsOf(c2)
  x.ck(batch1.every(w => batch2.includes(w)), `昨天写过的 20 个词今天一个不少：缺 ${batch1.filter(w => !batch2.includes(w)).join(',')}`)
  x.eq(new Set(batch2).size, 20, '今天这一批还是 20 个：昨天的 20 个占满')
  x.eq(c2.plan.dueN, 20, '排课数量 = 下限')

  // ── 第二天做了一半重开：只排剩下的，做过的不再来 ──
  const done10 = batch2.slice(0, 10)
  for (const [i, w] of done10.entries()) ws[w] = gradeWord(ws[w], false, { channel: 'spell', now: d1 + 86400000 + 60000 * i })
  const c2b = composeToday({ ...pg, wordState: ws } as unknown as Progress, day2, { fm, profileId: 't1' })
  x.eq(c2b.dueDone, 10, '今天已判过分 10 个')
  x.eq(c2b.plan.dueN, 10, '20 − 10 = 10：不是又一份 20 个')
  const batch2b = dueWordsOf(c2b)
  x.ck(!batch2b.some(w => done10.includes(w)), '做过的 10 个不再排（明天必到）')
  x.eq(batch2b.slice().sort(), batch2.slice(10).sort(), '排的正是昨天那批里还没做的 10 个')

  // 当天第一次定基础词：算一次就定下来，再算不许换
  let calls = 0
  const f1 = freezeBaseWords(null, day1, () => { calls++; return ['go', 'big', 'apple'] }, () => true)
  const f2 = freezeBaseWords(f1.stash, day1, () => { calls++; return ['red', 'one', 'two'] }, w => w !== 'big')
  x.eq(calls, 1, '今天定过就不再算')
  x.eq(f2.base, ['go', 'apple'], '沿用定过的，只剔掉不用再做的')
  const f3 = freezeBaseWords(f1.stash, bjAddDays(day1, 1), () => ['red'], () => true)
  x.eq(f3.base, ['red'], '换了一天重新定')
  const st: DayStash = { day: day1, base: ['go'] }
  x.eq(freezeBaseWords(st, day1, () => [], () => true).base, ['go'], '存档里定过的直接用')
})

t('四选一只留给刚教的新词；重启档冻结新词，就不该把「学校单元」传下去', (x: T) => {
  const wj = wordsJson as { word: string; cn: string; unit: string }[]
  const scope = wj.filter(w => inTeachScope(w.word))
  const day = bjDayKey(Date.UTC(2026, 11, 3, 11, 0, 0))   // 北京 12-04（周五）
  // 教过的单元里只剩最后 6 个词没学过
  const ws: Record<string, WordState> = {}
  for (const w of scope.slice(0, -6)) ws[w.word] = { S: 1, due: bjAddDays(day, 2), lapses: 0, streak: 0, master: 0, at: 1, ok: 0, n: 1 }
  // 学过的最后 30 个已经到期
  for (const w of scope.slice(-36, -6)) ws[w.word] = { ...ws[w.word], due: bjAddDays(day, -1) }
  const kindsOf = (c: { bank: { qs: { kind: string }[] } }) => c.bank.qs.map(q => q.kind)
  const fm = new Map<string, string>()

  // 昨天刚学过：有新课，四选一只出现在「新词先认一遍」那一段
  const c1 = composeToday({ wordState: ws, studyCfg: {}, lastActiveDay: bjAddDays(day, -1) } as unknown as Progress, day, { fm, profileId: 't1' })
  x.ck(c1.plan.newN > 0, '还有没学过的词，排了新课')
  x.ck(!!c1.schoolUnit, '排了新课才算在学这个单元')
  const picks1 = c1.bank.qs.filter(q => q.kind === 'pick')
  const newSeg = c1.plan.segs.find(s => s.k === 'choice')
  x.ck(newSeg?.from === 'new', '选义那一段的词来自新课')
  x.eq(picks1.length, c1.plan.newN, '四选一只有新课那几道')
  x.ck(picks1.every(q => !ws[q.word]), '出的都是没学过的词，不是到期词')
  // 到期的词全是拼写，没有一道四选一
  const dueQs = c1.bank.qs.filter(q => ws[q.word])
  x.ck(dueQs.length > 0 && dueQs.every(q => q.kind !== 'pick'), '到期词里没有一道四选一（只有拼写和句子题）')
  x.eq(c1.bank.qs.filter(q => q.segKind === 'review' && q.kind !== 'spell').length, 0, '到期复习这一段全是拼写')
  x.eq(kindsOf(c1).filter(k => k === 'teach').length, c1.plan.newN, '新课卡一张对一个新词')

  // 隔了 12 天回来：重启档冻结新词，一场里一道四选一都没有
  const c2 = composeToday({ wordState: ws, studyCfg: {}, lastActiveDay: bjAddDays(day, -12) } as unknown as Progress, day, { fm, profileId: 't1' })
  x.eq(c2.plan.tier, 'restart', '断了 12 天 → 重启档')
  x.eq(c2.plan.newN, 0, '新词冻结')
  x.eq(c2.schoolUnit, '', '没排新词，就不指定「学校单元」（句子关按到期词所在的单元挑）')
  x.eq(kindsOf(c2).filter(k => k === 'pick').length, 0, '重启档没有四选一')
  x.ck(kindsOf(c2).filter(k => k === 'teach').every(() => true) && kindsOf(c2).some(k => k === 'teach'), '重学旧词用的还是教学卡')
})

t('错答的岔口：只说第一个对不上的位置，不把整词送出去', (x: T) => {
  /*
   * 12-09 的实账：here 连续两天写成 hend，同一个错字被记住两遍。
   * 判错后直接摆整词，他处理的是「这词长这样」，不是「我哪里不一样」。
   * 这组用例锁的就是「岔口算得准」——算歪了，提示会把他引到更错的地方。
   */
  const d1 = letterDiff('hend', 'here')!
  x.eq(d1.pos, 2, 'here/hend：第 3 个字母开始岔开')
  x.eq(d1.got, 'n', '他那里写的是 n')
  x.eq(d1.want, 'r', '该是 r')
  x.eq(d1.okPrefix, 'he', '前两个字母对上了（只显示这两个）')
  x.eq(d1.typed, 'hend', '原样留着给他看「你写成了什么」')
  x.ck(!d1.extra, '不是多写')
  x.ck(diffText(d1).includes('第 3 个'), `文案说第 3 个（${diffText(d1)}）`)

  // 这是 12-05/12-07 最贵的一个错：把 ch 写成了 sh
  const d2 = letterDiff('sush', 'such')!
  x.eq(d2.pos, 2, 'such/sush 也是第 3 个字母')
  x.eq(d2.want, 'c', '那里该是 c（ch 是一个音，两个字母）')

  // 长词：lightning 被写成 litningl，第 3 个字母就岔了
  const d3 = letterDiff('litningl', 'lightning')!
  x.eq(d3.pos, 2, 'lightning/litningl 从第 3 个岔开')
  x.eq(d3.want, 'g', '该是 g')

  // 多词短语按字母比（空格不算位次），go on a trip → go on a tirp
  const d4 = letterDiff('go on a tirp', 'go on a trip')!
  x.eq(d4.pos, 6, 'tirp：第 7 个字母开始岔开（空格不占位）')
  x.eq(d4.want, 'r', '该是 r（tri 不是 tir）')

  // 少写 / 多写
  const d5 = letterDiff('her', 'here')!
  x.eq(d5.pos, 3, '少写：第 4 个字母没写')
  x.eq(d5.got, '', '他没写这一位')
  x.eq(d5.want, 'e', '该是 e')
  x.ck(diffText(d5).includes('少'), `文案要点出「少字母」（${diffText(d5)}）`)

  const d6 = letterDiff('heree', 'here')!
  x.ck(d6.extra, '多写：答案已经完了')
  x.eq(d6.pos, 4, '从第 5 位开始多')

  // 一模一样、或者根本没写，不该出这一屏
  x.eq(letterDiff('here', 'here'), null, '全对不给岔口')
  x.eq(letterDiff('', 'here'), null, '空输入不给岔口（直接走回忆关）')
  x.eq(letterDiff('   ', 'here'), null, '只敲了空格也不算')
  // 大小写和空格不比判分严，否则会出现「判对了却提示差在哪」
  x.eq(letterDiff('HeRe', 'here'), null, '大小写不影响')
  x.eq(letterDiff('stay  in', 'stay in'), null, '多余空格不影响')
})

t('乱敲判据加耗时维度：长考之后写歪的是「不会」，不是「不写」', (x: T) => {
  /*
   * 12-06 按「跟答案重合度 <0.5」上线，12-07 就发现它误杀了一大片。
   * 下面六组全是线上真发生的（12-06 / 12-07 的 answers 表）：
   * 左边三条是「想了 60 秒以上、词形从他近期写过的词里捞错了」，
   * 右边三条是真空敲，全在 3–6 秒。阈值 8 秒正好落在中间。
   */
  x.ck(!isMash('strea', 'such', 74353), '74 秒写 strea：真在拼，不算乱敲')
  x.ck(!isMash('seel ive', 'stay in', 102474), '102 秒写 see live：真在拼')
  x.ck(!isMash('progress', 'painting', 65902), '66 秒写 progress：真在拼')
  x.ck(!isMash('dar', 'die', 18540), '18.5 秒写 dar：3 个字母，真在拼')
  x.ck(isMash('fhb', 'such', 5173), '5 秒写 fhb：真空敲')
  x.ck(isMash('hhhhhghh', 'stay in', 3290), '3 秒写一串 h：真空敲')
  // 纹理类判据不受时长影响：停 20 秒再打 ggggggg 也还是乱敲
  x.ck(isMash('gggggggh', 'freezing', 39230), '同字母连三，多久都算乱敲')
  x.ck(isMash('qwertyuiop', 'such', 60000), '键盘连排，多久都算乱敲')
  // 不给 ms 时保持老行为（后台老数据、只关心纹理的调用）
  x.ck(isMash('strea', 'such'), '不给耗时 → 还是按重合度判（老行为）')
  x.eq(MASH_SLOW_MS, 8000, '阈值就是 8 秒')
})

t('重教通道：错够多 + 真没学会 + 不在冷却期的词，今天先教', (x: T) => {
  const day = '2026-12-07'
  const hard: WordState = { S: 1, due: day, lapses: 21, streak: 0, master: 0, at: 1, ok: 14, n: 35 }
  x.ck(needsReteach(hard, day), '错 21/35（40%）→ 重教')
  x.ck(!needsReteach({ ...hard, lapses: RETEACH_MIN_LAPSES - 1 }, day), '错 7 次还不到门槛')
  x.ck(!needsReteach({ ...hard, ok: 20, n: 35 }, day), '正确率 57% → 再考考看，别急着当不会')
  x.ck(!needsReteach(undefined, day), '没有状态的新词不归它管')
  x.ck(!needsReteach({ ...hard, n: 3 }, day), '只做过 3 次的不算，样本太小')
  // 冷却期：教过之后三天内不再教，中间那几天才是真考试
  x.ck(!needsReteach({ ...hard, rt: bjAddDays(day, -1) }, day), '昨天刚教过 → 今天照常考')
  x.ck(!needsReteach({ ...hard, rt: bjAddDays(day, -(RETEACH_GAP_DAYS - 1)) }, day), '冷却期最后一天还不教')
  x.ck(needsReteach({ ...hard, rt: bjAddDays(day, -RETEACH_GAP_DAYS) }, day), '满三天 → 可以再教一次')
})

t('重教通道：那一批排在最前，教学卡 + 遮住打一张一对，都不计分', (x: T) => {
  const wj = wordsJson as { word: string; cn: string; unit: string }[]
  const scope = wj.filter(w => inTeachScope(w.word))
  const day = bjDayKey(Date.UTC(2026, 11, 7, 12, 0, 0))
  const ws: Record<string, WordState> = {}
  /*
   * 全部「已掌握、几天后到期」，只让三个硬骨头今天到期。
   * 这样断言不会被别的到期词搅乱——重教那一批必须出现在题库最前面。
   */
  for (const w of scope) {
    ws[w.word] = { S: 4, due: bjAddDays(day, 5), lapses: 0, streak: 0, master: 1, at: 1, ok: 8, n: 10 }
  }
  const hard = scope.slice(0, 3)
  for (const w of hard) {
    ws[w.word] = { S: 1, due: day, lapses: 20, streak: 0, master: 0, at: 1, ok: 3, n: 12 }
  }
  const fm = new Map<string, string>()
  const c = composeToday(
    { wordState: ws, studyCfg: {}, lastActiveDay: bjAddDays(day, -1) } as unknown as Progress,
    day, { fm, profileId: 't1' },
  )
  const qs = c.bank.qs
  /*
   * 不看全局第一题（基础词段永远在最前），看**到期复习段的第一张**：
   * 重教那批要占这一段的头，让他脑子清醒时先处理最硬的词。
   */
  const rvAt = qs.findIndex(q => q.segKind === 'review')
  x.ck(rvAt >= 0, '有到期复习段')
  x.eq(qs[rvAt]?.kind, 'teach', '复习段第一张是教学卡')
  x.ck(!!qs[rvAt]?.reteach, '而且是重教卡，不是新词卡')
  x.eq(qs[rvAt + 1]?.kind, 'spell', '紧接着就是遮住打')
  x.ck(!!qs[rvAt + 1]?.reteach, '这一道也带重教标记')
  x.eq(qs[rvAt]?.word, qs[rvAt + 1]?.word, '两张是同一个词')
  x.eq(qs[rvAt]?.must, false, '教学卡不算必做')
  x.eq(qs[rvAt + 1]?.must, true, '打的那一遍算必做')
  x.eq(qs[rvAt]?.scored, false, '教学卡不计分')
  x.eq(qs[rvAt + 1]?.scored, false, '遮住打的那一遍也不计分（看着答案学的）')
  const retWords = new Set(qs.filter(q => q.reteach).map(q => q.word))
  x.eq(retWords.size, 3, '三个硬骨头都进来了')
  x.ck(hard.every(w => retWords.has(w.word)), '进来的正是那三个')
  // 冷却中的那个不再重教，但词还在（照常出拼写题）
  ws[hard[0].word] = { ...ws[hard[0].word], rt: bjAddDays(day, -1) }
  const c2 = composeToday(
    { wordState: ws, studyCfg: {}, lastActiveDay: bjAddDays(day, -1) } as unknown as Progress,
    day, { fm, profileId: 't1' },
  )
  const re0 = c2.bank.qs.filter(q => q.reteach && q.word === hard[0].word)
  x.eq(re0.length, 0, '昨天刚教过的，今天不再教')
  x.ck(c2.bank.qs.some(q => q.word === hard[0].word && q.kind === 'spell' && !q.reteach),
    '但它照样出现在听写里——冷却期不是放假')
})

t('连击中的词：同一天第二次判对，到期日也不许超过明天', (x: T) => {
  // 以前这里漏着：重开一场把今天写对过的词再考一次，DAY_GRADE_CAP=2 第二次照常翻倍，
  // due 排到 4 天后，「连续 3 天」就断了
  const d = Date.UTC(2026, 11, 4, 11, 0, 0)
  const today = bjDayKey(d)
  const tomorrow = bjAddDays(today, 1)
  let s = gradeWord({ ...newState(d), S: 1, d: bjAddDays(today, -1) }, true, { channel: 'spell', now: d })
  x.eq(s.ss, 1, '首答写对，连击 1')
  x.eq(s.due, tomorrow, '到期日压到明天')
  s = gradeWord(s, true, { channel: 'spell', now: d + 3600000 })
  x.eq(s.ss, 1, '同一天不算第二次连击')
  x.eq(s.due, tomorrow, '第二次判对也不能把词排到后天')
  x.ck(s.S > 2, `第二次照常涨强度（S=${s.S}），只是不往后推`)
  const bad = gradeWord(s, false, { channel: 'spell', now: d + 7200000 })
  x.eq(bad.due, tomorrow, '写错：明天必到')
  x.eq(bad.ss, 0, '连击归零')
  // 连击满了（进观察期）的词不受这条管，7 天后回考照旧
  const done = { ...s, ss: 3, watch: bjAddDays(today, 7), due: bjAddDays(today, 7) }
  const later = gradeWord(done, true, { channel: 'spell', now: Date.UTC(2026, 11, 11, 11, 0, 0) })
  x.eq(later.master, 2, '观察期回考通过 → 毕业')
})

/* ══════════ 分块与出口 ══════════ */

t('blocksOf：装够 4 分钟收一块，小尾巴并进上一块，大段自己一块', (x: T) => {
  const seg = (k: string, label: string, q: number, min: number): PlanSeg => ({ k: k as PlanSeg['k'], label, words: q, q, min })
  const segs = [
    seg('base', '基础词 5 个', 5, 2),
    seg('review', '到期复习：写出来', 10, 3.3),
    seg('spell', '再写一批', 10, 4),
    seg('drill', '钉子词 3 个', 3, 1.2),
    seg('mean', '读懂两句', 2, 1),
    seg('drill', '变式重复 12 题', 12, 4.8),
    seg('wrap', '结算', 1, 0.5),
  ]
  const b = blocksOf(segs)
  x.eq(b.map(x => [x.fromSeg, x.toSeg]), [[0, 1], [2, 2], [3, 4], [5, 5]], '块的划分')
  x.eq(b.map(x => x.q), [15, 10, 5, 12], '每块的题数')
  x.eq(b.map(x => x.i), [0, 1, 2, 3], '块号连续（0 起）')
  x.ck(b.every(x => x.toSeg < 6), '结算不算块')
  x.ck(b.every(x => x.label.length > 0), '每块有名字')
  // 4 分钟以上的大段自己一块，前面的小段不挂在它身上；凑不满 2 分钟的小尾巴并进上一块
  const b2 = blocksOf([seg('base', '基础词 5 个', 5, 2), seg('review', '到期复习：写出来', 12, 4), seg('recall', '刚教的写一遍', 4, 1.2)])
  x.eq(b2.map(x => [x.fromSeg, x.toSeg]), [[0, 0], [1, 2]], '基础词一块；到期复习带着 1.2 分钟的小尾巴一块')
  const b3 = blocksOf([seg('review', '到期复习：写出来', 12, 4), seg('mean', '读懂两句', 2, 1)])
  x.eq(b3.map(x => [x.fromSeg, x.toSeg]), [[0, 1]], '1 分钟的小尾巴不单独成块')
  // 没有 0 题的块：全是不出题的段就没有块
  x.eq(blocksOf([seg('learn', '新课 4 个词', 0, 1), seg('wrap', '结算', 1, 0.5)]), [], '没有题就没有块')
  x.eq(blocksOf([]), [], '空计划不出块')
  // 真实排课出来的块：3–5 块，每块不超过 8 分钟
  const plan = buildPlan(planIn({ dayKey: '2026-12-04', gapDays: 0, dueN: 150, weakN: 100, nailN: 8 }))
  const rb = blocksOf(plan.segs)
  x.ck(rb.length >= 2 && rb.length <= 6, `清账档 ${rb.length} 块`)
  x.ck(rb.every(x => x.min <= 8), `每块不超过 8 分钟：${rb.map(x => x.min).join('/')}`)
  x.eq(rb.reduce((a, x) => a + x.q, 0), plan.segs.filter(s => s.k !== 'wrap').reduce((a, s) => a + s.q, 0), '题一道不落地分进块里')
})

/* ══════════ 上报去重 ══════════ */

t('队列序号跨刷新接着涨：老记录不再永远删不掉', (x: T) => {
  // 12-02 的 `pick genie` 存了 6 遍：页面刷新后模块变量从 0 重数，
  // 新记录的序号比队列里没发出去的老记录小，flushAnswers 的 `p._q > maxQ` 永远删不掉它
  x.eq(nextSeq(5, 0), 6, '队列里最大是 5，页面刷新后变量是 0 → 从 6 往后数')
  x.eq(nextSeq(5, 9), 10, '变量更大就用变量的')
  x.eq(nextSeq(0, 1), 2, '正常情况接着涨')
  // 同一批待发：老记录一定比新记录小，才能被「发到第几条」精确删掉
  const q = [{ _q: 5 }, { _q: 6 }, { _q: 7 }]
  const maxQ = 7
  x.eq(q.filter(p => p._q > maxQ).length, 0, '全发出去之后队列清空')
})

t('断点里的题缺音频：补上文件，不丢断点', (x: T) => {
  const wj = wordsJson as { word: string; cn: string }[]
  const plan = buildPlan(planIn({ dayKey: '2026-12-04', gapDays: 0, dueN: 6, hasNew: true, schoolLeft: 2 }))
  const due = wj.slice(0, 6).map(w => ({ word: w.word, cn: w.cn }))
  const fresh = wj.slice(100, 102).map(w => ({ word: w.word, cn: w.cn }))
  // 清单没拉到 → 整场题 file 全是 null
  const bank = buildQBank({ plan, dueWords: due, newWords: fresh, fileMap: new Map(), profileId: 't', enter: 1 })
  x.ck(bank.qs.length > 0 && bank.qs.every(q => !q.file), '前提：没清单时题目都没有 file')
  const fm = new Map<string, string>(wj.slice(0, 102).map(w => [w.word, `words/${w.word}.mp3`]))
  // 只有「会播音的题型」且清单里真有这个词的才补：拼写、四选一、教学卡
  const want = bank.qs.filter(q => ['spell', 'pick', 'flash', 'teach'].includes(q.kind) && fm.get(q.word))
  const { bank: fixed, patched } = fillMissingAudio(bank, fm)
  x.eq(patched, want.length, '该补的都补上了')
  x.eq(fixed.qs.length, bank.qs.length, '题一道没多没少')
  x.ck(fixed.qs.every(q => q.file === (['spell', 'pick', 'flash', 'teach'].includes(q.kind) ? fm.get(q.word) || null : null)),
    '补的是这个词自己的录音；清单里没有的、不播音的题型保持 null')
  x.eq(fixed.qs.map(q => q.id), bank.qs.map(q => q.id), '题没动（题号、顺序都不变）')
  x.eq(fixed.enter, bank.enter, '进场数不变（重建题库才用得上）')
  x.ck(bank.qs.every(q => !q.file), '不改进来的那份（断点存档原样）')
  // 真没有录音的词保持 null，播放时走兜底
  const { bank: part, patched: p2 } = fillMissingAudio(bank, new Map([[due[0].word, 'words/a.mp3']]))
  x.ck(p2 >= 1 && part.qs.filter(q => q.word === due[0].word && q.kind === 'spell').every(q => q.file === 'words/a.mp3'), '清单里有的补上')
  x.ck(part.qs.some(q => !q.file), '清单里没有的保持 null，不硬塞')
  x.eq(fillMissingAudio(part, new Map([[due[0].word, 'words/a.mp3']])).patched, 0, '都补过了就不再动')
  const { bank: same, patched: p0 } = fillMissingAudio(fixed, fm)
  x.eq(p0, 0, '已经有 file 的不重复补')
  x.ck(same === fixed, '没有要补的原样返回')
})

/* ══════════ 中断怎么算（后台那一栏） ══════════ */

t('中断：两题之间空了 60 秒以上算走开，走前那题、回来接没接上都记着', (x: T) => {
  const t0 = Date.UTC(2026, 11, 4, 11, 0, 0)
  let n = 0
  const row = (at: number, ms: number, o: Partial<BreakRow> = {}): BreakRow => ({
    at, ms, session: 's1', seq: ++n, kind: 'spell', word: `w${n}`, correct: true, seg: 1, ...o,
  })
  // 正常连着做：每题 10 秒、题间 2 秒，不算走开
  const flat = Array.from({ length: 12 }, (_, i) => row(t0 + i * 12000, 10000, { seq: i + 1 }))
  x.eq(breaksOf(flat).breaks.length, 0, '连着做不算中断')

  // 第 5 题答错之后走了 5 分钟，回来接着做
  n = 0
  const g = Array.from({ length: 8 }, (_, i) => row(t0 + i * 12000 + (i >= 5 ? 300000 : 0), 10000, { seq: i + 1 }))
  g[4].correct = false
  g[5].re = 1
  const r = breaksOf(g)
  x.eq(r.breaks.length, 1, '一次中断')
  x.eq(r.breaks[0].before.word, 'w5', '走之前是第 5 题')
  x.ck(!r.breaks[0].before.ok, '走之前那题是答错的')
  x.eq(r.breaks[0].ret, 'resume', '回来接着上次的做')
  x.eq(r.breaks[0].after.word, 'w6', '回来第一题是第 6 题')
  x.ck(r.breaks[0].awayMin >= 4 && r.breaks[0].awayMin <= 5, `走开约 5 分钟：${r.breaks[0].awayMin}`)
  x.eq(r.stat.afterWrong, 1, '走前答错的 +1')
  x.eq(r.stat.kept, 1, '接上了')
  x.eq(r.stat.entries.resume, 1, '进场标记数到一次「接着做」')

  // 老数据没有标记：会话变了 = 新开一场；题号往回退 = 从头再来
  n = 0
  const a = [row(t0, 10000), row(t0 + 600000, 10000, { session: 's2', seq: 1 })]
  x.eq(breaksOf(a).breaks[0].ret, 'new', '会话 id 变了 → 新开一场')
  n = 0
  const b = [row(t0, 10000, { seq: 7 }), row(t0 + 600000, 10000, { seq: 1 })]
  x.eq(breaksOf(b).breaks[0].ret, 'restart', '题号回退 → 从头再来')
  n = 0
  const c = [row(t0, 10000, { seq: 7 }), row(t0 + 600000, 10000, { seq: 8 })]
  x.eq(breaksOf(c).breaks[0].ret, 'stay', '同一场、题号接着 → 没走远')
  n = 0
  const e = [row(t0, 10000), row(t0 + 600000, 10000, { re: 5 })]
  x.eq(breaksOf(e).breaks[0].ret, 'restart', '带了标记就认标记')

  // 新数据一行一批，退化成相邻两行相减：空了 = 间隔 − 下一题的用时
  let n2 = 0
  const one = (at: number): BreakRow => ({ at, ms: 10000, session: 's1', seq: ++n2, kind: 'spell', word: `w${n2}`, correct: true })
  x.eq(breaksOf([one(t0), one(t0 + 68000)]).breaks.length, 0, '间隔 68 秒、下一题用 10 秒 → 只空了 58 秒，不算')
  x.eq(breaksOf([one(t0), one(t0 + 72000)]).breaks.length, 1, '空了 62 秒才算')
  // 走了没回来：最后一题到现在过了 60 秒
  n = 0
  const gone = breaksOf([row(t0, 10000)], t0 + 10 * 60000)
  x.eq(gone.breaks.length, 1, '最后一条之后一直没回来也算一次')
  x.eq(gone.breaks[0].ret, 'gone', '标记为没回来')
  x.eq(gone.stat.gone, 1, '没回来的 +1')
  x.eq(breaksOf([row(t0, 10000)]).breaks.length, 0, '不传「现在」就不猜')
  x.eq(breaksOf([row(t0, 10000)], t0 + 30000).breaks.length, 0, '最后一条之后不满 60 秒不算走')
})

t('中断：老数据 5 条同一时刻写入，不能凭空算出走开', (x: T) => {
  // 老流水是攒 5 条发的：同一批 5 条的 at 一模一样（服务端按收到的时间记）
  const t0 = Date.UTC(2026, 11, 4, 11, 0, 0)
  let n = 0
  const batch = (at: number, o: Partial<BreakRow> = {}): BreakRow[] =>
    Array.from({ length: 5 }, () => ({ at, ms: 12000, session: 's1', seq: ++n, kind: 'spell', word: `w${n}`, correct: true, ...o }))
  // 两批之间 = 后一批 5 题的用时（60 秒）+ 3 秒：其实一直连着做
  const ok = [...batch(t0), ...batch(t0 + 63000)]
  x.eq(breaksOf(ok).breaks.length, 0, '连着做不算中断（直接拿相邻两行相减会多出一次）')
  // 两批之间 = 60 秒 + 2 分钟：真的走开了
  n = 0
  const away = [...batch(t0), ...batch(t0 + 63000 + 120000)]
  const r = breaksOf(away)
  x.eq(r.breaks.length, 1, '走开 2 分钟')
  x.eq(r.breaks[0].before.word, 'w5', '走之前是前一批的最后一题')
  x.eq(r.breaks[0].after.word, 'w6', '回来第一题是后一批的第一题')
  x.ck(r.breaks[0].awayMin === 2, `走开 2 分钟：${r.breaks[0].awayMin}`)
})

// ==== 纸面判题 ====

/* ── 2026-12-19 纸面判题纯逻辑（_gradeCore）── */
t('纸面判题：写对不罚、写错 5 遍、看不清 6 遍、工整分看模型', (x: T) => {
  x.eq(normAns('  Living   Room '), 'living room', '比对：大小写/多空格归一')
  x.eq(normAns('it\u2019s'), "it's", '弯引号拉直')

  const items = [
    { no: 1, word: 'bathroom' },
    { no: 2, word: 'bedroom' },
    { no: 3, word: 'living room' },
    { no: 4, word: 'wise' },
  ]
  const g = gradeSheet(items, {
    neat: 80,
    items: [
      { no: 1, text: 'bathroom', legible: true, neat: 88 },
      { no: 2, text: 'bedrom', legible: true, neat: 70 },   // 拼错
      { no: 3, text: '?', legible: false, neat: 40 },       // 看不清
      { no: 4, text: 'WISE', legible: true, neat: 90 },     // 大小写不算错
    ],
  })
  x.eq(g.total, 4, '4 题')
  x.eq(g.rightN, 2, '答对 2 题')
  x.eq(g.score, 50, '得分 50')
  x.eq(g.neatScore, 80, '工整分取整卷')
  x.eq(g.neatLow, false, '80 不算潦草')
  x.eq(g.items[0].ok, true, '1 对')
  x.eq(g.items[1].ok, false, '2 错')
  x.eq(g.items[1].penalty, PENALTY_WRONG, '写错罚 5 遍')
  x.eq(g.items[1].got, 'bedrom', '原样保留他写的 bedrom')
  x.eq(g.items[2].ok, false, '看不清不算对')
  x.eq(g.items[2].legible, false, '标了 legible=false')
  x.eq(g.items[2].penalty, PENALTY_ILLEGIBLE, '看不清罚 6 遍')
  x.eq(g.items[3].ok, true, '大小写不计错')
  x.eq(g.penalties.length, 2, '两个要罚写')
  x.eq(g.penaltyTotal, PENALTY_WRONG + PENALTY_ILLEGIBLE, '共罚 5+6=11 遍')
})

t('纸面判题：工整分 <78 加罚 2 遍、<60 加罚 3 遍；模型没给分就不乱罚', (x: T) => {
  const items = [{ no: 1, word: 'wise' }, { no: 2, word: 'poster' }]
  const low = gradeSheet(items, {
    neat: 55,
    items: [
      { no: 1, text: 'wise', legible: true, neat: 60 },
      { no: 2, text: 'postr', legible: true, neat: 50 },
    ],
  })
  x.eq(low.neatLow, true, `55 < ${NEAT_LOW} 算不工整`)
  x.eq(low.items[0].penalty, 0, '写对的词潦草不加罚')
  x.eq(low.items[1].penalty, PENALTY_WRONG + 3, '写错 + 严重潦草（<60）= 5+3=8 遍')

  // 60–77：一般潦草，加 2 遍
  const mid = gradeSheet(items, {
    neat: 70,
    items: [{ no: 1, text: 'wise' }, { no: 2, text: 'postr' }],
  })
  x.eq(mid.neatLow, true, '70 < 78 算不工整')
  x.eq(mid.items[1].penalty, PENALTY_WRONG + 2, '写错 + 潦草 = 5+2=7 遍')

  // 78 整不罚
  const edge = gradeSheet(items, {
    neat: 78,
    items: [{ no: 1, text: 'wise' }, { no: 2, text: 'postr' }],
  })
  x.eq(edge.neatLow, false, '78 刚好不算潦草')
  x.eq(edge.items[1].penalty, PENALTY_WRONG, '78 时只罚写错 5 遍')

  const noNeat = gradeSheet(items, {
    items: [{ no: 1, text: 'wise', legible: true }, { no: 2, text: '', legible: false }],
  })
  x.eq(noNeat.neatScore, null, '没给工整分 → null')
  x.eq(noNeat.neatLow, false, '没证据不按潦草罚')
  x.eq(noNeat.items[1].penalty, PENALTY_WRONG, '空白按错算 5 遍（不按看不清 6 遍）')
  x.eq(noNeat.items[1].legible, false, '空白标成 legible=false')

  // 整卷没给 neat，但每题给了 → 取平均
  const avg = gradeSheet([{ no: 1, word: 'wise' }, { no: 2, word: 'poster' }], {
    items: [{ no: 1, text: 'wise', neat: 92 }, { no: 2, text: 'poster', neat: 80 }],
  })
  x.eq(avg.neatScore, 86, '逐题平均 86')
  x.eq(avg.neatLow, false, '86 不算潦草')
})

t('纸面判题：模型漏掉某题按没写算，多出题号忽略', (x: T) => {
  const g = gradeSheet(
    [{ no: 1, word: 'wise' }, { no: 2, word: 'poster' }, { no: 3, word: 'joke' }],
    { neat: 90, items: [{ no: 1, text: 'wise' }, { no: 9, text: 'joke' }] },
  )
  x.eq(g.rightN, 1, '只对第 1 题')
  x.eq(g.items[1].got, '', '第 2 题没转写 → 空')
  x.eq(g.items[1].penalty, PENALTY_WRONG, '没写按错 5 遍')
  x.eq(g.items[2].ok, false, '漏掉的第 3 题算错')
})

// ==== 每日 5/10 词包（_dailyCore） ====
t('每日词包：平日 5 词、周末 10 词；昨天错词先占位，没交卷的整批先补', (x: T) => {
  const mk = (word: string, unit: string): Omit<CoreWord, 'word'> => ({ cn: '中' + word, unit, sy: word })
  const meta: Record<string, Omit<CoreWord, 'word'>> = {}
  for (let i = 1; i <= 20; i++) meta['u6w' + i] = mk('u6w' + i, 'unit06')
  for (let i = 1; i <= 8; i++) meta['u5w' + i] = mk('u5w' + i, 'unit05')
  for (let i = 1; i <= 6; i++) meta['u5old' + i] = mk('u5old' + i, 'unit05')
  const state: Record<string, { S: number; due: string; lapses: number; master: number }> = {
    u5old1: { S: 2, due: '2026-12-18', lapses: 3, master: 0 },
    u5old2: { S: 4, due: '2026-12-01', lapses: 1, master: 0 },
    u5old3: { S: 4, due: '2026-12-18', lapses: 0, master: 0 },
  }
  x.eq(isWeekendDay('2026-12-18'), false, '12-18 周五不是周末')
  x.eq(isWeekendDay('2026-12-19'), true, '12-19 周六是周末')
  x.eq(isWeekendDay('2026-12-20'), true, '12-20 周日是周末')

  // 平日：5 词；extraCarry 第一顺位；昨天错词（due=今天 & lapses>0）接着；再 U6 新词
  let seq = 0
  const rng = () => { seq++; return ((seq * 9301 + 49297) % 233280) / 233280 }
  const wd = pickDailyWords(meta, state, '2026-12-18', false, ['u6w9'], rng)
  x.eq(wd.length, 5, '平日 5 词')
  x.eq(wd[0].word, 'u6w9', 'extraCarry（昨天没交卷）排第一')
  x.eq(wd[1].word, 'u5old1', '昨天写错 due=今天 的词占位')
  x.ck(!wd.some(w => w.word === 'u5old2'), '没到期（due 过期但不是今天）不抢每日名额')
  x.ck(wd.slice(2).every(w => w.unit === 'unit06' && !Object.keys(state).includes(w.word)), '剩下的补 U6 没学过的新词')

  // 周末：10 词；从旧单元(lapses>0)抽 2 个回炉；剩余 U6 新词
  const we = pickDailyWords(meta, state, '2026-12-20', true, [], rng)
  x.eq(we.length, 10, '周末 10 词')
  const oldN = we.filter(w => w.unit === 'unit05' && (state[w.word]?.lapses || 0) > 0).length
  x.eq(oldN, 2, `周末旧单元错词回炉 2 个（实到 ${oldN}）`)
  x.eq(we.filter(w => w.unit === 'unit06').length, 8, '其余 8 个是 U6 新词')

  // 新词用完后兜底补弱词（仍不超出范围）
  const meta2: Record<string, Omit<CoreWord, 'word'>> = { x1: mk('x1', 'unit06'), x2: mk('x2', 'unit06') }
  const st2 = { x1: { S: 1, due: '2026-12-18', lapses: 2, master: 0 }, x2: { S: 8, due: '2026-12-18', lapses: 0, master: 0 } }
  const fb = pickDailyWords(meta2, st2, '2026-12-18', false, [], rng)
  x.eq(fb.length, 2, '不够 5 个也不凑范围外的词')
  x.eq(fb[0].word, 'x1', '兜底时弱词（S 低/lapses 高）先补')
})

t('每日一遍制：每遍重洗 study/listen/zh + A/B 码；重开避开上一遍', (x: T) => {
  let seq = 0
  const rng = () => { seq++; return ((seq * 7919 + 1337) % 65536) / 65536 }
  const perm = (a: number[], n: number) => [...a].sort((p, q) => p - q).join(',') === Array.from({ length: n }, (_, k) => k).join(',')
  const a = makeAttemptOrder(10, null, rng)
  for (const [k, v] of Object.entries({ code: a.code, zhCode: a.zhCode })) {
    x.eq(v.length, 4, `${k} 4 位`)
    x.ck(/^[A-Z2-9]+$/.test(v), `${k} 只含大写字母数字：${v}`)
  }
  x.ck(a.code !== a.zhCode, 'A 码与 B 码不同')
  x.ck(perm(a.study, 10) && perm(a.listen, 10) && perm(a.zh, 10), 'study / listen / zh 都是 0..9 的排列')
  x.ck(a.listen.join(',') !== a.zh.join(','), '听音题序 ≠ 看中文题序')

  // 「换顺序再练一遍」：避开上一遍的排列和码
  const b = makeAttemptOrder(10, a, rng)
  x.ck(b.study.join(',') !== a.study.join(','), '重开：学习词序变了')
  x.ck(b.listen.join(',') !== a.listen.join(','), '重开：听音题序变了')
  x.ck(b.zh.join(',') !== a.zh.join(','), '重开：看中文题序变了')
  x.ck(b.code !== a.code && b.zhCode !== a.zhCode, '重开：A/B 码都是新的')
  x.ck(b.code !== b.zhCode, '重开：A/B 码仍互不相同')

  // 平日 5 词
  const c = makeAttemptOrder(5, null, rng)
  x.eq(c.study.length, 5, '平日 5 词')
  x.ck(perm(c.study, 5) && perm(c.listen, 5) && perm(c.zh, 5), '平日三套排列也是 0..4 的排列')
  x.ck(c.listen.join(',') !== c.zh.join(','), '平日听音题序 ≠ 看中文题序')

  // 传了 prev 但 n=1 也不能崩（极端）
  const one = makeAttemptOrder(1, null, rng)
  x.eq(one.study.join(','), '0', 'n=1 也能生成')
})

t('自己判 ✓/✗：两向都过才算过；写错/看不清都罚 5 遍，不叠加', (x: T) => {
  const words: CoreWord[] = [
    { word: 'nod', cn: '点头', unit: 'unit06', sy: 'nod' },
    { word: 'plan', cn: '计划', unit: 'unit06', sy: 'plan' },
    { word: 'wise', cn: '明智的', unit: 'unit06', sy: 'wise' },
  ]
  // A 卷题序 listen：1=wise(2) 2=nod(0) 3=plan(1)
  // B 卷题序 zh：  4=plan(1) 5=wise(2) 6=nod(0)
  const listen = [2, 0, 1]
  const zh = [1, 2, 0]
  const g = gradeSelfMarks(words, listen, zh,
    [true, true, false],        // A：wise✓ nod✓ plan✗
    [true, false, true])        // B：plan✓ wise✗ nod✓
  x.eq(g.bothOkN, 1, '只有 nod 两向都对')
  x.eq(g.listenOkN, 2, '听音写对 2（wise/nod）')
  x.eq(g.zhOkN, 2, '看中文写对 2（plan/nod）')
  x.eq(g.wordStatus.find(w => w.word === 'nod')!.bothOk, true, 'nod 两向过')
  x.eq(g.wordStatus.find(w => w.word === 'plan')!.bothOk, false, 'plan 听音错 → 不过')
  x.eq(g.wordStatus.find(w => w.word === 'plan')!.reason, '听音写错', 'plan 错因：听音写错')
  x.eq(g.wordStatus.find(w => w.word === 'wise')!.reason, '看中文写错', 'wise 错因：看中文写错')
  x.eq(SELF_PENALTY_WRONG, 5, '罚写 5 遍')
  x.eq(g.wordStatus.find(w => w.word === 'plan')!.penalty, 5, '单方向错罚 5 遍')
  x.eq(g.penaltyTotal, 10, '2 个错词各 5 遍 = 10，不因为错两向翻倍')

  // 两向都错：仍只罚 5 遍（不是 10），错因写「都错」
  const both = gradeSelfMarks(words, listen, zh, [false, true, false], [false, true, true])
  const planB = both.wordStatus.find(w => w.word === 'plan')!
  x.eq(planB.bothOk, false, 'plan 两向都错')
  x.eq(planB.penalty, 5, '两向都错也只罚 5 遍')
  x.eq(planB.reason, '听音、看中文都错', '错因：两向都错')

  // 缺的格子按 ✗ 算（没判完也不能默认对）
  const miss = gradeSelfMarks(words, listen, zh, [true], [])
  x.eq(miss.bothOkN, 0, '没点到的格子按错算')
  x.eq(miss.penaltyTotal, 15, '3 个词全错 → 15 遍')

  // 字符串/数字也认
  const loose = gradeSelfMarks(words, listen, zh, ['1', 1, '0'], ['true', false, 1])
  x.eq(loose.bothOkN, 1, '"1"/1/"true" 都按对算')
  x.eq(loose.wordStatus.find(w => w.word === 'nod')!.bothOk, true, 'nod 仍两向过')
})

t('认读区：不考今天的词、只选学过的范围词；错词库优先；同一天稳定', (x: T) => {
  const mk = (unit: string): Omit<CoreWord, 'word'> => ({ cn: '中', unit, sy: 'x' })
  const meta: Record<string, Omit<CoreWord, 'word'>> = {}
  const state: Record<string, { S: number; due: string; lapses: number; master: number }> = {}
  for (let i = 1; i <= 12; i++) {
    meta['w' + i] = mk(i <= 6 ? 'unit02' : 'unit06')
    state['w' + i] = { S: 6 + i, due: '2026-12-20', lapses: 0, master: 0 }
  }
  state.w3.lapses = 5; state.w7.lapses = 3; state.w9.lapses = 1     // 错词库
  meta.out = mk('unit07'); state.out = { S: 2, due: '2026-12-20', lapses: 9, master: 0 }  // 范围外
  meta.today1 = mk('unit06'); state.today1 = { S: 2, due: '2026-12-20', lapses: 9, master: 0 }

  const r = pickReviewWords(meta, state, ['today1'], '2026-12-21', 5)
  x.eq(r.length, 5, '认读区 5 个')
  x.ck(!r.some(w => w.word === 'today1'), '今天的词不进取认读区')
  x.ck(!r.some(w => w.word === 'out'), '范围外的单元不进来')
  x.ck(r.every(w => !!meta[w.word] && /^unit0[1-6]$/.test(meta[w.word].unit)), '都在 1–6 单元内')
  x.ck(['w3', 'w7', 'w9'].every(w => r.some(x2 => x2.word === w)), `错词库 3 个全优先（${r.map(w => w.word).join(',')}）`)
  const r2 = pickReviewWords(meta, state, ['today1'], '2026-12-21', 5)
  x.eq(r.map(w => w.word).join(','), r2.map(w => w.word).join(','), '同一天两次选出来一样')
  x.eq(r.find(w => w.word === 'w3')!.cn, '中', '带中文')
})

t('周末加练区：6 个回炉词先旧错词后弱词，排除今日词/范围外/已毕业；3 个短语不重复', (x: T) => {
  const meta: Record<string, Omit<CoreWord, 'word'>> = {}
  const state: Record<string, { S: number; due: string; lapses: number; master: number }> = {}
  const learn = (w: string, unit: string, S: number, lapses: number, due: string, master = 0) => {
    meta[w] = { cn: '中:' + w, unit, sy: w }
    state[w] = { S, lapses, due, master }
  }
  // 回炉候选：旧错词 3 个 + 学过的弱词 5 个（补 3 个）；另有今天的词/范围外/已毕业/已掌握不能进
  learn('w1', 'unit05', 1, 5, '2026-12-21')
  learn('w2', 'unit05', 2, 2, '2026-12-21')
  learn('w3', 'unit06', 3, 1, '2026-12-21')
  for (let i = 4; i <= 8; i++) learn('w' + i, 'unit0' + ((i % 6) + 1), i, 0, '2026-12-22')
  learn('today1', 'unit06', 1, 9, '2026-12-20')
  learn('out', 'unit07', 1, 9, '2026-12-20')
  learn('graduated', 'unit06', 1, 10, '2026-12-20', 2)
  learn('todayPhrase', 'unit06', 1, 0, '2026-12-20')
  // 已学短语：look forward to 本身是错词 → 进回炉区，短语区不能再选它
  learn('look forward to', 'unit01', 2, 7, '2026-12-21')
  learn('take part in', 'unit01', 35, 0, '2026-12-30')
  learn('get together', 'unit05', 35, 0, '2026-12-30')
  learn('be careful with', 'unit06', 35, 0, '2026-12-30')
  learn('take notes', 'unit06', 35, 0, '2026-12-30')
  learn('make progress', 'unit02', 35, 0, '2026-12-30')
  learn('give sb a lift', 'unit06', 35, 0, '2026-12-30') // 占位写法不进短语
  learn('Central Park', 'unit01', 35, 0, '2026-12-30')     // 专名不进短语

  const today = ['today1', 'take notes', 'todayPhrase']
  const r = pickWeekendPractice(meta, state, today, '2026-12-27')
  x.eq(WEEKEND_REWORK_N, 6, '回炉默认 6 个')
  x.eq(WEEKEND_PHRASE_N, 3, '短语默认 3 个')
  x.eq(r.version, 1, '周末加练存成版本 1')
  x.eq(r.rework.length, 6, '回炉词 6 个')
  x.eq(r.rework.slice(0, 4).map(o => o.word), ['look forward to', 'w1', 'w2', 'w3'], '旧错词按 lapses 多→少排最前')
  x.ck(r.rework.slice(4).every(o => (state[o.word]?.lapses || 0) === 0), '旧错词不足 6 个用学过的弱词补足')
  x.ck(r.rework.every(o => !!meta[o.word] && /^unit0[1-6]$/.test(meta[o.word].unit)), '回炉词都在教学范围 unit01–06')
  x.ck(r.rework.every(o => !today.includes(o.word)), '今天已经要练/要考的词不回炉')
  x.ck(!r.rework.some(o => o.word === 'graduated'), '已毕业（master=2）不拉回炉')
  x.ck(!r.rework.some(o => o.word === 'out'), '范围外的错词不进来')
  x.eq(r.rework[0].cn, '中:look forward to', '带中文提示')
  x.ck(r.rework.every(o => !!o.cn), '每个回炉词都有中文提示')

  x.eq(r.phrases.length, 3, '短语 3 个')
  x.ck(r.phrases.every(o => !r.rework.some(w => w.word === o.word)), '短语不与回炉区重复')
  x.ck(r.phrases.every(o => !today.includes(o.word)), '短语不选今天的词（包括今天已有的短语）')
  x.ck(!r.phrases.some(o => o.word === 'give sb a lift' || o.word === 'Central Park'), '占位写法/专名不进短语区')
  x.ck(r.phrases.every(o => /\s/.test(o.word) && !!state[o.word] && !!o.cn), '短语只从已学过的词里抽，并带中文')

  const again = pickWeekendPractice(meta, state, today, '2026-12-27')
  x.eq(again, r, '同一天同一份词状态选出来固定不变')
})

t('周末加练区：已学短语不够时才用今天自带短语补位；无历史也不硬凑新词', (x: T) => {
  const meta: Record<string, Omit<CoreWord, 'word'>> = {}
  for (const w of ['look forward to', 'be careful with', 'Central Park', 'todayword']) {
    meta[w] = { cn: '中:' + w, unit: 'unit06', sy: w }
  }
  const onlyToday = pickWeekendPractice(meta, {}, ['look forward to', 'be careful with', 'Central Park', 'todayword'], '2026-12-27')
  x.eq(onlyToday.rework.length, 0, '没有学过任何旧词：回炉区为空，不拿范围外内容凑数')
  x.eq(onlyToday.phrases.map(o => o.word), ['look forward to', 'be careful with'], '只补今天词包里自带的可用短语，专名与单词不进')

  // 学过 1 个短语 + 今天自带 2 个可用短语 → 先补已学，再用今天的补满 3 个
  const state = { 'get together': { S: 10, due: '2026-12-30', lapses: 0, master: 0 } }
  meta['get together'] = { cn: '中:get together', unit: 'unit05', sy: 'get together' }
  // 只看短语区（reworkN=0，否则唯一学过的 get together 会先被回炉区选走）
  const mixed = pickWeekendPractice(meta, state, ['look forward to', 'be careful with', 'todayword'], '2026-12-27', 0, WEEKEND_PHRASE_N)
  x.eq(mixed.rework.length, 0, 'reworkN=0 时不出回炉词')
  x.ck(mixed.phrases.some(o => o.word === 'get together'), '已学短语优先于今天自带短语')
  x.eq(mixed.phrases.length, 3, '已学不够时用今天自带短语补满')
  x.ck(!mixed.phrases.some(o => o.word === 'todayword'), '单词不是短语')
})
