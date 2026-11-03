/**
 * 验收：家长端纸笔能不能「全部词逐个改判」。
 *
 * 用 11-03 的真实首尾：3 个词、孩子自评结论一条都没落库（ok 全是 null）。
 * 旧版这时候抽检区一个词都不显示，家长对着照片上的错字干瞪眼。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))

const SHOT = {
  ok: true,
  shots: [{
    id: 'ps_ftu8pvkklnci',
    photoKey: 'papers/p1/2026-11-03/p_ntw6vxq5lmqq.jpg',
    segIndex: 4,
    words: [
      { word: 'piece', cn: 'n.片；块', ok: null },
      { word: 'record', cn: 'v.记录 n.记录', ok: null },
      { word: 'run after', cn: '追逐', ok: null },
    ],
    audit: [],
    rightN: 0,
    totalN: 3,
    uploadedAt: 1793711645298,
    judgedAt: 0,
  }],
}

const posted = []
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1200, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 300)))
  page.on('console', m => { if (m.type() === 'error') console.log('  [console]', m.text().slice(0, 200)) })
  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) return r.continue()
    if (u.includes('/paper-shots')) {
      if (r.method() === 'POST') {
        posted.push(r.postData() || '')
        return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shotId: 'x', rightN: 1 }) })
      }
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(SHOT) })
    }
    if (u.includes('/health')) {
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
    }
    if (u.includes('/parent-pin')) {
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, exists: false }) })
    }
    if (u.includes('/progress') && r.method() === 'GET') {
      return r.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-03', recentPace: { sec: 344, q: 53, days: 7 } }),
      })
    }
    r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false }) })
  })

  await page.evaluateOnNewDocument(snapStr => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-v1:dev', snapStr)
  }, JSON.stringify(snap))

  await page.goto(BASE + '/parent', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(7000)

  const info = await page.evaluate(() => {
    const t = document.body.innerText || ''
    const btns = [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim())
    return {
      hasBlock: t.includes('对着照片逐个核'),
      hasOld: t.includes('抽检 2 个'),
      writeOk: btns.filter(x => x === '写对了').length,
      writeBad: btns.filter(x => x === '写错了').length,
      notJudged: t.includes('他没判'),
      txt: t.replace(/\n+/g, ' | ').slice(0, 400),
    }
  })
  console.log('有「对着照片逐个核」:', info.hasBlock)
  console.log('旧文案「抽检 2 个」还在:', info.hasOld, '（必须 false）')
  console.log('「写对了」按钮:', info.writeOk, '个 |「写错了」按钮:', info.writeBad, '个')
  console.log('显示「他没判」:', info.notJudged)
  console.log('页面片段:', info.txt)

  // 点第一个「写错了」，看发给服务端的是什么
  const clicked = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].filter(x => (x.textContent || '').trim() === '写错了')
    if (!b.length) return false
    b[0].click(); return true
  })
  await wait(1200)
  console.log('\n点「写错了」:', clicked)
  posted.forEach(p => console.log('  POST →', p))
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('div')].find(d => (d.textContent || '').includes('对着照片逐个核'))
    el?.scrollIntoView({ block: 'center' })
  })
  await wait(500)
  await page.screenshot({ path: OUT + '/shot-parent-audit.png', fullPage: false })
} finally {
  await browser.close()
}
