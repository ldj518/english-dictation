/**
 * 验收：昨天的错词，今天真的会重考。
 *
 * 结算页一直写着「这 N 个还没拿下，明天会再考一遍」。
 * 可五天的词表是写死的切片，第 2 天只排 [12,36) 那 24 个新词——
 * 昨天错的一个都不会出现，那句话是空头承诺。
 *
 * 这个脚本模拟「第 1 天做完、留了 3 个错词，第二天打开」：
 * 第 2 天的第一题应该是「昨天错的 · 回炉 1/3」，而不是新词。
 */
import puppeteer from 'puppeteer-core'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

const fails = []
const ok = (c, m) => { if (!c) { fails.push(m); console.log('  FAIL ' + m) } else console.log('  ok   ' + m) }

/* 第 1 天真实错过的三个词，连中文一起给（页面只用 ans 反查词表） */
const LEFT = [
  { cn: '枪', ans: 'gun' },
  { cn: '谷物；谷粒', ans: 'grain' },
  { cn: '帐篷', ans: 'tent' },
]

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 950, deviceScaleFactor: 2 })
page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 180)))

await page.evaluateOnNewDocument((left) => {
  if (sessionStorage.getItem('rt-init')) return
  sessionStorage.setItem('rt-init', '1')
  localStorage.setItem('eng-dict-profiles', JSON.stringify([
    { id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' },
  ]))
  localStorage.setItem('eng-dict-active-profile', 'dev')
  localStorage.setItem('eng-dict-device-owner', 'dev')
  localStorage.removeItem('eng-dict-revert-owner')
  // 模拟：第 1 天已经收工，留了这三个没写出来
  localStorage.setItem('eng-dict-exam-v1', JSON.stringify({
    done: ['2026-11-05'],
    wrongByDay: { '2026-11-05': left },
  }))
}, LEFT)

await page.setRequestInterception(true)
page.on('request', r => {
  const u = r.url()
  if (u.includes('/api/')) {
    // exam-miss 故意返回空：这条要验的是「读了本地那份账」，
    // 本地有账就不该再去问服务端
    if (u.includes('/api/exam-miss')) {
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, words: [] }) })
    }
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  }
  r.continue()
})

const body = () => page.evaluate(() => document.body.innerText)
const clickText = (t) => page.evaluate((t) => {
  const el = [...document.querySelectorAll('button')].find(e => (e.innerText || '').includes(t) && !e.disabled)
  if (!el) return false
  el.click(); return true
}, t)

console.log('\n=== 1. 打开，先退出今天这一档 ===')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2', timeout: 40000 })
await wait(1400)
await page.evaluate(() => { window.confirm = () => true })
const quit = await clickText('今天先不做了')
ok(quit, '能回到五天的总览')

console.log('\n=== 2. 进第 2 天 ===')
await wait(700)
const into = await clickText('提前看')
ok(into, '进了第 2 天（本地测试身份可以提前打开）')
await wait(1200)
let t = await body()
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 8).join(' / '))
await page.screenshot({ path: OUT + '/shot-retry-first.png' })

ok(/回炉/.test(t), '标题写着「回炉」，孩子知道这一段是昨天的')
ok(/1\/3/.test(t), '回炉段自己计数 1/3')
ok(/枪/.test(t), '第一题就是昨天错的那个词（枪 / gun）')
ok(!/1\/24/.test(t), '不是直接跳到第 2 天的 24 个新词')

console.log('\n=== 3. 回炉做完才进新词 ===')
/* 回炉段的标题在，说明顺序对；再退出看一下当天新词的第一题 */
await page.evaluate(() => { window.confirm = () => true })
await clickText('今天先不做了')
await wait(600)

/* 换个玩法：把本地那份账清掉，第 2 天应该回到 24 个新词 */
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('eng-dict-exam-v1') || '{}')
  s.wrongByDay = {}
  localStorage.setItem('eng-dict-exam-v1', JSON.stringify(s))
})
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1400)
await page.evaluate(() => { window.confirm = () => true })
await clickText('今天先不做了')
await wait(700)
await clickText('提前看')
await wait(1200)
t = await body()
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 6).join(' / '))
ok(!/回炉/.test(t), '没有昨天的账就不硬塞回炉段')
ok(/1\/24/.test(t), '第 2 天照旧是 24 个新词')

await browser.close()
console.log('\n' + (fails.length ? `❌ ${fails.length} 项没过:\n - ` + fails.join('\n - ') : '✅ 昨天的错词，今天开头顶上来了'))
process.exit(fails.length ? 1 : 0)
