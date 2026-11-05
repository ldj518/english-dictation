/**
 * 本地验收：期中冲刺（v13 /midterm）。
 *
 * 要验的六件事，每一件都是「孩子会钻空子」的地方：
 *  1. 打开就进今天那一档，不需要他选
 *  2. 默写题屏幕上**没有英文答案**（他真的会翻书抄）
 *  3. 敲错 → 给出正确答案 + 要求抄 3 遍，才放行
 *  4. 敲对 → 一个「下一个」，没有别的出口
 *  5. 进度计数对（第 1/12 → 第 2/12）
 *  6. 题号连续，不会跳题、不会重复同一题
 *
 * 全程只连本地 vite preview，所有 /api 请求拦截，不碰线上。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

/* 从源码里读出第一天的 12 个词（和页面用的是同一份数据） */
const src = fs.readFileSync(OUT + '/english-dictation/src/data/midterm.ts', 'utf8')
const WORDS = [...src.matchAll(/\{ unit: "U(3|4)", no: (\d+), pos: "([^"]*)", cn: "([^"]*)", word: "([^"]*)"/g)]
  .map(m => ({ unit: 'U' + m[1], no: +m[2], cn: m[4], word: m[5] }))
const DAY1 = WORDS.slice(0, 12)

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
page.on('console', m => { if (m.type() === 'error') console.log('  [console]', m.text().slice(0, 160)) })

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
  const u = r.url()
  if (u.includes('/api/')) {
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  }
  r.continue()
})

/* ── 敲一个词：逐字符点键盘 ── */
async function typeWord(word) {
  for (const ch of word.toLowerCase()) {
    if (ch === ' ') {
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === '空格')
        b?.click()
      })
    } else {
      const hit = await page.evaluate(c => {
        const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === c)
        if (!b) return false
        b.click(); return true
      }, ch)
      if (!hit) return false
    }
    await wait(12)
  }
  return true
}
const submit = () => page.evaluate(() => document.querySelector('button[aria-label="确认"]')?.click())
// 计数（第 3/12）在卡片外面一行，所以整页取文本，别只看 .card
const screenText = () => page.evaluate(() => document.body.innerText)

console.log('== 1. 打开 /midterm ==')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2' })
await wait(1200)
let body = await page.evaluate(() => document.body.innerText)
ok(body.includes('期中冲刺'), '页面标题是「期中冲刺」')
ok(body.includes('先做听力'), '自动进了今天那一档，第一屏是听力指令')
await page.screenshot({ path: OUT + '/shot-mid-listen.png', fullPage: false })

console.log('== 2. 听力卡 → 第一个词 ==')
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('听完了'))
  b?.click()
})
await wait(600)
let card = await screenText()
ok(card.includes('1/12'), `进度显示 1/12：${card.split('\n')[0]}`)
ok(card.includes(DAY1[0].cn), `屏幕上出现中文「${DAY1[0].cn}」`)

console.log('== 3. 防泄题：屏幕上不能有英文答案 ==')
const leaked = DAY1.slice(0, 3).filter(w => card.toLowerCase().includes(w.word.toLowerCase()))
ok(leaked.length === 0, `前三个词的英文都没出现${leaked.length ? '（漏了 ' + leaked.map(x => x.word).join(',') + '）' : ''}`)
await page.screenshot({ path: OUT + '/shot-mid-word.png', fullPage: false })

console.log('== 4. 故意写错 → 给答案 + 抄 3 遍 ==')
await typeWord(DAY1[0].word + 'x')
await submit()
await wait(400)
card = await screenText()
ok(card.includes('正确答案'), '写错后给出「正确答案」')
ok(card.includes(DAY1[0].word), `答案确实显示出来了：${DAY1[0].word}`)
ok(card.includes('抄 3 遍'), '要求抄 3 遍')
const gate = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('抄'))
  return b ? { text: b.textContent.trim(), disabled: b.disabled } : null
})
ok(!!gate, '有抄写出口的按钮')
ok(!!gate && gate.disabled, `按钮一开始是禁用的（防止直接点过去）：${gate?.text}`)
ok(!!gate && /还有 \d+ 秒/.test(gate.text), '按钮上写着倒计时，他知道为什么点不动')
const btns = await page.evaluate(() => [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean))
ok(!btns.some(t => t.includes('跳过') || t.includes('下一个')), '写错时不给「跳过」后门')
await page.screenshot({ path: OUT + '/shot-mid-wrong.png', fullPage: false })

console.log('== 5. 等倒计时结束 → 点抄完了 → 第 2 题，写对 → 下一个 ==')
// 倒计时 12–30 秒，轮询到按钮亮为止
let waited = 0
while (waited < 40000) {
  const st = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('抄'))
    return b ? { disabled: b.disabled, text: b.textContent.trim() } : null
  })
  if (st && !st.disabled) break
  await wait(500); waited += 500
}
ok(waited < 40000, `倒计时结束后按钮亮起（等了 ${(waited / 1000).toFixed(0)} 秒）`)
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('抄完了'))
  b?.click()
})
await wait(400)
card = await screenText()
ok(card.includes('2/12'), '进到第 2 题')
ok(card.includes(DAY1[1].cn), `第 2 题是「${DAY1[1].cn}」，不是重复第 1 题`)

await typeWord(DAY1[1].word)
await submit()
await wait(400)
card = await screenText()
ok(card.includes('对了'), '写对给出「对了」')
ok(card.includes('下一个'), '写对后出口是「下一个」')
const b2 = await page.evaluate(() => [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean))
ok(!b2.some(t => t.includes('抄')), '写对时不该出现「抄」的要求')

console.log('== 6. 继续到第 3 题，计数连续 ==')
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('下一个'))
  b?.click()
})
await wait(400)
card = await screenText()
ok(card.includes('3/12'), '进到第 3 题')
ok(card.includes(DAY1[2].cn), `第 3 题是「${DAY1[2].cn}」`)
const top = await page.evaluate(() => document.body.innerText.split('\n').slice(0, 4).join(' | '))
ok(/1 对 · 1 错/.test(top) || /对 · 1 错/.test(top), `顶部记分对得上：${top}`)
await page.screenshot({ path: OUT + '/shot-mid-ok.png', fullPage: false })

console.log('== 7. 断点：刷新后接着第 3 题 ==')
await page.reload({ waitUntil: 'networkidle2' })
await wait(1200)
card = await screenText()
ok(card.includes('3/12'), '刷新后从第 3 题接着做，不从头开始')

console.log('')
if (fails.length) {
  console.log('❌ ' + fails.length + ' 项没过：')
  for (const f of fails) console.log('   - ' + f)
} else {
  console.log('✅ 全部通过')
}
await browser.close()
process.exit(fails.length ? 1 : 0)
