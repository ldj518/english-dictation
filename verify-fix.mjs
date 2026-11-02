/**
 * 验证两个修复（2026-11-02 现场）：
 *  1) 答对之后一定有一个「下一个 →」按钮（不再只靠 setTimeout）
 *  2) 结算页在「题做完了但必做还差」时不再给会原地打转的「继续」，
 *     而是说明原因 + 给「补拍纸笔」入口
 *
 * 做法：把断点改成「最后一道是 pick 题」，并在 recs 里塞两条
 * 「纸笔没拍照」的记录（must=false），复刻今晚 24/27 的账。
 * 全拦截 /api，零写入。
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

  // 走掉预习卡，让断点落盘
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
    const qs = r.bank.qs
    let idx = -1
    for (let i = 0; i < qs.length; i++) if (qs[i].kind === 'pick') { idx = i; break }
    r.bank.qs = qs.slice(0, idx + 1)
    r.qi = idx
    // 复刻今晚：纸笔 2 个词没拍照 → must=false，必做永远差 2
    r.recs = [
      { word: 'drive', qid: 'fake-paper-1', kind: 'paper', correct: true, peek: false, fast: false, hinted: false, ms: 16000, input: '', seg: 5, must: false },
      { word: 'skill', qid: 'fake-paper-2', kind: 'paper', correct: true, peek: false, fast: false, hinted: false, ms: 16000, input: '', seg: 5, must: false },
    ]
    localStorage.setItem(k, JSON.stringify(r))
    return { ok: true, idx, n: r.bank.qs.length }
  })
  console.log('断点改成最后一道 pick:', JSON.stringify(patched))

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(2800)
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('继续'))?.click())
  await wait(1500)

  console.log('当前题:', (await page.evaluate(() => document.querySelector('.v4q')?.innerText || '')).replace(/\n+/g, ' | ').slice(0, 90))

  // 选一个再点确定（点错就重新选，直到 ok）
  // 正确选项的文字从断点里的题库直接读——比瞎点四次要可靠
  const ansText = await page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('eng-dict-resume:'))
    if (!k) return ''
    const r = JSON.parse(localStorage.getItem(k))
    const q = r.bank.qs[r.qi]
    const hit = (q.options || []).find(o => o.key === q.answerKey)
    return hit ? hit.text : ''
  })
  console.log('正确选项:', ansText)

  const okHit = await page.evaluate(t => {
    const o = [...document.querySelectorAll('.v4opt')].find(b => (b.textContent || '').trim() === t)
    if (!o) return false
    o.click()
    return true
  }, ansText)
  await wait(200)
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.v4q .btn')].find(x => (x.textContent || '').includes('确定'))
    b?.click()
  })
  await wait(230)
  const mid = await page.evaluate(() => ({
    ok: !!document.querySelector('.v4opt.ok'),
    btns: [...document.querySelectorAll('.v4q button, .v4note button')].map(b => (b.textContent || '').trim()).filter(Boolean),
  }))
  console.log('答对了:', mid.ok, '| 此刻能按的按钮:', mid.btns.join(' / ') || '（一个都没有）')
  await page.screenshot({ path: OUT + '/shot-ok-button.png' })
  console.log('==========='); console.log('okHit:', okHit)

  await wait(2200)
  const wrap = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      hasWrap: !!document.querySelector('.v4wrap'),
      text: (document.querySelector('.v4wrap')?.innerText || '').replace(/\n+/g, ' | ').slice(0, 260),
      btns: [...document.querySelectorAll('.v4wrap button')].map(b => (b.textContent || '').trim()).filter(Boolean),
    }
  })
  console.log('\n进结算:', wrap.hasWrap)
  console.log('结算文案:', wrap.text)
  console.log('按钮:', wrap.btns.join(' / '))
  await page.screenshot({ path: OUT + '/shot-wrap-fixed.png' })

  const hasResume = wrap.btns.some(b => b.includes('继续做完'))
  const hasRedo = wrap.btns.some(b => b.includes('补拍'))
  console.log('\n还在给会打转的「继续」:', hasResume, '（应为 false）')
  console.log('给了「补拍纸笔」入口:', hasRedo, '（应为 true）')
} finally {
  await browser.close()
}
