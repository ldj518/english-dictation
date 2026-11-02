/**
 * 验证「补拍纸笔」入口：点完能回到纸笔写词那一步，而不是停在判分页。
 */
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
  page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)))

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) return r.continue()
    if (u.includes('/health')) return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
    if (u.includes('/progress') && r.method() === 'GET') return r.respond({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-02', recentPace: { sec: 838, q: 30, days: 7 } }) })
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
  for (let i = 0; i < 10; i++) {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.v4q .btn')].find(x => (x.textContent || '').includes('记住了'))
      if (!b) return false
      b.click(); return true
    })
    if (!ok) break
    await wait(300)
  }
  await wait(600)

  const patched = await page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('eng-dict-resume:'))
    if (!k) return { ok: false }
    const r = JSON.parse(localStorage.getItem(k))
    const papers = r.bank.qs.filter(q => q.kind === 'paper')
    if (!papers.length) return { ok: false, why: '题库里没有纸笔题' }
    r.bank.qs = papers
    r.qi = 1
    // 复刻今晚：两个纸笔词判了但没拍照 → must=false
    r.recs = papers.map(q => ({
      word: q.word, qid: q.id, kind: 'paper', correct: true, peek: false, fast: false,
      hinted: false, ms: 16000, input: '', seg: q.seg, must: false,
    }))
    localStorage.setItem(k, JSON.stringify(r))
    return { ok: true, words: papers.map(q => q.word) }
  })
  console.log('纸笔题:', JSON.stringify(patched))

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(2800)
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('继续'))?.click())
  await wait(1600)
  console.log('续做后这一屏:', (await page.evaluate(() => document.querySelector('.v4q')?.innerText || '')).replace(/\n+/g, ' | ').slice(0, 120))

  // 直接结算
  await page.evaluate(() => document.querySelector('.iconbtn')?.click())
  await wait(2200)
  const wrapBtns = await page.evaluate(() => [...document.querySelectorAll('.v4wrap button')].map(b => (b.textContent || '').trim()).filter(Boolean))
  console.log('结算页按钮:', wrapBtns.join(' / '))

  const clicked = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.v4wrap button')].find(x => (x.textContent || '').includes('补拍'))
    if (!b) return false
    b.click(); return true
  })
  console.log('点了补拍:', clicked)
  await wait(1800)
  const screen = await page.evaluate(() => {
    const t = document.querySelector('.v4q')?.innerText || ''
    return {
      text: t.replace(/\n+/g, ' | ').slice(0, 200),
      isWrite: t.includes('在听写本上按题号写') || t.includes('写完了'),
      rows: document.querySelectorAll('.v4paperrow').length,
    }
  })
  console.log('补拍后这一屏:', screen.text)
  console.log('回到「写」这一步:', screen.isWrite, '| 词条行数:', screen.rows)
  await page.screenshot({ path: OUT + '/shot-redo-paper.png' })
} finally { await browser.close() }
