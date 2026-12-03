/**
 * 音频错位探针 v2（2026-12-03）。
 *
 * v1 失败在两个地方：只在 1.6 秒窗口里找播放（第一题的播放早于窗口），
 * 以及在页面里同步答完再回读（题换没换看不出来）。
 *
 * v2 改成时间线：每 120ms 采一次「当前题 + 新出现的播放」，
 * 换题和播放按时间排成一条，谁是前谁是后一目了然。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4177'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const man = JSON.parse(fs.readFileSync('dist/audio/manifest.json', 'utf8'))
const fileToWord = {}
for (const [w, f] of Object.entries(man.words || {})) fileToWord[f] = w

const wait = ms => new Promise(r => setTimeout(r, ms))
const timeline = []

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*', '--autoplay-policy=no-user-gesture-required'],
})

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))
  page.on('console', m => { const t = m.text(); if (t.startsWith('[play]') || t.startsWith('[pw]')) console.log('   ' + t); else if (m.type()==='error') console.log('   [err] ' + t.slice(0,160)) })

  await page.evaluateOnNewDocument(() => {
    window.__plays = []
    window.__fails = []
    window.addEventListener('eng-dict-audio-fail', e => window.__fails.push(e.detail))
    const OA = window.Audio
    window.Audio = function (src) {
      const a = new OA(src)
      window.__plays.push({ src: String(src || ''), t: Date.now() })
      return a
    }
    if (window.speechSynthesis) {
      const sp = window.speechSynthesis.speak.bind(window.speechSynthesis)
      window.speechSynthesis.speak = u => { window.__fails.push('TTS:' + u.text); return sp(u) }
    }
  })

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (u.includes('/api/')) {
      const path = new URL(u).pathname
      if (/\/api\/state|\/api\/progress|\/api\/today|\/api\/profile/.test(path)) {
        return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(snap) })
      }
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    r.continue()
  })

  await page.goto(BASE, { waitUntil: 'networkidle2' })
  await wait(1500)
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button, a, [role="button"]'))
      .find(x => /本机测试|哥哥|弟弟|选自己的头像/.test(x.textContent || ''))
    if (b) b.click()
  })
  await wait(900)

  await page.goto(BASE + '/#/today', { waitUntil: 'networkidle2' })
  await wait(2200)
  const go = await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => /▶\s*开始|开始\s*·/.test(x.textContent || ''))
    if (b) { const t = b.textContent.trim(); b.click(); return t }
    return null
  })
  console.log('  主卡：', go || '未找到')
  await wait(2000)
  const did = await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button, a')).find(x => /重新开始|重做今天的/.test(x.textContent || ''))
    if (b) { const t = b.textContent.trim(); b.click(); return t }
    return null
  })
  if (did) { console.log('  断点页：', did); await wait(1600) }

  /* ── 采样：题与播放按时间并进一条线 ── */
  let seenPlays = 0
  let lastQid = null
  let qEnterAt = 0
  for (let i = 0; i < 260; i++) {
    const s = await page.evaluate(() => ({
      q: (window.__qb || {}).q || null,
      plays: window.__plays,
      txt: document.body.innerText.replace(/\n+/g, ' / ').slice(0, 160),
    }))
    const t = Date.now()
    if (s.q && s.q.id !== lastQid) {
      lastQid = s.q.id
      qEnterAt = t
      timeline.push({ t, type: 'Q', kind: s.q.kind, word: s.q.word, file: s.q.file, txt: s.txt })
    }
    for (let k = seenPlays; k < s.plays.length; k++) {
      const p = s.plays[k].src
      // 反查的键必须是清单里的完整相对路径（words/xxx.mp3），少一段就全变问号
      const f = (p.match(/(words\/[^/]+\.mp3)/) || [])[1]
      // 解锁用的 44 字节静音 wav（data URI）不是播报，别让它挡在真正那一声前面
      if (!f) continue
      timeline.push({ t: s.plays[k].t, type: 'P', file: f, word: fileToWord[f] || ('?' + f) })
    }
    seenPlays = s.plays.length

    /* 换题：能答就答 */
    /*
     * 四选一有 3 秒锁（2026-11-26 起）：进题 3 秒内选项是灰的，点了不算。
     * 不等的话每 140ms 报一次「没找到选项」，还白耗掉这一题的采样窗口。
     */
    const lock = s.q && (s.q.kind === 'pick' || s.q.kind === 'mean') ? 3400 : 700
    if (s.q && Date.now() - qEnterAt > lock) {
      const q = s.q
      const moved = await page.evaluate(async (q) => {
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const btn = t => [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes(t))
        if (q.kind === 'spell') {
          const keys = [...document.querySelectorAll('.kb-key')]
          // 每段开头有一张「▶ 点我开始」的过场卡，键盘要等它关掉才出来
          if (!keys.length) {
            for (const t of ['点我开始', '开始', '继续', '下一个']) {
              const b = btn(t)
              if (b) { b.click(); return 'intro' }
            }
            return 'nokb'
          }
          for (const ch of String(q.word)) {
            const k = /[a-z]/i.test(ch) ? ch.toLowerCase() : '空格'
            const el = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === k)
            if (el) { el.click(); await sleep(25) }
          }
          const gob = document.querySelector('.kb-key.kb-go')
          if (gob && !gob.disabled) { gob.click(); return 'typed'; }
          return 'go-disabled'
        }
        if (q.kind === 'pick' || q.kind === 'mean') {
          const opts = q.kind === 'pick' ? (q.options || []) : (q.cnOptions || [])
          const right = opts.find(o => o.key === q.answerKey)
          const el = [...document.querySelectorAll('.v4opt')].find(x => right && x.textContent.trim() === right.text)
          if (el) { el.click(); await sleep(100); const c = btn('确定'); if (c) { c.click(); return 'picked' } }
          return 'noopt'
        }
        for (const t of ['点我开始', '先看意思', '记住了', '下一个 →', '下一个', '完成，进入下一关', '开始', '跳过这个词']) {
          const b = btn(t)
          if (b) { b.click(); return 'clicked ' + t }
        }
        return 'stuck:' + q.kind
      }, q)
      if (moved === 'go-disabled' || moved === 'nokb' || moved === 'noopt' || String(moved).startsWith('stuck')) {
        timeline.push({ t: Date.now(), type: '!', txt: moved })
      }
    }
    await wait(140)
  }

  console.log('\n  时间线（Q=换题 P=播放）：')
  for (const e of timeline) {
    if (e.type === 'Q') console.log(`   Q ${String(e.kind).padEnd(6)} ${String(e.word).slice(0, 16).padEnd(18)} ${e.file || '(无音频)'}`)
    else if (e.type === 'P') console.log(`     ▶ 播放 ${e.word}`)
    else console.log(`     ! ${e.txt}`)
  }

  /* 判定：每道有声题，进入后第一件事应该是播它自己的词 */
  let bad = 0
  for (let i = 0; i < timeline.length; i++) {
    const e = timeline[i]
    // 只有这三类进题就自动播（见 Today.tsx 的进题 effect）；teach / 预习卡靠手点
    if (e.type !== 'Q' || !e.file || !['spell', 'pick', 'flash'].includes(e.kind)) continue
    const nextP = timeline.slice(i + 1).find(x => x.type === 'P')
    if (!nextP || nextP.word !== e.word) {
      bad++
      console.log(`   ✗ ${e.word} 之后播的是：${nextP ? nextP.word : '(没有播放)'}`)
    }
  }
  console.log(`\n  有声题 ${timeline.filter(e => e.type === 'Q' && e.file).length} 道，错位 ${bad} 道`)
  await page.screenshot({ path: OUT + '/shot-audio-match.png' })
} finally {
  await browser.close()
}
