/**
 * 验收：昨天的错词，今天真的会重考。
 *
 * 结算页一直写着「这 N 个还没拿下，明天会再考一遍」。
 * 可五天的词表是写死的切片，第 2 天只排 [12,36) 那 24 个新词——
 * 昨天错的一个都不会出现，那句话是空头承诺。
 *
 * 这个脚本模拟「前一天做完、留了 3 个错词，打开今天这一档」：
 * 第一题应该是「昨天错的 · 回炉 1/3」，而不是当天的新词。
 *
 * 不写死「第 2 天」——11-08 跑的时候打开是第 5 天，原版断言全歪。
 * 现在从页面读「第 N 天」，从源码读前一天的日期。
 *
 * 另外回炉段 11-08 加了上限 4 个：12 个词连着罚抄，他每次做到第 7 个就走。
 * 这里用 5 个词去验，确认只取前 4 个、分母也跟着变。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

/* 五天各自的日期与新词数 */
const src = fs.readFileSync(OUT + '/english-dictation/src/data/midterm.ts', 'utf8')
const DAYS = [...src.matchAll(/\{ d: (\d+), date: "(\d{4}-\d{2}-\d{2})", name: "[^"]*", words: \[(\d+), (\d+)\]/g)]
  .map(m => ({ d: +m[1], date: m[2], wn: +m[4] - +m[3] }))
console.log('五天：' + DAYS.map(x => `第${x.d}天 ${x.date} ${x.wn}词`).join(' · '))

const fails = []
const ok = (c, m) => { if (!c) { fails.push(m); console.log('  FAIL ' + m) } else console.log('  ok   ' + m) }

/* 5 个词：比回炉上限多一个，顺便验「只取前 4 个」 */
const LEFT = [
  { cn: '枪', ans: 'gun' },
  { cn: '谷物；谷粒', ans: 'grain' },
  { cn: '帐篷', ans: 'tent' },
  { cn: '可怕的', ans: 'terrible' },
  { cn: '教；讲授', ans: 'teach' },
]

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 950, deviceScaleFactor: 2 })
page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 180)))

await page.evaluateOnNewDocument(() => {
  if (sessionStorage.getItem('rt-init')) return
  sessionStorage.setItem('rt-init', '1')
  localStorage.setItem('eng-dict-profiles', JSON.stringify([
    { id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' },
  ]))
  localStorage.setItem('eng-dict-active-profile', 'dev')
  localStorage.setItem('eng-dict-device-owner', 'dev')
  localStorage.removeItem('eng-dict-revert-owner')
  localStorage.removeItem('eng-dict-exam-v1')
})

await page.setRequestInterception(true)
page.on('request', r => {
  const u = r.url()
  if (u.includes('/api/')) {
    // exam-miss 故意返回空：这条要验的是「读了本地那份账」，
    // 本地有账就不该再去问服务端
    if (u.includes('/api/exam-miss')) {
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, words: [] }) })
    }
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shotId: 'x' }) })
  }
  r.continue()
})

const body = () => page.evaluate(() => document.body.innerText)

console.log('\n=== 1. 打开，看今天是第几天 ===')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2', timeout: 40000 })
await wait(1400)
let t = await body()
const m = t.match(/第 (\d+) 天/)
ok(!!m, `今天落在第 ${m?.[1] || '?'} 天`)
const n = m ? +m[1] : 0
const today = DAYS.find(x => x.d === n)
const prev = DAYS.find(x => x.d === n - 1)
ok(!!prev, `前一天是 ${prev?.date || '（没有，今天是第一天）'}`)

if (!prev) {
  console.log('\n今天是第一天，没有「昨天的账」可验，跳过。')
  await browser.close()
  process.exit(0)
}

console.log('\n=== 2. 塞一份「前一天留下 5 个错词」的账，刷新 ===')
await page.evaluate((date, left) => {
  localStorage.setItem('eng-dict-exam-v1', JSON.stringify({
    done: [date],
    wrongByDay: { [date]: left },
  }))
}, prev.date, LEFT)
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1600)
t = await body()
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 8).join(' / '))
await page.screenshot({ path: OUT + '/shot-retry-first.png' })

ok(/回炉/.test(t), '标题写着「回炉」，孩子知道这一段是昨天的')
ok(/1\/4/.test(t), '回炉段只取前 4 个（给了 5 个），计数 1/4')
ok(/枪/.test(t), '第一题就是昨天错的那个词（枪 / gun）')
ok(!new RegExp(`1/${today.wn}`).test(t), `没有直接跳到当天的 ${today.wn} 个新词`)

console.log('\n=== 3. 把账清掉，刷新——不该硬塞回炉段 ===')
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('eng-dict-exam-v1') || '{}')
  s.wrongByDay = {}
  localStorage.setItem('eng-dict-exam-v1', JSON.stringify(s))
})
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1600)
t = await body()
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 6).join(' / '))
ok(!/回炉/.test(t), '没有昨天的账就不硬塞回炉段')
ok(new RegExp(`1/${today.wn}`).test(t), `当天照旧是 ${today.wn} 个词`)

await browser.close()
console.log('\n' + (fails.length
  ? `❌ ${fails.length} 项没过:\n - ` + fails.join('\n - ')
  : '✅ 昨天的错词顶在最前面，且最多 4 个'))
process.exit(fails.length ? 1 : 0)
