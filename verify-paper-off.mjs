/**
 * 验证 2026-11-26 的 A 档改动：纸笔段已经关掉。
 *
 * 判据不是「paperOff 是 true」这么一句——那个字段还可能被别处覆盖。
 * 直接跑 buildPlan，看产出的 segs 里有没有 'paper'，以及必做题数对不对。
 */
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname)
const OUT = path.join(ROOT, '.tmp', 'check-paper.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'lib', 'dayScope.ts')],
  bundle: true, format: 'esm', platform: 'node', target: 'node18',
  outfile: OUT, logLevel: 'warning', loader: { '.json': 'json' },
})
const OUT2 = path.join(ROOT, '.tmp', 'check-plan.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'lib', 'plan.ts')],
  bundle: true, format: 'esm', platform: 'node', target: 'node18',
  outfile: OUT2, logLevel: 'warning', loader: { '.json': 'json' },
})

const scope = await import(pathToFileURL(OUT).href + '?t=' + Date.now())
const plan = await import(pathToFileURL(OUT2).href + '?t=' + Date.now())

let pass = 0, fail = 0
const ck = (ok, msg, extra = '') => {
  if (ok) { pass++; console.log('  ok  ' + msg) }
  else { fail++; console.log('  NG  ' + msg + (extra ? ' → ' + extra : '')) }
}

for (const day of ['2026-11-26', '2026-11-27', '2026-11-28']) {
  const sc = scope.dayScopeOf(day)
  ck(sc.paperOff === true, `${day} 纸笔段关闭`)
}

const dow = (s) => new Date(s + 'T00:00:00Z').getUTCDay()
const cases = [
  ['2026-11-26', 160, 4],
  ['2026-11-28', 160, 4],
  ['2026-11-27', 3, 0],
]
for (const [day, dueN, gap] of cases) {
  const p = plan.buildPlan({
    dayKey: day, dow: dow(day), gapDays: gap, dueN, weakN: 10, nailN: 20,
    schoolN: 4, cfg: plan.DEFAULT_CFG, schoolUnit: 'unit04',
    paperOff: scope.dayScopeOf(day).paperOff,
  })
  const paperSegs = p.segs.filter(s => s.k === 'paper')
  ck(paperSegs.length === 0, `${day} 计划里没有纸笔段（tier=${p.tier}）`, JSON.stringify(paperSegs))
  const must = plan.mustTotalOf(p)
  const total = p.segs.reduce((n, s) => n + s.q, 0)
  ck(must > 0, `${day} 必做 ${must} 题（总 ${total} 题）`)
}

console.log(`\n${pass}/${pass + fail} 通过`)
process.exit(fail ? 1 : 0)
