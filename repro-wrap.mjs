import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const wait = ms => new Promise(r => setTimeout(r, ms))
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 400)))
  page.on('console', m => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)) })

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) return r.continue()
    if (u.includes('/health')) return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
    if (u.includes('/progress') && r.method() === 'GET') return r.respond({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-01', recentPace: { sec: 838, q: 30, days: 7 } }) })
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.evaluateOnNewDocument(s => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-v1:dev', s)
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3200)
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('开始'))?.click())
  await wait(1500)
  console.log('答题页:', (await page.evaluate(() => document.querySelector('.v4q')?.innerText || '')).replace(/\n+/g, ' | ').slice(0, 80))

  // 点右上角「结束」→ 直接进结算
  const ended = await page.evaluate(() => {
    const b = document.querySelector('.iconbtn')
    if (!b) return false
    b.click(); return true
  })
  console.log('点结束:', ended)
  await wait(2500)
  const res = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      hasWrap: !!document.querySelector('.v4wrap'),
      head: t.slice(0, 200).replace(/\n+/g, ' | '),
      btns: [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean).slice(0, 8),
    }
  })
  console.log('进结算:', res.hasWrap)
  console.log('页面:', res.head)
  console.log('按钮:', res.btns.join(' / '))
  await page.screenshot({ path: OUT + '/shot-wrap.png' })
} finally { await browser.close() }
