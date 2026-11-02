/**
 * 复现「最后一道题答对之后卡住」（2026-11-02 20:31 现场）。
 *
 * 现场：第 8 段「读懂两句」、47/47、选项已选绿、没有任何按钮。
 * 本地做法：用 p1 今晚的真实快照排一次课，然后把断点 qi 直接跳到
 * 「最后一道 mean 题」，答对它，看页面会不会进结算。
 *
 * 所有 /api 全拦截，零写入。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
  page.on('console', m => {
    if (m.type() === 'error') console.log('  [page error]', m.text().slice(0, 300))
  })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 300)))

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) { r.continue(); return }
    if (u.includes('/health')) {
      r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
      return
    }
    if (u.includes('/progress') && r.method() === 'GET') {
      r.respond({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-01',
          recentPace: { sec: 838, q: 30, days: 7 } }) })
      return
    }
    r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  await page.evaluateOnNewDocument(snapStr => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-v1:dev', snapStr)
    if (!sessionStorage.getItem('__keep')) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
      }
    }
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await new Promise(r => setTimeout(r, 3200))

  const clickedStart = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('开始'))
    if (!b) return false
    b.click(); return true
  })
  console.log('点开始:', clickedStart)
  await new Promise(r => setTimeout(r, 1800))

  const info = await page.evaluate(() => {
    const all = Object.keys(localStorage)
    const rk = all.find(k => k.startsWith('eng-dict-resume:')) || 'eng-dict-resume:dev'
    const raw = localStorage.getItem(rk) || ''
    if (!raw) return { none: true, keys: Object.keys(localStorage).filter(k => k.includes('resume')) }
    const r = JSON.parse(raw)
    const qs = r.bank?.qs || []
    return {
      qi: r.qi, n: qs.length,
      kinds: qs.map(q => q.kind),
      last: qs[qs.length - 1]?.kind,
      meanIdx: qs.map((q, i) => (q.kind === 'mean' ? i : -1)).filter(i => i >= 0),
    }
  })
  if (info.none) { console.log('没有断点存档:', info.keys, info.allKeys, '| 页面:', info.body) }
  console.log('bank 长度:', info.n, '| qi:', info.qi)
  console.log('题型序列:', (info.kinds || []).join(','))
  console.log('mean 题下标:', (info.meanIdx || []).join(','))

  // 跳到「最后一道 mean 题」，把它当成整卷最后一道
  await page.evaluate(() => {
    const k = 'eng-dict-resume:dev'
    const r = JSON.parse(localStorage.getItem(k))
    const qs = r.bank.qs
    let idx = -1
    for (let i = qs.length - 1; i >= 0; i--) if (qs[i].kind === 'mean') { idx = i; break }
    if (idx < 0) return
    // 只保留到这道题：它就是最后一道
    r.bank.qs = qs.slice(0, idx + 1)
    r.qi = idx
    r.recs = []
    localStorage.setItem(k, JSON.stringify(r))
    sessionStorage.setItem('__keep', '1')
  })

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  await new Promise(r => setTimeout(r, 2600))

  const home = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return { head: t.slice(0, 200).replace(/\n+/g, ' | '), hasResume: t.includes('接着做') || t.includes('继续') }
  })
  console.log('回到首页:', home.head)

  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('继续'))
    b?.click()
  })
  await new Promise(r => setTimeout(r, 1500))

  const before = await page.evaluate(() => ({
    card: (document.querySelector('.v4q')?.innerText || '').replace(/\n+/g, ' | ').slice(0, 160),
    prog: (document.body.innerText.match(/\d+\s*\/\s*\d+/) || [''])[0],
  }))
  console.log('当前题:', before.card, '| 进度:', before.prog)
  await page.screenshot({ path: OUT + '/shot-repro-before.png' })

  // 选正确项 + 确定（点完两个选项后再点确定，正确项是带 data 的那个）
  await page.evaluate(() => {
    const opts = [...document.querySelectorAll('.v4opt')]
    opts[0]?.click()
  })
  await new Promise(r => setTimeout(r, 300))
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.v4q .btn')].find(x => (x.textContent || '').includes('确定'))
    b?.click()
  })
  await new Promise(r => setTimeout(r, 3000))

  const after = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      hasWrap: !!document.querySelector('.v4wrap'),
      hasQ: !!document.querySelector('.v4q'),
      wrapText: (document.querySelector('.v4wrap')?.innerText || '').slice(0, 120).replace(/\n+/g, ' | '),
      head: t.slice(0, 140).replace(/\n+/g, ' | '),
      buttons: [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean).slice(0, 8),
      verdict: document.querySelector('.v4note')?.innerText || '',
    }
  })
  console.log('\n== 点完正确项之后 ==')
  console.log('进结算页:', after.hasWrap, '| 还停在题卡:', after.hasQ)
  console.log('页面首屏:', after.head)
  console.log('可见按钮:', after.buttons.join(' / '))
  if (after.wrapText) console.log('结算内容:', after.wrapText)
  await page.screenshot({ path: OUT + '/shot-repro-after.png' })
} finally {
  await browser.close()
}
