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
const wait = ms => new Promise(r => setTimeout(r, ms))

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)))
  page.on('console', m => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 200)) })

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) return r.continue()
    if (u.includes('/health')) {
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
    }
    if (u.includes('/progress') && r.method() === 'GET') {
      return r.respond({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-01', recentPace: { sec: 838, q: 30, days: 7 } }) })
    }
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  await page.evaluateOnNewDocument(snapStr => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-v1:dev', snapStr)
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3500)
  console.log('页面:', (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 160))

  const started = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('开始'))
    if (!b) return false
    b.click(); return true
  })
  console.log('点开始:', started)
  await wait(2000)

  // 走掉 8 张预习卡：qi>0 才会写断点存档
  for (let i = 0; i < 10; i++) {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.v4q .btn')].find(x => (x.textContent || '').includes('记住了'))
      if (!b) return false
      b.click(); return true
    })
    if (!ok) break
    await wait(350)
  }
  await wait(800)

  const keys = await page.evaluate(() => Object.keys(localStorage))
  console.log('keys:', keys.join(' , '))

  const info = await page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('eng-dict-resume:'))
    if (!k) return { none: true }
    const r = JSON.parse(localStorage.getItem(k))
    const qs = r.bank?.qs || []
    return { key: k, qi: r.qi, n: qs.length, kinds: qs.map(q => q.kind), meanIdx: qs.map((q, i) => (q.kind === 'mean' ? i : -1)).filter(i => i >= 0) }
  })
  if (info.none) { await page.screenshot({ path: OUT + '/shot-repro-debug.png' }); throw new Error('没有断点存档') }
  console.log('断点 qi:', info.qi, '| bank:', info.n)
  console.log('题型序列:', info.kinds.join(','))
  console.log('mean 下标:', info.meanIdx.join(','))

  await page.evaluate(k => {
    const r = JSON.parse(localStorage.getItem(k))
    const qs = r.bank.qs
    let idx = -1
    for (let i = qs.length - 1; i >= 0; i--) if (qs[i].kind === 'mean') { idx = i; break }
    r.bank.qs = qs.slice(0, idx + 1)
    r.qi = idx
    r.recs = []
    localStorage.setItem(k, JSON.stringify(r))
  }, info.key)

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3000)
  console.log('刷新后:', (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 200))

  const resumed = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('继续'))
    if (!b) return false
    b.click(); return true
  })
  console.log('点继续:', resumed)
  await wait(1800)

  const before = await page.evaluate(() => ({
    card: (document.querySelector('.v4q')?.innerText || '').replace(/\n+/g, ' | ').slice(0, 200),
    prog: (document.body.innerText.match(/\d+\s*\/\s*\d+/) || [''])[0],
    opts: [...document.querySelectorAll('.v4opt')].map(b => b.textContent),
  }))
  console.log('当前题:', before.card)
  console.log('进度:', before.prog, '| 选项数:', before.opts.length)
  await page.screenshot({ path: OUT + '/shot-repro-before.png' })

  for (let i = 0; i < before.opts.length; i++) {
    await page.evaluate(i => {
      const o = [...document.querySelectorAll('.v4opt')][i]
      if (o && !o.disabled) o.click()
    }, i)
    await wait(250)
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.v4q .btn')].find(x => (x.textContent || '').includes('确定'))
      b?.click()
    })
    await wait(400)
    const v = await page.evaluate(() => document.querySelector('.v4opt.ok') ? 'ok' : (document.querySelector('.v4opt.bad') ? 'bad' : '?'))
    console.log(`  试选项 ${i}: ${v}`)
    if (v === 'ok') break
    const re = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('重新选'))
      if (!b) return false
      b.click(); return true
    })
    if (!re) {
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('下一个'))
        b?.click()
      })
      break
    }
    await wait(700)
  }

  await wait(2500)
  const after = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      hasWrap: !!document.querySelector('.v4wrap'),
      hasQ: !!document.querySelector('.v4q'),
      head: t.slice(0, 160).replace(/\n+/g, ' | '),
      buttons: [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean).slice(0, 10),
      note: (document.querySelector('.v4note')?.innerText || '').slice(0, 80),
    }
  })
  console.log('\n== 答对之后 ==')
  console.log('进结算:', after.hasWrap, '| 还停在题卡:', after.hasQ)
  console.log('页面:', after.head)
  console.log('按钮:', after.buttons.join(' / '))
  await page.screenshot({ path: OUT + '/shot-repro-after.png' })
} finally {
  await browser.close()
}
