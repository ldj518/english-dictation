/**
 * 本地验收：期中冲刺（/midterm）。
 *
 * 要验的六件事，每一件都是「孩子会钻空子」的地方：
 *  1. 打开就进今天那一档，不需要他选
 *  2. 默写题屏幕上**没有英文答案**（他真的会翻书抄）
 *  3. 第一次敲错 → **不给答案**，只提示再试一次（11-08 改的）
 *  4. 第二次还错 → 才给答案 + 要求抄 3 遍，且按钮倒计时锁住
 *  5. 敲对 → 一个「下一个」，没有别的出口
 *  6. 题号连续、刷新从原处接着做，不跳题不重复
 *
 * 不写死「第 1 天 12 个词」——脚本随时可能在别的日子跑（11-08 就撞上了，
 * 打开是第 4 天 25 个词，原来那版断言全歪）。所有数量都从页面上读，
 * 答案按题干的中文反查词表。
 *
 * 全程只连本地 vite preview，所有 /api 请求拦截，不碰线上。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

/* 从源码里读出词表（和页面用的是同一份数据） */
const src = fs.readFileSync(OUT + '/english-dictation/src/data/midterm.ts', 'utf8')
const WORDS = [...src.matchAll(/\{ unit: "U(3|4)", no: (\d+), pos: "([^"]*)", cn: "([^"]*)", word: "([^"]*)"(?:, typeAs: "([^"]*)")?/g)]
  .map(m => ({ cn: m[4], word: m[5], typeAs: m[6] || '' }))

const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})

const page = await browser.newPage()
await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))

await page.evaluateOnNewDocument(() => {
  // evaluateOnNewDocument 每次导航都会跑，包括「刷新」。
  // 清断点只能清一次，否则刷新就把要验的断点自己擦掉了（这里踩过）。
  if (sessionStorage.getItem('vp-init')) return
  sessionStorage.setItem('vp-init', '1')
  // 预览包不是 dev 构建，DEFAULT_PROFILES 里只有 p1/p2，'dev' 这个身份不存在会撞上
  // 「今天谁学？」选人门。所以自带一份只有一个 dev 身份的档案 + 设好设备主人。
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

/* ── 敲一个词：逐字符点键盘 ── */
async function typeWord(word) {
  for (const ch of word.toLowerCase()) {
    const key = ch === ' ' ? '空格' : ch
    const hit = await page.evaluate(k => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === k)
      if (!b) return false
      b.click(); return true
    }, key)
    if (!hit) return false
    await wait(12)
  }
  return page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go') || document.querySelector('button[aria-label="确认"]')
    if (!b) return false
    b.click(); return true
  })
}
// 计数（第 3/25）在卡片外面一行，所以整页取文本，别只看 .card
const screenText = () => page.evaluate(() => document.body.innerText)
const btnTexts = () => page.evaluate(() => [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean))
/** 只敲键、不按 ✓ —— 验「敲不够交不上去」用 */
async function tapKeys(word) {
  for (const ch of word.toLowerCase()) {
    const key = ch === ' ' ? '空格' : ch
    await page.evaluate(k => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === k)
      if (b) b.click()
    }, key)
    await wait(12)
  }
}
/** 只按 ✓；灰着就返回 false */
async function pressGo() {
  return page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go') || document.querySelector('button[aria-label="确认"]')
    if (!b || b.disabled) return false
    b.click(); return true
  })
}
/** 屏幕已给首字母，所以要敲的键数 = 字母数 - 1 */
const needOf = (w) => Math.max(1, (w || '').replace(/[^a-zA-Z]/g, '').length - 1)
/** 一个「长度合法、内容错」的答案 */
const wrongOf = (w) => 'z'.repeat(needOf(w))
/** 当前题干的答案：页面只给中文，按中文反查词表 */
async function answerNow() {
  const cn = await page.evaluate(() => (document.querySelector('.exprompt')?.innerText || '').trim())
  const w = WORDS.find(x => x.cn === cn)
  return w ? { cn, ans: w.typeAs || w.word } : { cn, ans: '' }
}

console.log('== 1. 打开 /midterm ==')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2', timeout: 40000 })
await wait(1400)
let body = await screenText()
ok(body.includes('期中冲刺'), '页面标题是「期中冲刺」')
ok(/1\/\d+/.test(body) || /先做听力/.test(body), '自动进了今天那一档，不需要选')

/* 听力卡只在第 1 天有，别的日子直接是题 */
if (/先做听力/.test(body)) {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('听完了'))
    b?.click()
  })
  await wait(700)
  body = await screenText()
}
await page.screenshot({ path: OUT + '/shot-mid-word.png' })

console.log('== 2. 计数与题干 ==')
const cnt = body.match(/1\/(\d+)/)
ok(!!cnt, `进度显示 1/N（1/${cnt?.[1] || '?'}）`)
const q1 = await answerNow()
ok(!!q1.ans, `题干「${q1.cn}」在词表里查得到（${q1.ans}）`)

console.log('== 3. 防泄题：屏幕上不能有英文答案 ==')
ok(!body.toLowerCase().includes(q1.ans.toLowerCase()), `屏幕上没有「${q1.ans}」`)

console.log('== 4. 敲一个字母，交不上去 ==')
const need1 = needOf(q1.ans)
await tapKeys('z')
const wentThrough = await pressGo()
await wait(600)
let card = await screenText()
ok(wentThrough === false, `✓ 是灰的，点了没用（这题要 ${need1} 键）`)
ok(/1\//.test(card), '还停在第 1 题，没交上去')
ok(card.includes('还差'), '明说了还差几个字母，不是「点了没反应」')
ok((await page.evaluate(() => document.querySelectorAll('.kb-key').length)) > 0, '键盘还在，接着敲')
await page.screenshot({ path: OUT + '/shot-mid-short.png' })

console.log('== 5. 敲够长度、内容是错的 → 第一次错，不给答案 ==')
await tapKeys('z'.repeat(need1 - 1))
await pressGo()
await wait(700)
card = await screenText()
ok(card.includes('再想一次'), '提示「再想一次」')
ok(!card.includes('正确答案'), '没有给答案——没得抄')
ok(!card.toLowerCase().includes(q1.ans.toLowerCase()), '整个屏幕上仍然没有英文答案')
const kb = await page.evaluate(() => document.querySelectorAll('.kb-key').length)
ok(kb > 0, `键盘还在（${kb} 个键），可以接着拼`)
ok(!(await btnTexts()).some(t => t.includes('跳过')), '没有「跳过」后门')
await page.screenshot({ path: OUT + '/shot-mid-retry.png' })

console.log('== 6. 第二次还错 → 给答案，但只给 5 秒 ==')
await typeWord(wrongOf(q1.ans))
await wait(700)
card = await screenText()
ok(card.includes('正确答案'), '第二次写错才给「正确答案」')
ok(card.includes(q1.ans), `答案确实显示出来了：${q1.ans}`)
ok(/看 \d+ 秒/.test(card), '给答案有倒计时，不是一直挂着')
ok((await page.evaluate(() => document.querySelectorAll('.kb-key').length)) === 0, '看答案时没有键盘')
ok(!(await btnTexts()).some(t => t.includes('下一个')), '写错时不给「下一个」后门')
await page.screenshot({ path: OUT + '/shot-mid-wrong.png' })

console.log('== 7. 5 秒后遮住 → 凭记忆打对 → 第 2 题 ==')
await wait(6200)
card = await screenText()
ok(card.includes('遮住了'), '答案被遮住')
ok(!card.includes(q1.ans), '屏幕上没有答案了，抄不到')
ok((await page.evaluate(() => document.querySelectorAll('.kb-key').length)) > 0, '键盘出来，只能凭记忆打')
await typeWord(q1.ans)
await wait(900)
card = await screenText()
ok(/2\/\d+/.test(card), '打对才放行，进到第 2 题')
const q2 = await answerNow()
ok(!!q2.ans && q2.cn !== q1.cn, `第 2 题换了词（${q2.cn}）`)

await typeWord(q2.ans)
await wait(600)
card = await screenText()
ok(card.includes('对了'), '写对给出「对了」')
ok(card.includes('下一个'), '写对后出口是「下一个」')
ok(!(await btnTexts()).some(t => t.includes('抄')), '写对时不该出现「抄」的要求')

console.log('== 7. 继续到第 3 题，计数连续 ==')
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('下一个'))
  b?.click()
})
await wait(600)
card = await screenText()
ok(/3\/\d+/.test(card), '进到第 3 题')
const q3 = await answerNow()
ok(!!q3.ans && q3.cn !== q2.cn, `第 3 题又是新词（${q3.cn}）`)
const top = await page.evaluate(() => document.body.innerText.split('\n').slice(0, 4).join(' | '))
ok(/1 对 · 1 错/.test(top) || /对 · 1 错/.test(top), `顶部记分对得上：${top}`)
await page.screenshot({ path: OUT + '/shot-mid-ok.png' })

console.log('== 8. 断点：刷新后接着第 3 题 ==')
await page.reload({ waitUntil: 'networkidle2', timeout: 40000 })
await wait(1400)
card = await screenText()
ok(/3\/\d+/.test(card), '刷新后从第 3 题接着做，不从头开始')

console.log('')
if (fails.length) {
  console.log('❌ ' + fails.length + ' 项没过：')
  for (const f of fails) console.log('   - ' + f)
} else {
  console.log('✅ 全部通过')
}
await browser.close()
process.exit(fails.length ? 1 : 0)
