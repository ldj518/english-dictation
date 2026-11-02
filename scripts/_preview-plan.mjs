import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, '.tmp', 'plan-preview.mjs')
await build({ entryPoints: [path.join(ROOT, 'src', 'lib', 'plan.ts')], bundle: true, format: 'esm',
  platform: 'node', target: 'node18', outfile: OUT, logLevel: 'warning', loader: { '.json': 'json' } })
const { buildPlan, mustTotalOf, DEFAULT_CFG } = await import(pathToFileURL(OUT).href + '?t=' + Date.now())
const dow = (s) => new Date(s + 'T00:00:00Z').getUTCDay()
for (const rec of [['2026-11-02', 120, 0], ['2026-11-03', 120, 1], ['2026-11-08', 120, 1]]) {
  const [day, dueN, gapDays] = rec
  const p = buildPlan({ dayKey: day, dow: dow(day), gapDays, dueN, weakN: 10, nailN: 5, schoolN: 4, cfg: DEFAULT_CFG, schoolUnit: 'unit05' })
  console.log(`\n${day}  tier=${p.tier}  目标${p.targetQ}题  必做${mustTotalOf(p)}  时长${p.minMin}分钟`)
  let acc = 0
  for (const s of p.segs) { console.log('  ' + String(acc).padStart(3) + '题  ' + s.k.padEnd(7) + ' ' + s.label + '  q=' + s.q); acc += s.q }
}
