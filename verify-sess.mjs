/**
 * 周末分场的界面验收（2026-12-12）。只连本地 4173，所有 /api 拦截。
 *
 * 验三件事：
 *  1. 第 1 场：标题写「第 1 场（共 3 场）」、一段说明「一场 15 分钟」
 *  2. 第 2 场：localStorage 记到场次 1 时，标题变「第 2 场」
 *  3. 三场做完：记到 3 时，给收工卡（不再排题）
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const DAY = process.argv[2] || '2026-12-12'
const YEST = process.argv[3] || '2026-12-11'
const snap = JSON.parse(fs.readFileSync('_t/snap.json', 'utf8'))
snap.lastDay = YEST
snap.lastActiveDay = YEST
snap.dayLog = { ...(snap.dayLog || {}), [YEST]: { done: true, effSec: 900, qN: 26 } }
const snapStr = JSON.stringify(snap)

/*
 * 把页面的「今天」平移到 DAY（脚本要验的是周末那一套）。
 * 不平移的话，工作日跑这个脚本会按工作日排一场（sessN=1），四条界面断言必红。
 * 只整体平移整数天，计时器照常走；周末布置那套逻辑不改。
 */
const bjKeyOf = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10)
const SHIFT = Date.parse(DAY + 'T00:00:00Z') - Date.parse(bjKeyOf(Date.now()) + 'T00:00:00Z')
const wait = ms => new Promise(r => setTimeout(r, ms))
const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

async function open(sessDone) {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 420, height: 900, deviceScaleFactor: 2 })
  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (u.includes('/api/')) {
      return r.respond({ status: 200, contentType: 'application/json', body: '{}' })
    }
    r.continue()
  })
  await page.evaluateOnNewDocument((s, d, n, SHIFT) => {
    const _D = Date, _now = _D.now
    window.Date = new Proxy(_D, {
      construct: (t, args) => (args.length ? new t(...args) : new t(_now() + SHIFT)),
      apply: () => new _D(_now() + SHIFT).toString(),
      get: (t, prop, rv) => (prop === 'now' ? () => _now() + SHIFT : Reflect.get(t, prop, rv)),
    })
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-profiles', JSON.stringify([
      { id: 'dev', name: '测试', grade: '七', createdAt: Date.now() },
    ]))
    localStorage.setItem('eng-dict-v1:dev', s)
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
    }
    if (n > 0) localStorage.setItem('eng-dict-sessdone:' + d, String(n))
    else localStorage.removeItem('eng-dict-sessdone:' + d)
  }, snapStr, DAY, sessDone, SHIFT)
  await page.goto(BASE + '/today', { waitUntil: 'networkidle2' })
  await wait(1200)
  return { browser, page }
}

const text = async (page) => page.evaluate(() => document.body.innerText)

// 1. 第 1 场
{
  const { browser, page } = await open(0)
  const t = await text(page)
  ok(/第 1 场（共 3 场）/.test(t), '第 1 场：标题写「第 1 场（共 3 场）」')
  ok(/一场约 15 分钟/.test(t), '第 1 场：说明一场 15 分钟')
  ok(/15′/.test(t), '第 1 场：预计用时按这一场 15 分钟')
  await page.screenshot({ path: OUT + '/_shots/sess-1.png' })
  await browser.close()
}

// 2. 第 2 场
{
  const { browser, page } = await open(1)
  const t = await text(page)
  ok(/第 2 场（共 3 场）/.test(t), '第 2 场：标题写「第 2 场（共 3 场）」')
  ok(!/周测/.test(t), '第 2 场：不再重复周测')
  await page.screenshot({ path: OUT + '/_shots/sess-2.png' })
  await browser.close()
}

// 3. 三场都做完
{
  const { browser, page } = await open(3)
  const t = await text(page)
  ok(/三场都做完了/.test(t), '第 3 场之后：给收工卡')
  await page.screenshot({ path: OUT + '/_shots/sess-done.png' })
  await browser.close()
}

if (fails.length) { console.log('\n❌ 失败：\n' + fails.map(f => '  - ' + f).join('\n')); process.exit(1) }
console.log('\n✅ 全部通过')
