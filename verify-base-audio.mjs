/**
 * 验收：基础词段到底有没有真人音频（2026-11-21）。
 *
 * 家长报的现象：微信里「开始学习」第一步有声音、第二步起没声音；
 * 同一场在 Chrome 里第二步有声音但是「机械音」，和第一步明显不同。
 *
 * 结论：基础词段 234 个词一个音频文件都没有，全部走 Web Speech——
 *   · 微信 X5/XWeb 没有英文 TTS 语音包 → 静默失败 → 没声音
 *   · Chrome 有系统 TTS → 出声，但是合成音，跟真人录音明显不同
 *
 * 这个脚本只验一件事：**基础词这一段出现题目的同时，
 * 浏览器有没有真的去请求 /audio/words/*.mp3**。
 * 有请求 = 走真人音频；一个都没有 = 还在靠系统朗读。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4188'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))
const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 160)))

  await page.evaluateOnNewDocument(() => {
    window.__plays = []
    window.__fails = []
    window.addEventListener('eng-dict-audio-fail', e => window.__fails.push(e.detail))
    const OA = window.Audio
    window.Audio = function (src) {
      const a = new OA(src)
      window.__plays.push(String(src || '(空)').slice(0, 80))
      return a
    }
    if (window.speechSynthesis) {
      const sp = window.speechSynthesis.speak.bind(window.speechSynthesis)
      window.speechSynthesis.speak = u => { window.__fails.push('TTS:' + u.text); return sp(u) }
    }
  })

  const audioReqs = []
  const audioRes = []
  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (u.includes('/api/')) {
      const path = new URL(u).pathname
      // 只喂「读」接口，写接口一律假装成功（一个字节都不写线上）
      if (/\/api\/state|\/api\/progress|\/api\/today|\/api\/profile/.test(path)) {
        return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(snap) })
      }
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (u.includes('/audio/words/') && u.endsWith('.mp3')) audioReqs.push(u)
    if (u.includes('/audio/manifest.json')) console.log('   清单请求：' + u.replace(BASE, ''))
    r.continue()
  })
  page.on('response', r => {
    const u = r.url()
    if (u.includes('/audio/words/') && u.endsWith('.mp3')) audioRes.push([u, r.status()])
  })

  await page.goto(BASE, { waitUntil: 'networkidle2' })
  await wait(1200)

  // 选身份（localStorage 按域名隔离，本地预览每次都是新的）
  const picked = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button, a, [role="button"]'))
    const b = btns.find(x => /本机测试|哥哥|弟弟|选自己的头像/.test(x.textContent || ''))
    if (b) { b.click(); return b.textContent.trim() }
    return null
  })
  console.log('  身份：', picked || '无需选择')
  await wait(900)

  /*
   * 直接进 /today（今天是日常场主线）。
   * 首页那个「▶ 开始今天的闯关 · 👀 见词听音」进的是闯关链第 1 关 /learn/plan，
   * 不是这里要验的页面——之前按按钮文案找入口，结果一路走到翻译关去了。
   */
  await page.goto(BASE + '/#/today', { waitUntil: 'networkidle2' })
  await wait(1800)
  // 主卡上的「▶ 开始 · N 段 · 约 M 分钟」
  const go = await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button'))
      .find(x => /▶\s*开始|开始\s*·/.test(x.textContent || ''))
    if (b) { const t = b.textContent.trim(); b.click(); return t }
    return null
  })
  console.log('  主卡按钮：', go || '未找到')
  await wait(2000)

  // 断点页：走「重新开始」，保证拿到按新音频重建的题库
  const did = await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button, a'))
      .find(x => /重新开始|重做今天的|继续（第/.test(x.textContent || ''))
    if (b) { const t = b.textContent.trim(); b.click(); return t }
    return null
  })
  if (did) { console.log('  断点页：', did); await wait(1500) }

  // 一路点过预习卡，直到出现「基础词」
  let seg = ''
  for (let i = 0; i < 70; i++) {
    const txt = await page.evaluate(() => document.body.innerText)
    const m = txt.match(/(基础词\s*\d+\s*个|预习\s*\d+\s*个)/)
    if (m) seg = m[1]
    if (/基础词/.test(txt)) break
    await page.evaluate(() => {
      // 预习段第一屏是「▶ 点我开始」（手势解锁音频），后面是闪卡两步
      for (const t of ['点我开始', '先看意思', '记住了', '跳过本关', '完成，进入下一关', '下一个', '开始']) {
        const b = Array.from(document.querySelectorAll('button'))
          .find(x => (x.textContent || '').includes(t))
        if (b) { b.click(); return }
      }
    })
    await wait(420)
  }

  const inBase = await page.evaluate(() => /基础词/.test(document.body.innerText))
  ok(inBase, `走到基础词段（当前段：${seg || '未识别'}）`)

  const before = audioReqs.length
  await wait(2600)
  const after = audioReqs.length
  const info = await page.evaluate(() => ({
    plays: window.__plays.slice(-8),
    fails: window.__fails.slice(0, 8),
  }))
  console.log('   播放记录：')
  for (const x of info.plays) console.log('      ▶ ' + x)
  console.log('   失败/兜底：', info.fails.length ? info.fails.join(', ') : '无')
  /*
   * 判据看「播放了什么」，不看「这一瞬间有没有新请求」：
   * 题目一到屏就开始播，请求早就发完了，按窗口数一定数不着（前一版就是这么误判的）。
   */
  const playedMp3 = info.plays.some(x => x.includes('/audio/words/') && x.endsWith('.mp3'))
  const usedTts = info.fails.some(x => String(x).startsWith('TTS:'))
  ok(playedMp3, `基础词段播放的是真人音频（${info.plays.filter(x => x.includes('/audio/words/')).length} 条 mp3）`)
  ok(!usedTts, '没有退回系统朗读（微信里那条路是静默的）')
  if (before !== after) console.log(`   （窗口内另有 ${after - before} 条新请求）`)

  const bad = audioRes.filter(([, s]) => s >= 400)
  ok(bad.length === 0, `音频响应都不是错误（异常 ${bad.length} 个）`)
  for (const u of audioReqs.slice(-4)) console.log('        · ' + u.replace(BASE, ''))

  // 顺带验清单本身
  const man = await page.evaluate(async () => {
    const r = await fetch('/audio/manifest.json?v=check' + Date.now())
    return r.json()
  })
  const bt = (man.tracks || []).find(t => t.id === 'base')
  ok(!!bt, 'manifest 里有 base track')
  ok(bt && bt.items.every(x => x.file && /^words\/.+\.mp3$/.test(x.file)),
    `base ${bt ? bt.items.length : 0} 个词全部指向 words/*.mp3`)
  ok(man.words && Object.keys(man.words).length >= 600,
    `manifest.words 覆盖 ${man.words ? Object.keys(man.words).length : 0} 个词`)

  await page.screenshot({ path: OUT + '/shot-base-audio.png' })
} finally {
  await browser.close()
}

console.log(`\n${fails.length ? `✗ ${fails.length} 项失败` : '✓ 全部通过'}`)
if (fails.length) { for (const f of fails) console.log('   - ' + f); process.exit(1) }
