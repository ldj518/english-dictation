/**
 * 验收：/paper/u6.html（Unit 6 周末听写练习，2026-12-18）。
 *
 * 验四件事：
 *  1. 练习纸：5 张纸、听写纸 54 行、填空 23 句、词表 54 行；打印 PDF 正好 5 页不溢出
 *  2. 听音写词：点开始后真去拉 /audio/words/*.mp3，屏幕只出题号不出英文
 *  3. 看中文写词：屏幕出中文、题号对得上
 *  4. 词表点读与答案
 *
 * 本地跑：npx vite preview --port 4173，然后 node verify-paper-u6.mjs
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
})

const audioReqs = []

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 900, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))
  page.on('request', r => { if (r.url().includes('/audio/')) audioReqs.push(r.url()) })

  await page.goto(BASE + '/paper/u6.html', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await wait(1200)

  const nTabs = await page.evaluate(() => document.querySelectorAll('nav button').length)
  ok(nTabs === 5, `5 个页签（实到 ${nTabs}）`)

  /* 1. 练习纸 */
  const sheets = await page.evaluate(() => [...document.querySelectorAll('#paper .sheet')].map(s => ({
    t: s.querySelector('.stitle')?.textContent || '',
    it: s.querySelectorAll('.it').length,
    fill: s.querySelectorAll('.fill').length,
    tr: s.querySelectorAll('table.g tr').length,
  })))
  console.log('     ' + sheets.map(s => `${s.t}（行${s.it}/句${s.fill}/表${s.tr}）`).join('\n     '))
  ok(sheets.length === 5, `5 张纸（实到 ${sheets.length}）`)
  ok(sheets[0].it === 54, `听写纸 54 行（实到 ${sheets[0].it}）`)
  ok(sheets[1].fill === 12 && sheets[2].fill === 11, `填空 12+11=23 句（实到 ${sheets[1].fill}+${sheets[2].fill}）`)
  ok(sheets[3].tr === 28 && sheets[4].tr === 28, `词表 27+27 行 + 表头（实到 ${sheets[3].tr - 1}+${sheets[4].tr - 1}）`)

  const paperText = await page.evaluate(() => document.getElementById('paper').innerText)
  ok(/Sorry, I have to clean the/.test(paperText), '填空句在纸上')
  ok(!/Sorry, I have to clean the bathroom now/.test(paperText), '填空句没有把答案印出来')
  ok(/明智的/.test(paperText) && /bathroom/.test(paperText), '词表有 wise/bathroom 的中英文')

  await page.pdf({ path: OUT + '/_shots/paper-u6.pdf', format: 'A4', printBackground: false })
  const pdf = fs.readFileSync(OUT + '/_shots/paper-u6.pdf')
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  ok(pages === 5, `打印出来正好 5 页（实到 ${pages}）`)

  /* 2. 听音写词 */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'listen').click())
  await wait(200)
  const t0 = await page.evaluate(() => ({
    no: document.getElementById('lsNo').textContent,
    head: document.getElementById('lsHead').textContent,
    dots: document.querySelectorAll('#lsDots .dot').length,
  }))
  ok(t0.no === '1', `一开始题号是 1（实到 ${t0.no}）`)
  ok(t0.dots === 18, `进度点 18 个（实到 ${t0.dots}）`)
  ok(/第 1 轮/.test(t0.head), '显示第 1 轮')

  await page.evaluate(() => document.getElementById('lsStart').click())
  await wait(2500)
  const t1 = await page.evaluate(() => ({
    no: document.getElementById('lsNo').textContent,
    body: document.getElementById('listen').innerText,
  }))
  ok(audioReqs.length >= 1, `点了开始真去拉音频（${audioReqs.length} 条）`)
  ok(/\.mp3/.test(audioReqs[0] || ''), `拉的是 mp3：${(audioReqs[0] || '').split('/').slice(-2).join('/')}`)
  ok(!/\bwise\b/.test(t1.body), '听音界面不露英文答案')
  ok(t1.no === '1', `题号还停在第 1 题（实到 ${t1.no}）`)

  await page.evaluate(() => document.getElementById('lsNext').click())
  await wait(300)
  const t2 = await page.evaluate(() => document.getElementById('lsNo').textContent)
  ok(t2 === '2', `下一题到 2（实到 ${t2}）`)
  const n0 = audioReqs.length
  await page.evaluate(() => document.getElementById('lsReplay').click())
  await wait(1200)
  ok(audioReqs.length > n0, '重播本题也拉音频')

  /* 3. 看中文写词 */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'zh').click())
  await wait(200)
  const z1 = await page.evaluate(() => ({
    cn: document.getElementById('zhCn').textContent,
    no: document.getElementById('zhNo').textContent,
    body: document.getElementById('zh').innerText,
  }))
  ok(/明智/.test(z1.cn), `中文出的是第 1 个词：${z1.cn}`)
  ok(/第 1 题/.test(z1.no), `题号对得上：${z1.no}`)
  ok(!/wise/i.test(z1.body), '看中文界面不露英文')
  await page.evaluate(() => document.getElementById('zhNext').click())
  await wait(150)
  const z2 = await page.evaluate(() => document.getElementById('zhCn').textContent)
  ok(/浴室/.test(z2), `下一个是 bathroom：${z2}`)

  /* 4. 词表与答案 */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'wordlist').click())
  await wait(200)
  const wlN = await page.evaluate(() => document.querySelectorAll('#wl .lrow').length)
  ok(wlN === 54, `词表点读 54 行（实到 ${wlN}）`)
  /* 第 2 个词的音频在听音那步已经拉过（缓存命中不再发请求）→ 点第 9 个词 */
  const n1 = audioReqs.length
  await page.evaluate(() => document.querySelectorAll('#wl .play')[8].click())
  await wait(1200)
  ok(audioReqs.length > n1, '词表点读会播音频（点第 9 个词）')

  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'key').click())
  await wait(200)
  const key = await page.evaluate(() => document.getElementById('key').innerText)
  ok(/\bwise\b/.test(key) && /scissors/.test(key) && /poster/.test(key), '答案页有 54 词（抽查 wise/scissors/poster）')
  ok(/Sorry, I have to clean the bathroom now\./.test(key), '答案页有完整填空句')

  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'paper').click())
  await wait(300)
  await page.screenshot({ path: OUT + '/_shots/paper-u6-paper.png' })
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'listen').click())
  await wait(300)
  await page.screenshot({ path: OUT + '/_shots/paper-u6-listen.png' })
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'zh').click())
  await wait(300)
  await page.screenshot({ path: OUT + '/_shots/paper-u6-zh.png' })
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'key').click())
  await wait(300)
  await page.screenshot({ path: OUT + '/_shots/paper-u6-key.png' })
} catch (e) {
  console.log('  [脚本中断]', String(e && e.stack || e).slice(0, 600))
  fails.push('脚本中断：' + String(e).slice(0, 160))
} finally {
  await browser.close()
}

console.log('')
if (fails.length) {
  console.log(`❌ ${fails.length} 项未通过：`)
  for (const f of fails) console.log('   · ' + f)
  process.exit(1)
}
console.log('✅ 全部通过')
