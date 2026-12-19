/**
 * 首页主卡（v4）——「今天这一场」的唯一入口。
 *
 * 只在首页显示状态摘要，真正的会话在 /today。
 * 这里的所有数字都来自 lib/todayPlan.composeToday，和 /today 里那一场是同一个函数
 * ——首页说「今天 22 个到期词」，进去就必须是 22 个，不能两边各算一套。
 *
 * 2026-12-03 之前首页自己拼 buildPlan 的入参，漏了「昨天那批必考」的下限和
 * 「今天已做」的扣减：首页说 22 个，进去可能是 26 个或 8 个。现在只调一处。
 */

import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../lib/store'
import { todayStr } from '../lib/storage'
import { bjDow } from '../lib/bj'
import { mustTotalOf, blocksOf, mergeCfg, gapDaysOf } from '../lib/plan'
import { queueHealth } from '../lib/memory'
import { composeToday, peekEnterOf } from '../lib/todayPlan'
import { loadSessDone } from '../lib/storage'
import { schoolUnitOf } from '../lib/school'
import { dayScopeOf } from '../lib/dayScope'
import { TEACH_UNITS } from '../lib/dayScope'

export default function TodayCard() {
  const nav = useNavigate()
  const { progress } = useStore()
  const day = todayStr()

  const info = useMemo(() => {
    const h = queueHealth(progress, day)
    const gap = gapDaysOf(progress, day)
    // 排课只走这一处：昨天那批必考、今天做过的扣减，全在 composeToday 里
    // 周末要带上「第几场」：不带的话首页永远显示第 1 场的量，点进去可能已经是第 2 场
    const c = composeToday(progress, day, {
      fm: new Map<string, string>(), profileId: 'card', enter: peekEnterOf(day),
      sess: loadSessDone(day),
    })
    const plan = c.plan
    const log = progress.dayLog?.[day]
    return {
      h, gap, plan, cfg: mergeCfg(progress.studyCfg), log, mustAll: mustTotalOf(plan),
      week: plan.rampWeek, sch: schoolUnitOf(progress), sc: dayScopeOf(day),
      poolTotal: c.dueTotal, baseN: c.baseNames.length, blocks: blocksOf(plan.segs),
    }
  }, [progress, day])

  const { h, gap, plan, log, mustAll, poolTotal, baseN, blocks, week } = info
  // 到期词一词一遍，plan.dueN 就是词数（以前按「一词两遍」折半，首页数字要对半看）
  const kvDueN = plan.dueN
  const done = !!log?.done
  /*
   * 「完成」在周末是**这一场**完成，不是今天完成。
   * 第 1 场做完首页就写「✓ 今天已完成」，等于告诉家长今天可以收工了——
   * 那正是 12-12 那场 8.8 分钟就停机的最好理由。
   */
  const sessN = plan.sessN || 1
  const curSess = plan.sess + 1
  const allDone = done && curSess >= sessN
  const started = !!log && (log.effSec > 0 || log.mustDone > 0)
  const usedMin = Math.round((log?.effSec || 0) / 60)
  // 记账口径变了以后会出现「71/60」这种数：当天分几场做，前一场的必做数是按
  // 旧计划记的（70），重排后必做只有 60。显示上夹到上限，别让家长看成超了。
  /*
   * 周末分场时，分母用「今天累计必做」而不是这一场的：
   * 第 2 场开始后这一场只有 19 道，写 19/19 会让人以为今天已经做完了。
   */
  const denom = sessN > 1 ? Math.max(mustAll, log?.mustTotal || 0) : mustAll
  const doneN = Math.min(log?.mustDone || 0, denom > 0 ? denom : Number.MAX_SAFE_INTEGER)
  const dow = bjDow(day)
  const wd = ['日', '一', '二', '三', '四', '五', '六'][dow]

  return (
    <div className={'card pad v4home' + (done ? ' ok' : '')}>
      <div className="between" style={{ marginBottom: 8 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 800 }}>
            {allDone
              ? '✓ 今天已完成'
              : sessN > 1
                ? `今天第 ${curSess} / ${sessN} 场`
                : (done ? '✓ 今天已完成' : started ? '继续今天这一场' : '今天这一场')}
          </div>
          <div className="sub small" style={{ marginTop: 2 }}>
            周{wd} · 只练第 1–{TEACH_UNITS.length} 单元（学校教过的）
          </div>
        </div>
        <div className="v4homeTag">{plan.weekend ? '周末' : '工作日'} · 约 {plan.estMin}′</div>
      </div>

      {/* 只留一条进度：必做。时间那条**故意删掉**——
          它的存在会让孩子以为「没坐满就是没做完」，正是之前死锁的观感来源。 */}
      <div className="v4homeBars">
        <div>
          <div className="v4hbTop">
            <span>必做</span>
            <b>{doneN}<i>/{denom}</i></b>
            <em>（今天用了 {usedMin} 分钟）</em>
          </div>
          <div className="v4bar">
            <i style={{ width: Math.min(100, Math.round((doneN / Math.max(1, denom)) * 100)) + '%', background: doneN >= denom ? 'var(--ok)' : 'var(--gold)' }} />
          </div>
        </div>
      </div>

      {/* 队列一句话：到期多少、还剩多少没掌握、钉子词多少 */}
      <div className="v4homeMeta">
        <span>到期 <b>{poolTotal}</b></span>
        <span>未掌握 <b>{h.weak}</b></span>
        <span>钉子 <b>{h.nails}</b></span>
        <span>毕业 <b>{h.master}</b></span>
      </div>

      {/* 只提示一条，别叠两张黄条。考前窗口优先——它解释了「为什么没有新词」 */}
      {plan.tier === 'settle' && !done ? (
        <div className="v4homeWarn">
          有 <b>{h.due}</b> 个词到期，正在清账期（新词暂停）。今天清 <b>{plan.dueN}</b> 个
          {plan.dueN >= h.due ? '，一次清完。' : `，剩下 ${h.due - plan.dueN} 个明天接着清。`}
        </div>
      ) : gap >= 2 && !done ? (
        <div className="v4homeWarn">
          停了 {gap} 天。到期词不会消失，今天从最该做的开始，不用补课。
        </div>
      ) : !done ? (
        <div className="v4homeWarn">
          只出学校教过的第 1–{TEACH_UNITS.length} 单元。今天 <b>{kvDueN}</b> 个到期词
          {baseN > 0 ? <> + <b>{baseN}</b> 个小学基础词</> : null}，做完这一场就是今天该做的。
        </div>
      ) : null}

      <button className="btn v4homeGo" onClick={() => nav('/today')}>
        {done ? '✓ 已完成 · 再练一组' : started ? `▶ 继续（还剩 ${Math.max(0, mustAll - (log?.mustDone || 0))} 题）` : `▶ 开始 · 分 ${blocks.length} 块 · 约 ${plan.estMin} 分钟`}
      </button>

      {!done && (
        <div className="v4homeFoot">
          把 {mustAll} 道必做题做完就算完成，不用凑时长；看答案的题不超过 40%。
          {plan.maxMin > plan.minMin ? ` 最多 ${plan.maxMin} 分钟封顶，慢慢做不会加量。` : ''}
        </div>
      )}

      {/* 爬坡提示：默认已关闭（cfg.rampOn=false），家长手动打开才出现 */}
      {week < 2 && !plan.weekend && !done && (
        <div className="v4homeRamp">
          第 {plan.rampWeek + 1} 周先 {plan.minMin} 分钟。
        </div>
      )}
    </div>
  )
}
