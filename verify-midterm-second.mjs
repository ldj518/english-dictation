/**
 * 专项验收：「答错之后那条路」——11-09 改的第四版。
 *
 * 四版的历史，一路都是被他的真实行为逼出来的：
 *
 *   第一版（11-05）：答错只改内存，不落盘。他一刷新就回到同一题，
 *     答案刚在屏幕上给过他，照着敲一遍记「对」。12 个词首答全错，账面 11/12。
 *
 *   第二版（11-06）：答错立刻给答案 + 落盘 + 绝对时刻倒计时，刷新绕不过去。
 *     洞堵上了，但三天数据暴露另一个问题：选项题中位 4 秒、拼写 9 题 0 对、
 *     同一个词当场考第二遍还是错。因为「点错就有答案」，他根本不用想。
 *
 *   第三版（11-08）：第一次错不给答案，只多给一点提示，再拼一次；
 *     第二次还错才给答案 + 抄 3 遍。
 *
 *   第四版（现在）：抄 3 遍改掉了——他根本不动笔（11-08 纸笔段零照片），
 *     盯着屏幕描一遍只记得词长什么样。改成「看 5 秒 → 遮住 → 凭记忆打一遍」，
 *     打得出来才算过。同时补上最大的一个洞：提交条件是 `if (!input.trim())`，
 *     敲 1 个字母就能交——11-07 的 fantastic 2 秒、such 3 秒就是从这儿漏的。
 *
 * 这个脚本走一遍：
 *   敲 1 个字母交不上去 → 敲够才交 → retry（没答案）→
 *   刷新还是 retry → 再错 → 给答案 5 秒 → 遮住 → 键盘出现 →
 *   刷新回到「看 5 秒」→ 打对 → 进第 2 题 → 第一次错 → 第二次敲对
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

/** 只敲键，不按确认——用来验「敲不够交不上去」 */
async function tapKeys(w) {
  for (const ch of w.toLowerCase()) {
    await page.evaluate(c => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === c)
      if (b) b.click()
    }, ch)
    await wait(45)
  }
}
/** 只按 ✓ */
async function pressGo() {
  return page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go') || document.querySelector('button[aria-label="确认"]')
    if (!b) return false
    b.click(); return true
  })
}
async function typeWord(w) { await tapKeys(w); return pressGo() }

/** 屏幕已给首字母，所以要敲的键数 = 字母数 - 1 */
const needOf = (w) => Math.max(1, (w || '').replace(/[^a-zA-Z]/g, '').length - 1)
/** 一个「长度合法但内容错」的答案 */
const wrongOf = (w) => 'z'.repeat(needOf(w))

/** 当前题干的中文，按中文反查词表 */
async function cnNow() {
  return page.evaluate(() => (document.querySelector('.exprompt')?.innerText || '').trim())
}
async function answerNow() {
  const cn = await cnNow()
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
const need1 = needOf(ans1)
console.log(`    这题要敲 ${need1} 键才交得上去`)

console.log('\n=== 2. 敲 1 个字母，交不上去（11-07 那个 2 秒的洞） ===')
await tapKeys('z')
await pressGo()
await wait(600)
t = await body()
await page.screenshot({ path: OUT + '/shot-gate-short.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 9).join(' / '))
ok(/1\//.test(t), '还停在第 1 题——没交上去')
ok(!/再想一次/.test(t), '没有进判分，连「错」都还没记')
ok(/还差 \d+ 个字母/.test(t), '明说了还差几个字母')
ok(await kbCount() > 0, '键盘还在，接着敲')

console.log('\n=== 3. 敲够长度（内容是错的），这才判 = 第一次错 ===')
await tapKeys('z'.repeat(need1 - 1))
await wait(200)
t = await body()
ok(/敲够 \d+ 个字母了/.test(t), '敲够了，提示变成「可以交」')
await pressGo()
await wait(800)
t = await body()
await page.screenshot({ path: OUT + '/shot-second-retry.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 9).join(' / '))
ok(/再想一次/.test(t), '提示「再想一次」')
ok(!/正确答案/.test(t), '屏幕上没有答案——没得抄')
ok(await kbCount() > 0, '键盘还在，可以接着拼')
ok(/不对/.test(t), '明确说了这次错')

let s = await saveState()
ok(s.cur?.retry?.qi === 0, '断点记了「正在第二次尝试」')
ok(s.cur?.wrong?.length === 1, `错词已入账 ${s.cur?.wrong?.length} 条`)
ok(!s.cur?.gate, '还没有答错门槛（还没到那一步）')

console.log('\n=== 4. 刷新——第一次错也不能变成重来 ===')
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1500)
t = await body()
ok(/再想一次/.test(t), '刷新后仍是第二次尝试，不是重新出题')
ok(!/正确答案/.test(t), '刷新后依然没有答案')
ok(await kbCount() > 0, '键盘在')
s = await saveState()
ok(s.cur?.retry?.qi === 0, 'retry 标记没被刷新冲掉')

console.log('\n=== 5. 第二次还错——这时候才给答案，而且只给 5 秒 ===')
await typeWord(wrongOf(ans1))
await wait(900)
t = await body()
await page.screenshot({ path: OUT + '/shot-second-answer.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 9).join(' / '))
ok(/正确答案/.test(t), '第二次错才给答案')
ok(await kbCount() === 0, '这时候还没有键盘（在看答案）')
ok(/看 \d+ 秒/.test(t), '给了看答案的倒计时')
ok(/凭记忆/.test(t), '明说看完要凭记忆打一遍')
s = await saveState()
ok(!!s.cur?.gate, '门槛落盘了')

console.log('\n=== 6. 刷新——不能靠刷新重看答案 ===')
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1500)
t = await body()
ok(/正确答案/.test(t) || /遮住了/.test(t), '刷新后仍在「给答案」这一屏')
s = await saveState()
ok(!!s.cur?.gate, '门槛还在断点里')

console.log('\n=== 7. 等 5 秒：答案遮住，键盘出来，凭记忆打 ===')
await wait(6200)
t = await body()
await page.screenshot({ path: OUT + '/shot-recall.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 9).join(' / '))
ok(/遮住了/.test(t), '答案被遮住')
ok(!/正确答案/.test(t), '屏幕上没有答案了')
ok(await kbCount() > 0, '键盘出来了')
ok(/凭记忆/.test(t), '提示凭记忆打一遍')

console.log('\n=== 8. 凭记忆打对，才放行 ===')
await typeWord(ans1)
await wait(1000)
t = await body()
ok(/2\//.test(t), '进到第 2 题')
s = await saveState()
ok(!s.cur?.gate, '门槛清掉了')
ok((s.cur?.wrong || []).length === 1, '第 1 题的错账还在')

console.log('\n=== 9. 第 2 题：第一次错，第二次自己写出来 ===')
const ans2 = await answerNow()
console.log('    第 2 题是 ' + (ans2 || '（没查到）'))
ok(!!ans2, '第 2 题在词表里查得到')
await typeWord(wrongOf(ans2))
await wait(700)
t = await body()
ok(/再想一次/.test(t), '第一次错仍然不给答案')

await typeWord(ans2)
await wait(900)
t = await body()
await page.screenshot({ path: OUT + '/shot-second-ok.png' })
console.log('    ' + t.split('\n').filter(Boolean).slice(0, 9).join(' / '))
ok(/想起来了/.test(t), '第二次写出来，页面说「想起来了」')
ok(/第一次没写出来/.test(t), '并且说明这一题仍算错')
s = await saveState()
const marked = (s.cur?.wrong || []).find(x => x.ans === ans2)
ok(!!marked, '这个词还在错词清单里（首答错就是错）')
ok(marked?.second === true, '但标了 second ——照片上只抄 1 遍')

await browser.close()
console.log('\n' + (fails.length
  ? `❌ ${fails.length} 项没过:\n - ` + fails.join('\n - ')
  : '✅ 敲不够交不上去、错两次才给答案、看 5 秒遮住凭记忆重打，整条路走通了'))
process.exit(fails.length ? 1 : 0)
