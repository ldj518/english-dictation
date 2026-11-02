/**
 * 本地验收：预习段（2026-11-02）。
 *
 * 只连本地 vite preview，**所有 /api 请求全拦截**——一个字节都不写线上 D1。
 * 进度用 p1 今天下午 17:00 的真实云端快照喂进去，所以看到的排课
 * 就是孩子今晚打开时看到的那一份（到期 118、tier=settle 39 题）。
 *
 * 身份设成 dev（本机测试），不碰 p1 的 localStorage。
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

const writes = []
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
  page.on('console', m => {
    if (m.type() === 'error') console.log('  [page error]', m.text().slice(0, 160))
  })

  // 全拦截：读返回 mock，写只记账
  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) { r.continue(); return }
    const isGet = r.method() === 'GET'
    console.log('  [api]', r.method(), u.replace(BASE, '').slice(0, 60))
    if (!isGet) writes.push(r.method() + ' ' + u.replace(BASE, ''))
    if (u.includes('/health')) {
      // checkBackend 认的是 db === 'ok'，少了这个字段整条同步链都不启动
      r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
      return
    }
    if (u.includes('/progress') && isGet) {
      r.respond({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true, data: snap,
          lastActiveDay: '2026-11-01',
          recentPace: { sec: 838, q: 30, days: 7 },
        }),
      })
      return
    }
    r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  // 直接把 p1 的快照写进 dev 身份（progressKey = eng-dict-v1:<id>），
  // 绕过同步链——sync 会按 studentId 拉 dev 的快照，和这里要验的东西无关
  await page.evaluateOnNewDocument(snapStr => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-v1:dev', snapStr)
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
    }
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await new Promise(r => setTimeout(r, 3500))

  await page.screenshot({ path: OUT + '/shot-preview-plan.png' })
  console.log('截图: shot-preview-plan.png（计划预览）')

  // 点「开始」进答题页
  const started = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('开始'))
    if (!b) return false
    b.click(); return true
  })
  console.log('点了开始:', started)
  await new Promise(r => setTimeout(r, 2200))

  const card = await page.evaluate(() => {
    const q = document.querySelector('.v4q')
    return {
      txt: (q?.innerText || '').replace(/\n+/g, ' | ').slice(0, 160),
      word: (document.querySelector('.v4word')?.textContent || ''),
      syl: (document.querySelector('.v4syl')?.textContent || ''),
      cn: (document.querySelector('.v4cnMini')?.textContent || ''),
      hint: (document.querySelector('.v4hintmini')?.textContent || ''),
      btn: (document.querySelector('.v4q .btn')?.textContent || ''),
    }
  })
  console.log('预习卡:', card.txt)
  console.log('  词:', card.word, '| 音节:', card.syl, '| 释义:', card.cn)
  console.log('  提示:', card.hint, '| 按钮:', card.btn)
  await page.screenshot({ path: OUT + '/shot-preview-flash.png' })
  console.log('截图: shot-preview-flash.png（预习卡）')

  const info = await page.evaluate(() => {
    const txt = document.body.innerText || ''
    const raw = localStorage.getItem('eng-dict-v1:dev') || ''
    let ws = 0
    try { ws = Object.keys(JSON.parse(raw).wordState || {}).length } catch { /* 空 */ }
    return {
      first100: txt.slice(0, 120).replace(/\n+/g, ' | '),
      hasPreview: txt.includes('先看一眼'),
      hasSyl: txt.includes('·'),
      lsLen: raw.length,
      wsCount: ws,
      word: (document.querySelector('.v4word')?.textContent || ''),
      syl: (document.querySelector('.v4syl')?.textContent || ''),
      cn: (document.querySelector('.v4cnMini')?.textContent || ''),
      btn: (document.querySelector('.v4q .btn')?.textContent || ''),
      progress: (document.body.innerText.match(/\d+\s*\/\s*\d+/) || [''])[0],
    }
  })
  console.log('localStorage 快照长度:', info.lsLen, '| wordState 词数:', info.wsCount)
  console.log('首屏文案:', info.first100)
  console.log('是预习屏:', info.hasPreview)
  console.log('词:', info.word, '| 音节:', info.syl, '| 释义:', info.cn)
  console.log('按钮:', info.btn)
  console.log('进度:', info.progress)

  await page.screenshot({ path: OUT + '/shot-preview-card.png' })
  console.log('截图: shot-preview-card.png')

  // 连点「记住了」把 8 张预习卡走完，确认能进入复习段
  let clicked = 0
  for (let i = 0; i < 9; i++) {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.v4q .btn')].find(x => (x.textContent || '').includes('记住了'))
      if (!b) return false
      b.click(); return true
    })
    if (!ok) break
    clicked++
    await new Promise(r => setTimeout(r, 400))
  }
  await new Promise(r => setTimeout(r, 1200))
  const after = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      head: t.slice(0, 100).replace(/\n+/g, ' | '),
      isReview: t.includes('听发音') || t.includes('选意思') || t.includes('拼'),
      hasSpellKey: !!document.querySelector('.kb-key'),
    }
  })
  console.log(`点掉 ${clicked} 张预习卡后 →`, after.head)
  console.log('进入复习段:', after.isReview)
  await page.screenshot({ path: OUT + '/shot-preview-after.png' })

  console.log('\n本次拦截到的写请求:', writes.length ? writes : '（无）')
} finally {
  await browser.close()
}
