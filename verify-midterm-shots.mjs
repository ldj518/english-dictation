/**
 * 截取期中冲刺各题型（过去式 / 填空 / 看图写话 / 作文 / 拍照）。
 *
 * 页面不给「跳过」——不答对就没有「下一个」。所以这个脚本得真的把前面的题做对，
 * 顺带也就把三种判分路径全跑了一遍。
 *
 * 全程 /api 拦截，不碰线上；身份用 dev，可以提前打开后面几档。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))

/* ── 从源码里读出答案表（和页面用的是同一份数据） ── */
const src = fs.readFileSync(OUT + '/english-dictation/src/data/midterm.ts', 'utf8')

const WORDS = [...src.matchAll(/\{ unit: "U(3|4)", no: (\d+), pos: "([^"]*)", cn: "([^"]*)", word: "([^"]*)"(?:, typeAs: "([^"]*)")?/g)]
  .map(m => ({ cn: m[4], word: m[5], typeAs: m[6] || '' }))

const VERBS = [...src.matchAll(/\{ base: "([^"]+)", past: "([^"]+)"(?:, alt: "([^"]*)")?, cn: "([^"]*)"/g)]
  .map(m => ({ base: m[1], past: m[2], cn: m[4] }))

const BLANKS = [...src.matchAll(/\{ text: ("(?:[^"\\]|\\.)*"), ans: (\[[^\]]*\]), hint: (\[[^\]]*\]) \}/g)]
  .map(m => ({ text: JSON.parse(m[1]), ans: JSON.parse(m[2]) }))

const normWs = s => s.replace(/\s+/g, '')

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})
const page = await browser.newPage()
await page.setViewport({ width: 430, height: 860, deviceScaleFactor: 2 })
page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))
page.on('dialog', d => d.accept())

await page.evaluateOnNewDocument(() => {
  if (sessionStorage.getItem('sp-init')) return
  sessionStorage.setItem('sp-init', '1')
  localStorage.setItem('eng-dict-profiles', JSON.stringify([{ id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' }]))
  localStorage.setItem('eng-dict-active-profile', 'dev')
  localStorage.setItem('eng-dict-device-owner', 'dev')
  localStorage.removeItem('eng-dict-exam-v1')
})
await page.setRequestInterception(true)
page.on('request', r => {
  if (r.url().includes('/api/')) return r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  r.continue()
})

async function typeWord(word) {
  for (const ch of word.toLowerCase()) {
    const key = ch === ' ' ? '空格' : ch
    const hit = await page.evaluate(k => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === k)
      if (!b) return false
      b.click(); return true
    }, key)
    if (!hit) return false
  }
  return true
}
const submit = () => page.evaluate(() => document.querySelector('button[aria-label="确认"]')?.click())
const tapNext = async () => {
  const done = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim().startsWith('下一个'))
    if (!b) return false
    b.click(); return true
  })
  if (done) await wait(120)
  return done
}

/** 认出当前这一题，算出正确答案 */
async function solveCurrent() {
  const st = await page.evaluate(() => {
    const ex = document.querySelector('.exsent')
    if (ex) {
      const hints = [...document.querySelectorAll('.v4hint')].map(x => x.textContent || '')
      const cur = document.querySelector('.exblk-cur')
      const all = [...document.querySelectorAll('.exblk')]
      // 同一句里前面几个空已经填好了，直接读 innerText 会把它们读成答案，
      // 跟原句对不上。克隆一份，把所有空统一换回 ______ 再读。
      const clone = ex.cloneNode(true)
      for (const b of clone.querySelectorAll('.exblk')) b.textContent = '______'
      return { kind: 'blank', sent: clone.innerText, hint: hints.join(' '), k: all.indexOf(cur) }
    }
    const p = document.querySelector('.exprompt')
    const h = document.querySelector('.v4hint')
    return { kind: 'word', prompt: (p?.textContent || '').trim(), hint: (h?.textContent || '').trim() }
  })

  if (st.kind === 'blank') {
    const target = normWs(st.sent)
    const t = BLANKS.find(b => normWs(b.text.replace(/___/g, '______')) === target)
    if (!t) return null
    return t.ans[st.k] || null
  }

  if (st.hint.includes('→ 过去式')) {
    const base = (st.hint.match(/原形 (\S+)/) || [])[1]
    const v = VERBS.find(x => x.base === base)
    return v ? v.past : null
  }

  const cand = WORDS.filter(w => w.cn === st.prompt)
  if (!cand.length) return null
  const first = (st.hint.match(/首字母 (\S)/) || [])[1] || ''
  const hit = cand.find(w => w.word.toLowerCase().startsWith(first.toLowerCase()))
  const w = hit || cand[0]
  return w.typeAs || w.word
}

/** 一直做对，直到页面出现 target 文案 */
async function solveUntil(target, limit = 200) {
  for (let i = 0; i < limit; i += 1) {
    const txt = await page.evaluate(() => document.body.innerText)
    if (txt.includes(target)) return true
    if (await tapNext()) continue
    // 听力只是一张指令卡；抄写出口有倒计时，等到它亮
    const ctrl = await page.evaluate(() => {
      const listen = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('听完了'))
      if (listen) { listen.click(); return 'listen' }
      const copy = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('抄'))
      if (copy && !copy.disabled) { copy.click(); return 'copy' }
      return copy ? 'wait' : ''
    })
    if (ctrl) { await wait(ctrl === 'wait' ? 900 : 250); continue }
    const ans = await solveCurrent()
    if (!ans) return false
    await typeWord(ans)
    await submit()
    await wait(80)
  }
  return false
}

async function openDay(n) {
  await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2' })
  await wait(700)
  const inList = await page.evaluate(() => document.body.innerText.includes('五天一档'))
  if (!inList) {
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('今天先不做了'))
      b?.click()
    })
    await wait(600)
  }
  const ok = await page.evaluate(n => {
    const c = [...document.querySelectorAll('.card')].find(x => (x.textContent || '').includes(`第 ${n} 天`))
    const b = c ? [...c.querySelectorAll('button')][0] : null
    b?.click(); return !!b
  }, n)
  await wait(500)
  return ok
}

console.log('== 五天总览 ==')
await page.goto(BASE + '/midterm', { waitUntil: 'networkidle2' })
await wait(800)
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('今天先不做了'))
  b?.click()
})
await wait(600)
await page.screenshot({ path: OUT + '/shot-mid-list.png', fullPage: true })
console.log('   ' + (await page.evaluate(() => document.body.innerText.replace(/\n+/g, ' | ').slice(0, 240))))

console.log('== 第 2 天：过去式 ==')
await openDay(2)
let got = await solveUntil('→ 过去式')
await wait(300)
console.log('   ' + (await page.evaluate(() => document.body.innerText.split('\n').slice(0, 5).join(' | '))))
await page.screenshot({ path: OUT + '/shot-mid-verb.png', fullPage: false })
console.log('   到达过去式：' + got)

console.log('== 第 3 天：句子填空 ==')
await openDay(3)
got = await solveUntil('这个空填')
await wait(300)
console.log('   ' + (await page.evaluate(() => document.querySelector('.exsent')?.innerText || '(没到)')))
await page.screenshot({ path: OUT + '/shot-mid-blank.png', fullPage: false })
console.log('   到达填空：' + got)

console.log('== 第 4 天：看图写话 ==')
await openDay(4)
got = await solveUntil('看图写话 ·')
await wait(300)
console.log('   ' + (await page.evaluate(() => document.body.innerText.split('\n').slice(0, 6).join(' | '))))
await page.screenshot({ path: OUT + '/shot-mid-sent.png', fullPage: false })
console.log('   到达看图写话：' + got)

console.log('== 第 5 天：作文 ==')
await openDay(5)
got = await solveUntil('作文 · 10 分')
await wait(300)
console.log('   ' + (await page.evaluate(() => document.body.innerText.split('\n').slice(0, 6).join(' | '))))
await page.screenshot({ path: OUT + '/shot-mid-essay.png', fullPage: false })
console.log('   到达作文：' + got)

console.log('== 第 1 天：全对 → 直接结算，不需要拍照 ==')
await openDay(1)
got = await solveUntil('今天做完了', 80)
await wait(300)
console.log('   ' + (await page.evaluate(() => document.body.innerText.split('\n').slice(0, 6).join(' | '))))
await page.screenshot({ path: OUT + '/shot-mid-wrap.png', fullPage: false })
console.log('   到达结算：' + got)

console.log('== 第 1 天（重来，故意错一个）→ 拍照那屏 ==')
await page.evaluate(() => localStorage.removeItem('eng-dict-exam-v1'))
await openDay(1)
// 先故意错一个：随便敲三个字母
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('听完了'))
  b?.click()
})
await wait(400)
await typeWord('zzz')
await submit()
await wait(300)
console.log('   写错后：' + (await page.evaluate(() => document.body.innerText.split('\n').slice(0, 5).join(' | '))))
got = await solveUntil('最后一步：拍张照', 120)
await wait(300)
console.log('   ' + (await page.evaluate(() => document.body.innerText.split('\n').slice(0, 6).join(' | '))))
await page.screenshot({ path: OUT + '/shot-mid-photo.png', fullPage: false })
console.log('   到达拍照：' + got)

await browser.close()
console.log('done')
