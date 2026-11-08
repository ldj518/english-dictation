/**
 * 专项验收：「答错之后那条路」——11-08 改的第三版。
 *
 * 三版的历史，一路都是被他的真实行为逼出来的：
 *
 *   第一版（11-05）：答错只改内存，不落盘。他一刷新就回到同一题，
 *     答案刚在屏幕上给过他，照着敲一遍记「对」。12 个词首答全错，账面 11/12。
 *
 *   第二版（11-06）：答错立刻给答案 + 落盘 + 绝对时刻倒计时，刷新绕不过去。
 *     洞是堵上了，但三天数据暴露另一个问题：选项题中位 4 秒、拼写 9 题 0 对、
 *     同一个词当场考第二遍还是错。因为「点错就有答案」，他根本不用想。
 *
 *   第三版（现在）：第一次错不给答案，只多给一点提示，再拼一次；
 *     第二次还错才给答案 + 抄 3 遍；第二次写出来的只抄 1 遍。
 *
 * 这个脚本走一遍：
 *   敲错 → 屏幕上没有答案、键盘还在 → 刷新还是这样 →
 *   再敲错 → 这次才给答案、键盘收起 → 刷新仍卡着 →
 *   倒计时走完 → 第 2 题 → 第一次错 → 第二次敲对 → 「想起来了」
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

/* 答案从源码里读，和页面用的是同一份数据 */
const src = fs.readFileSync(OUT + '/english-dictation/src/data/midterm.ts', 'utf8')
const WORDS = [...src.matchAll(/\{ unit: "U(3|4)", no: (\d+), pos: "([^"]*)", cn: "([^"]*)", word: "([^"]*)"(?:, typeAs: "([^"]*)")?/g)]
  .map(m => ({ cn: m[4], word: m[5], typeAs: m[6] || '' }))

const fails = []
const ok = (c, m) => { if (!c) { fails.push(m); console.log('  FAIL ' + m) } else console.log('  ok   ' + m) }

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 950, deviceScaleFactor: 2 })
page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 180)))
page.on('dialog', d => d.accept())

await page.evaluateOnNewDocument(() => {
  if (sessionStorage.getItem('sd-init')) return
  sessionStorage.setItem('sd-init', '1')
  localStorage.setItem('eng-dict-profiles', JSON.stringify([
    { id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' },
  ]))
  localStorage.setItem('eng-dict-active-profile', 'dev')
  localStorage.setItem('eng-dict-device-owner', 'dev')
  localStorage.removeItem('eng-dict-revert-owner')
  localStorage.removeItem('eng-dict-exam-v1')
})

await page.setRequestInterception(true)
page.on('request', r => {
  if (r.url().includes('/api/')) {
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shotId: 'x' }) })
  }
  r.continue()
})

const body = () => page.evaluate(() => document.body.innerText)
const kbCount = () => page.evaluate(() => document.querySelectorAll('.kb-key').length)
const saveState = () => page.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('eng-dict-exam-v1') || '{}') } catch { return {} }
})
const clickText = (t) => page.evaluate((t) => {
  const el = [...document.querySelectorAll('button')].find(e => (e.innerText || '').includes(t) && !e.disabled)
  if (!el) return false
  el.click(); return true
}, t)
async function typeWord(w) {
  for (const ch of w.toLowerCase()) {
    const hit = await page.evaluate(c => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === c)
      if (!b) return false
      b.click(); return true
    }, ch)
    if (!hit) return false
    await wait(55)
  }
  return page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go') || document.querySelector('button[aria-label="确认"]')
    if (!b) return false
    b.click(); return true
  })
}

/** 当前题干的英文答案：页面只在题干显示中文，所以按中文反查词表 */
async function answerNow() {
  const cn = await page.evaluate(() => (document.querySelector('.exprompt')?.innerText || '').trim())
  const w = WORDS.find(x => x.cn === cn)
  return w ? (w.typeAs || w.word) : ''
}

console.log('\n=== 1. 进当天这一档，过听力卡（如果有） ===')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2', timeout: 40000 })
await wait(1200)
await clickText('听完了')
await wait(1000)
let t = await body()
const cnt1 = t.match(/1\/(\d+)/)
ok(!!cnt1, `到第 1 题（1/${cnt1?.[1] || '?'}）`)
const ans1 = await answerNow()
ok(!!ans1, `第 1 题在词表里查到了（${ans1}）`)

console.log('\n=== 2. 第一次敲错——不许给答案 ===')
await typeWord('zzz')
await wait(800)
t = await body()
await page.screenshot({ path: OUT + '/shot-second-retry.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 7).join(' / '))
ok(/再想一次/.test(t), '提示「再想一次」')
ok(!/正确答案/.test(t), '屏幕上没有答案——没得抄')
ok(await kbCount() > 0, '键盘还在，可以接着拼')
ok(/不对/.test(t), '明确说了这次错')

let s = await saveState()
ok(s.cur?.retry?.qi === 0, '断点记了「正在第二次尝试」')
ok(s.cur?.wrong?.length === 1, `错词已入账 ${s.cur?.wrong?.length} 条`)
ok(!s.cur?.gate, '还没有抄写门槛（还没到那一步）')

console.log('\n=== 3. 刷新——第一次错也不能变成重来 ===')
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1500)
t = await body()
ok(/再想一次/.test(t), '刷新后仍是第二次尝试，不是重新出题')
ok(!/正确答案/.test(t), '刷新后依然没有答案')
ok(await kbCount() > 0, '键盘在')
s = await saveState()
ok(s.cur?.retry?.qi === 0, 'retry 标记没被刷新冲掉')

console.log('\n=== 4. 第二次还错——这时候才给答案 ===')
await typeWord('yyy')
await wait(800)
t = await body()
await page.screenshot({ path: OUT + '/shot-second-answer.png' })
ok(/正确答案/.test(t), '第二次错才给答案')
ok(await kbCount() === 0, '键盘收起，只剩抄写一条路')
ok(/抄 3 遍…还有 \d+ 秒|抄完了/.test(t), '抄写倒计时出现')
s = await saveState()
ok(!!s.cur?.gate, '门槛落盘了')
const until1 = s.cur?.gate?.until

console.log('\n=== 5. 再刷一次，倒计时接着走 ===')
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1500)
t = await body()
ok(/正确答案/.test(t), '刷新后仍卡在答案这一屏')
ok(await kbCount() === 0, '键盘还是不出现')
s = await saveState()
ok(s.cur?.gate?.until === until1, '门槛时刻没被刷新冲掉')

console.log('\n=== 6. 等倒计时走完，进第 2 题 ===')
const disabled = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').includes('抄'))
  return b ? b.disabled : null
})
ok(disabled === true, '没到点，按钮是禁用的')
const sec = Math.max(12, Math.min(30, ans1.replace(/[^a-zA-Z]/g, '').length * 2))
console.log(`    等 ${sec + 2} 秒…`)
await wait((sec + 2) * 1000)
ok(await clickText('抄完了'), '到点后可以点「抄完了」')
await wait(900)
t = await body()
ok(/2\/\d+/.test(t), '进到第 2 题')
s = await saveState()
ok(!s.cur?.gate, '门槛清掉了')
ok(s.cur?.wrong?.length === 1, '第 1 题的错账还在')

console.log('\n=== 7. 第 2 题：第一次错，第二次自己写出来 ===')
const ans2 = await answerNow()
console.log('    第 2 题是 ' + (ans2 || '（没查到）'))
ok(!!ans2, '第 2 题在词表里查得到')
await typeWord('zzz')
await wait(700)
t = await body()
ok(/再想一次/.test(t), '第一次错仍然不给答案')

await typeWord(ans2)
await wait(900)
t = await body()
await page.screenshot({ path: OUT + '/shot-second-ok.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 7).join(' / '))
ok(/想起来了/.test(t), '第二次写出来，页面说「想起来了」')
ok(/第一次没写出来/.test(t), '并且说明这一题仍算错')
s = await saveState()
const marked = (s.cur?.wrong || []).find(x => x.ans === ans2)
ok(!!marked, '这个词还在错词清单里（首答错就是错）')
ok(marked?.second === true, '但标了 second ——照片上只抄 1 遍')

await browser.close()
console.log('\n' + (fails.length
  ? `❌ ${fails.length} 项没过:\n - ` + fails.join('\n - ')
  : '✅ 答错先不给答案、再试一次、第二次才对只抄一遍，整条路走通了'))
process.exit(fails.length ? 1 : 0)
