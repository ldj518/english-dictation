/**
 * 线上验收：期中冲刺（/midterm）真的上线了，而且在孩子手机上能走通第一步。
 *
 * 和 verify-midterm.mjs 的区别：那个连本地 preview、拦截全部 /api；
 * 这个连**线上**，所以有一条额外铁律 —— **一次答案都不提交**。
 * 线上 p1 就是孩子本人的账号，脚本只要点了「判一下」就等于替他做了一道题，
 * word_state 会被改掉。所以这里只做：进页面 → 看渲染 → 进第一题 → 截屏 → 走人。
 *
 * 验四件事：
 *  1. 线上包哈希确实是新的（页面里能找到期中冲刺入口）
 *  2. 打开 /midterm 自动落在今天那一档（不写死第几天，脚本随时能跑）
 *  3. 默写题题干只有中文/词性/首字母/字母数，**没有一个英文整词**
 *  4. 全程零 POST /api
 */
import puppeteer from 'puppeteer-core'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'https://ting.5208090.xyz'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

const fails = []
const ok = (c, m) => { if (!c) { fails.push(m); console.log('  FAIL ' + m) } else console.log('  ok   ' + m) }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 950, deviceScaleFactor: 2 })

/* 只盯「答题」这一种写操作：选人门本身会 POST students/progress，那是页面壳的事。
   真正会改孩子数据的是 /api/answer —— 这个一次都不能有。 */
const writes = []
page.on('request', r => {
  if (r.method() === 'POST' && r.url().includes('/api/answer')) writes.push(r.url())
})
page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))

const body = () => page.evaluate(() => document.body.innerText)
const clickText = async (t) => page.evaluate((t) => {
  const el = [...document.querySelectorAll('button,a')].find(e => (e.innerText || '').includes(t) && !e.disabled)
  if (!el) return false
  el.click(); return true
}, t)

console.log('\n=== 1. 过选人门（用「验收」身份，不动孩子的账号）===')
await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 60000 })
await wait(1200)
let home = await body()
if (/今天谁学/.test(home)) {
  const picked = await clickText('验收')
  ok(picked, '选到「验收」测试身份（不是哥哥/弟弟）')
  await wait(1800)
  home = await body()
}
const hasChip = /期中冲刺/.test(home)
ok(hasChip, '首页有「期中冲刺」入口')
await page.screenshot({ path: OUT + '/shot-online-home.png' })

console.log('\n=== 2. /midterm 落在今天 ===')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2', timeout: 60000 })
await wait(1500)
let txt = await body()
if (/今天谁学/.test(txt)) { await clickText('验收'); await wait(1800); txt = await body() }
console.log('    ' + txt.split('\n').filter(Boolean).slice(0, 14).join(' / '))
ok(/期中冲刺|冲刺/.test(txt), '页面标题是冲刺')
const dayM = txt.match(/第\s*(\d+)\s*天/)
ok(!!dayM, `落在今天那一档（第 ${dayM?.[1] || '?'} 天）`)
await page.screenshot({ path: OUT + '/shot-online-midterm-list.png' })

console.log('\n=== 3. 进默写第一题：屏幕不许有英文答案 ===')
/* 只有第 1 天有听力指令卡，别的日子打开就是题 */
if (/先做听力/.test(txt)) {
  const intoWords = await clickText('听完了') || await clickText('接着默写')
  ok(intoWords, '听力卡有「听完了，接着默写」这个唯一出口')
  await wait(1600)
  txt = await body()
} else {
  console.log('    （今天这一档没有听力卡，直接是题）')
}
console.log('    ' + txt.split('\n').filter(Boolean).slice(0, 12).join(' / '))
await page.screenshot({ path: OUT + '/shot-online-midterm-q1.png' })

const hasCounter = /·\s*\d+\s*\/\s*\d+/.test(txt)
ok(hasCounter, '有「第 n/N」计数，不是一屏到底')
ok(/首字母/.test(txt), '题型提示是「首字母 g · 3 个字母」（默写关）')

/* 铁律：题干里不许出现完整英文单词（只有首字母提示，形如 t___） */
const shown = await page.evaluate(() => {
  const q = document.querySelector('.exprompt, .exbig')
  return q ? q.innerText : ''
})
const leaks = shown.match(/[A-Za-z]{3,}/g) || []
ok(leaks.length === 0, `题干没有英文整词（题干「${shown}」，命中 ${leaks.join(',') || '无'}）`)

console.log('\n=== 4. 零答题提交 ===')
ok(writes.length === 0, `一次 /api/answer 都没有（实际 ${writes.length} 次${writes.length ? ': ' + writes.join(',') : ''}）`)

await browser.close()
console.log('\n' + (fails.length ? `❌ ${fails.length} 项没过:\n - ` + fails.join('\n - ') : '✅ 线上验收全过（未提交任何答案）'))
process.exit(fails.length ? 1 : 0)
