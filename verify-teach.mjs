/** 教学卡：一个按钮两段路（先出中文，再进下一题）的快速验收 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
await page.setRequestInterception(true)
page.on('request', r => {
  const u = r.url()
  if (!u.includes('/api/')) { r.continue(); return }
  if (u.includes('/health')) return r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true,"db":"ok"}' })
  if (u.includes('/progress') && r.method() === 'GET') {
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: snap, lastActiveDay: '2026-11-02', recentPace: { sec: 800, q: 40, days: 7 } }) })
  }
  r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
})
await page.evaluateOnNewDocument(s => {
  localStorage.setItem('eng-dict-device-owner', 'dev')
  localStorage.setItem('eng-dict-active-profile', 'dev')
  localStorage.setItem('eng-dict-v1:dev', s)
  for (const k of Object.keys(localStorage)) if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
}, JSON.stringify(snap))
await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
await wait(3000)
await page.evaluate(() => [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('开始'))?.click())
await wait(1500)

// 走到第一张教学卡（flash 卡先出现）
for (let i = 0; i < 30; i++) {
  const isTeach = await page.evaluate(() => !!document.querySelector('.v4teachcn, .v4word'))
  const hasWord = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim() === '先看意思')
    return !!b
  })
  if (hasWord) break
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.v4q .btn, .v4q button')].find(x => /记住了/.test(x.textContent || ''))
    b?.click()
  })
  await wait(350)
}

const before = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim() === '先看意思')
  return { found: !!b, disabled: b ? b.disabled : null }
})
console.log('未展开时主按钮:', JSON.stringify(before))
if (!before.found) {
  const dump = await page.evaluate(() => ({
    btns: [...document.querySelectorAll('button')].map(x => (x.textContent || '').trim()).slice(0, 12),
    prompt: document.querySelector('.v4prompt')?.textContent || '',
    word: document.querySelector('.v4word')?.textContent || '',
  }))
  console.log('❌ 没找到「先看意思」，当前屏:', JSON.stringify(dump))
  await page.screenshot({ path: OUT + '/shot-teach-debug.png', fullPage: false })
  await browser.close(); process.exit(1)
}
console.log(before.disabled ? '❌ 按钮仍是 disabled（点了没反应）' : '✅ 按钮可点')

// 第一下：应该出中文，还停在本题
await page.evaluate(() => [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim() === '先看意思')?.click())
await wait(700)
const afterCn = await page.evaluate(() => ({
  cn: document.querySelector('.v4teachcn')?.textContent || '',
  next: document.querySelector('.v4btn, .btn') ? [...document.querySelectorAll('button')].some(x => (x.textContent || '').includes('记住了，下一个')) : false,
}))
console.log('点一下之后:', JSON.stringify(afterCn))
console.log(afterCn.cn ? '✅ 中文出来了' : '❌ 中文没出来')
console.log(afterCn.next ? '✅ 按钮变成「记住了，下一个」' : '❌ 按钮没换文案')

await page.screenshot({ path: OUT + '/shot-teach-fix.png', fullPage: false })

// 第二下：进下一题
const q0 = await page.evaluate(() => document.querySelector('.v4word')?.textContent || '')
await page.evaluate(() => [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('记住了，下一个'))?.click())
await wait(900)
const q1 = await page.evaluate(() => document.querySelector('.v4word')?.textContent || document.querySelector('.v4prompt')?.textContent || '')
console.log(`第二下之后: "${q0}" → ${q1 === q0 ? '❌ 还停在原地' : '✅ 已经换题'}`)

await browser.close()
