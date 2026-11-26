/**
 * 本地截图：首页主卡 + 第一道基础词。
 * 只为肉眼确认数字和文案，不写断言（断言在 verify-today-spell.mjs 里）。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4185'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 1100, deviceScaleFactor: 2 })
await page.setRequestInterception(true)
page.on('request', r => {
  if (r.url().includes('/api/')) return r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  r.continue()
})
await page.evaluateOnNewDocument(snapStr => {
  localStorage.setItem('eng-dict-device-owner', 'dev')
  localStorage.setItem('eng-dict-active-profile', 'dev')
  localStorage.setItem('eng-dict-profiles', JSON.stringify([
    { id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' },
  ]))
  localStorage.setItem('eng-dict-v1:dev', snapStr)
}, JSON.stringify(snap))

await page.goto(BASE + '/', { waitUntil: 'networkidle2' })
await wait(1800)
await page.screenshot({ path: OUT + '/shot-home-v12.png' })
console.log('首页：' + (await page.evaluate(() => document.querySelector('.v4home')?.innerText || '(没找到主卡)')).replace(/\n+/g, ' | '))

await page.goto(BASE + '/today', { waitUntil: 'networkidle2' })
await wait(1500)
const tap = async t => page.evaluate(x => {
  const b = [...document.querySelectorAll('button')].find(e => (e.textContent || '').includes(x))
  if (b) b.click()
}, t)
await tap('开始')
await wait(1600)
// 翻过预习卡，直到出现基础词那一屏（hint 里是点串且标注「基础」）
for (let i = 0; i < 14; i++) {
  const txt = await page.evaluate(() => document.body.innerText)
  if (/基础词/.test(txt) || /^·+/.test((await page.evaluate(() => document.querySelector('.v4hint')?.innerText || '')).trim())) break
  const done = await tap('先看意思') || await tap('记住了') || await tap('下一个')
  await wait(400)
}
await page.screenshot({ path: OUT + '/shot-today-v12.png' })
console.log('答题页：' + (await page.evaluate(() => document.body.innerText)).slice(0, 260).replace(/\n+/g, ' | '))
await browser.close()
