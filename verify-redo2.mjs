/**
 * 本地验收：错词补写页（v12）。
 *
 * 要验的：
 *  1. 页面能开、能拿到词、屏幕上不出现英文答案（防泄题）
 *  2. 写错 → 给正确拼写 + 抄写出口（不能是死界面）
 *  3. 写对 → 给「写对了」+ 下一个
 *  4. 全程只连本地，不碰线上
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))

const MISS = [
  { word: 'breath', day: '2026-11-05' },
  { word: 'lightning', day: '2026-11-05' },
  { word: "to one's surprise", day: '2026-11-04' },
]

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
const writes = []

await page.setRequestInterception(true)
page.on('request', r => {
  const u = r.url()
  if (!u.includes('/api/')) { r.continue(); return }
  if (r.method() !== 'GET') writes.push(r.method() + ' ' + u.replace(BASE, ''))
  if (u.includes('/spell-miss')) {
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, miss: MISS, days: 3 }) })
  }
  if (u.includes('/health')) return r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true,"db":"ok"}' })
  if (u.includes('/progress') && r.method() === 'GET') {
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-05', recentPace: { sec: 890, q: 33, days: 7 } }) })
  }
  r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
})

await page.evaluateOnNewDocument(s => {
  localStorage.setItem('eng-dict-device-owner', 'dev')
  localStorage.setItem('eng-dict-active-profile', 'dev')
  localStorage.setItem('eng-dict-v1:dev', s)
}, JSON.stringify(snap))

await page.goto(BASE + '/redo', { waitUntil: 'domcontentloaded', timeout: 60000 })
await wait(3000)

const first = await page.evaluate(() => ({
  body: (document.body.innerText || '').replace(/\n+/g, ' | ').slice(0, 200),
  hasInput: !!document.querySelector('.v4input'),
}))
console.log('首屏:', JSON.stringify(first))

const leak = await page.evaluate(() => {
  const t = document.body.innerText || ''
  return { prompt: document.querySelector('.v4prompt')?.textContent || '', hasAnswer: /breath|lightning|surprise/i.test(t) }
})
console.log('防泄题:', JSON.stringify(leak))

/** 点字母键拼一个词，然后提交 */
async function typeWord(w) {
  for (const ch of w.toUpperCase()) {
    const hit = await page.evaluate(c => {
      const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim().toUpperCase() === c)
      if (!b) return false
      b.click(); return true
    }, ch)
    if (!hit) return false
    await wait(70)
  }
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => /^[✓✔]$/.test((x.textContent || '').trim()))
      || [...document.querySelectorAll('button')].find(x => /^(确定|提交|完成)$/.test((x.textContent || '').trim()))
    b?.click()
  })
  await wait(700)
  return true
}

// 第一题故意写错
await typeWord('xxxx')
const wrong = await page.evaluate(() => (document.body.innerText || '').replace(/\n+/g, ' | ').slice(0, 240))
const hasCopy = await page.evaluate(() => (document.body.innerText || '').includes('抄一遍'))
console.log('写错后:', JSON.stringify(wrong))
console.log(hasCopy ? '✅ 有抄写出口' : '❌ 写错没有出口（死界面）')
await page.screenshot({ path: OUT + '/shot-redo.png', fullPage: false })

// 跳过 → 第二题写对
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => /跳过/.test(x.textContent || ''))
  b?.click()
})
await wait(600)
await typeWord('lightning')
const right = await page.evaluate(() => (document.body.innerText || '').replace(/\n+/g, ' | ').slice(0, 240))
console.log('写对后:', JSON.stringify(right))
await page.screenshot({ path: OUT + '/shot-redo-ok.png', fullPage: false })

console.log('\n非 GET 的 /api 请求:', writes.length ? writes.join(', ') : '无')
await browser.close()
