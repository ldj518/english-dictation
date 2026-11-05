/**
 * 专项验收：「答错之后刷新，能不能跳过抄写」。
 *
 * 11-05 晚上孩子在真机上跑了第一档，数据是这样的：
 *   12 个词，首答 12 个全错；结算页显示「11/12」，照片上只要求抄 1 个词。
 * 因为每答错一个他就刷新——答错时没落盘，qi 不前进，重进还是同一题，
 * 而答案刚在屏幕上给过他，照着敲一遍就记「对」，S 从 1 抬到 2、到期日推到后天。
 *
 * 这个脚本就是把那条路走一遍，确认现在走不通：
 *   答错 → 刷新 → 还卡在「答案 + 倒计时」，键盘不出现，错题清单里那一条还在。
 */
import puppeteer from 'puppeteer-core'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

const fails = []
const ok = (c, m) => { if (!c) { fails.push(m); console.log('  FAIL ' + m) } else console.log('  ok   ' + m) }

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 950, deviceScaleFactor: 2 })
page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 180)))

await page.evaluateOnNewDocument(() => {
  if (sessionStorage.getItem('rf-init')) return
  sessionStorage.setItem('rf-init', '1')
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
    await wait(60)
  }
  return page.evaluate(() => {
    // 确认键是键盘右下角那个 ✓（.kb-go），不是「回车」
    const b = document.querySelector('.kb-key.kb-go')
    if (!b) return false
    b.click(); return true
  })
}

console.log('\n=== 1. 进第 1 天，过听力卡 ===')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2', timeout: 40000 })
await wait(1200)
await clickText('听完了')
await wait(1000)
let t = await body()
ok(/1\/12/.test(t), '到第 1 题（1/12）')

console.log('\n=== 2. 故意敲错 ===')
await typeWord('zzz')
await wait(900)
t = await body()
ok(/正确答案/.test(t), '给了正确答案')
ok(await kbCount() === 0, '答错后键盘收起来了（只剩「抄完了」一个出口）')

let s = await saveState()
ok(!!s.cur && !!s.cur.gate, '答错的这一刻就已经落盘了（带 gate）')
ok(s.cur?.wrong?.length === 1, `错题清单记了 ${s.cur?.wrong?.length} 条`)
const gateUntil1 = s.cur?.gate?.until

console.log('\n=== 3. 刷新——这一步就是那晚他干的 ===')
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1600)
t = await body()
await page.screenshot({ path: OUT + '/shot-refresh-gate.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 8).join(' / '))
ok(/正确答案/.test(t), '刷新后仍然停在「正确答案」这一屏，没有重新出题')
ok(await kbCount() === 0, '刷新后键盘依然不出现——重敲这条路没了')
ok(/抄 3 遍…还有 \d+ 秒|抄完了/.test(t), '倒计时按绝对时刻接着走')

s = await saveState()
ok(s.cur?.gate?.until === gateUntil1, '门槛时刻没被刷新冲掉')
ok(s.cur?.wrong?.length === 1, '错题清单还在，没被恢复成空')

console.log('\n=== 4. 等倒计时走完，才能前进 ===')
const btnDisabled = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').includes('抄'))
  return b ? b.disabled : null
})
ok(btnDisabled === true, '倒计时没走完，按钮是禁用的')
console.log('    等 13 秒…')
await wait(13000)
const clicked = await clickText('抄完了')
ok(clicked, '到点之后「抄完了」可以点了')
await wait(900)
t = await body()
ok(/2\/12/.test(t), '进到第 2 题')
s = await saveState()
ok(!s.cur?.gate, '前进之后门槛清掉了，第 2 题正常出题')
ok(s.cur?.wrong?.length === 1, '第 1 题的错账没丢')

await browser.close()
console.log('\n' + (fails.length ? `❌ ${fails.length} 项没过:\n - ` + fails.join('\n - ') : '✅ 刷新绕过抄写这条路已经堵上了'))
process.exit(fails.length ? 1 : 0)
