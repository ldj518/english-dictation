/**
 * 本地验收：纸笔段优先练「拼写没过」的词（v11）。
 *
 * 要验的三件事：
 *  1. 服务端报了拼写错词时，纸笔段的题就是这几个人（不是到期池顺序抓的）
 *  2. 词池不够 3 个时，用到期池补齐，不能少题
 *  3. spell-miss 接口挂了/超时 → 纸笔段照样有词（退回到期池，不能变空壳）
 *
 * 全程只连本地 vite preview，所有 /api 请求全拦截，不碰线上。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))

/**
 * 造一份「拼写没过」的假账。
 * 词必须来自快照的 wordState（没学过的词不该进纸笔，代码里也挡了）。
 * 挑 lapses 高的：真实场景里拼错的词就是这张脸。
 */
const ws = snap.wordState || {}
const pool = Object.keys(ws)
  .filter(w => (ws[w].lapses || 0) >= 1)
  .sort((a, b) => (ws[b].lapses || 0) - (ws[a].lapses || 0))
const MISS8 = pool.slice(0, 8)
const MISS2 = pool.slice(0, 2)

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})

/** miss = null 表示接口故障 */
async function run(label, miss, expect) {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) { r.continue(); return }
    if (u.includes('/spell-miss')) {
      if (miss === null) { r.abort(); return }
      const body = { ok: true, miss: miss.map(w => ({ word: w, day: '2026-11-03' })), days: 14 }
      r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      return
    }
    if (u.includes('/health')) {
      r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
      return
    }
    if (u.includes('/progress') && r.method() === 'GET') {
      r.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-02', recentPace: { sec: 800, q: 40, days: 7 } }),
      })
      return
    }
    r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  await page.evaluateOnNewDocument(snapStr => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-v1:dev', snapStr)
    if (!sessionStorage.getItem('vp-init')) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
      }
      sessionStorage.setItem('vp-init', '1')
    }
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3200)

  const started = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('开始'))
    if (!b) return false
    b.click(); return true
  })
  await wait(1600)

  // 走几张卡，把断点存档写出来（qi>0 才存）
  for (let i = 0; i < 12; i++) {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.v4q .btn, .v4q button')].find(x => /记住了|开始/.test(x.textContent || ''))
      if (!b) return false
      b.click(); return true
    })
    if (!ok) break
    await wait(260)
  }
  await wait(700)

  const info = await page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('eng-dict-resume:'))
    if (!k) return { err: '没有断点存档' }
    const r = JSON.parse(localStorage.getItem(k))
    const papers = r.bank.qs.filter(q => q.kind === 'paper')
    const seg = papers[0]?.seg
    return {
      started: true,
      paperWords: papers.map(q => q.word),
      segTitle: r.plan?.segs?.[seg]?.t || '',
      // 顺便看看段序，确认纸笔还在第 2 位
      segOrder: (r.plan?.segs || []).map(s => s.k).join(','),
    }
  })

  console.log(`\n[${label}] 开始=${started}`)
  console.log('  纸笔段词:', JSON.stringify(info.paperWords))
  console.log('  段序:', info.segOrder)

  let pass = false
  if (expect === 'all-miss') {
    pass = info.paperWords?.length === 3 && info.paperWords.every(w => MISS8.includes(w))
    console.log('  期望: 3 个词全部来自拼写错词池')
  } else if (expect === 'two-miss') {
    const hit = (info.paperWords || []).filter(w => MISS2.includes(w)).length
    pass = info.paperWords?.length === 3 && hit === 2
    console.log(`  期望: 3 个词，其中 2 个是错词（实际命中 ${hit}）`)
  } else if (expect === 'nonempty') {
    pass = info.paperWords?.length === 3
    console.log('  期望: 接口挂了也要有 3 个词（退回到期池）')
  }
  console.log(pass ? '  ✅ 通过' : '  ❌ 不通过')

  if (label.includes('全部命中')) {
    await page.screenshot({ path: OUT + '/shot-paperpick.png', fullPage: false })
  }
  await page.close()
  return pass
}

const r1 = await run('全部命中', MISS8, 'all-miss')
const r2 = await run('只有 2 个错词', MISS2, 'two-miss')
const r3 = await run('接口故障', null, 'nonempty')

await browser.close()
console.log(`\n结果: ${[r1, r2, r3].filter(Boolean).length}/3 通过`)
