/**
 * 本地验收：四选一「听完再选」的 3 秒锁（2026-11-26 立）。
 *
 * 为什么加：11-26 的 107 道四选一平均 1.9 秒，11-23 的 66 道也是 1.9 秒。
 * 单词读音本身就要 1.2–1.8 秒，1.9 秒做完一题等于没听。
 * 现在选项进题后锁 3 秒，锁着的时候点不动，并且屏幕上明写还剩几秒。
 *
 * 验四件事：
 *  1. 刚进四选一，选项是灰的（disabled）
 *  2. 屏幕上有「听完再选（N）」
 *  3. 3 秒过去，选项变可点
 *  4. 点下去能选中（锁解除不是假解除）
 *
 * 全程只连本地 vite preview，/api 全部拦截。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4180'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
/*
 * 用「昨天刚学过、还有新词」的快照（2026-12-03）。
 * 这天起四选一只出现在「新课」段；旧的 p1_snapshot 停在 11 月初，落进重启档，
 * 新词冻结，一场里一道四选一都没有，验不了。
 */
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_fresh_snapshot.json', 'utf8'))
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
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))

  await page.setRequestInterception(true)
  page.on('request', r => {
    if (r.url().includes('/api/')) {
      return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shotId: 'x' }) })
    }
    r.continue()
  })

  await page.evaluateOnNewDocument(snapStr => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-profiles', JSON.stringify([
      { id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' },
    ]))
    localStorage.setItem('eng-dict-v1:dev', snapStr)
    if (!sessionStorage.getItem('vp-init')) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
      }
      sessionStorage.setItem('vp-init', '1')
    }
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3200)

  const tapText = async (kw) => page.evaluate(k => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes(k) && !x.disabled)
    if (!b) return false
    b.click(); return true
  }, kw)
  const bodyText = () => page.evaluate(() => document.body.innerText)
  const hasOpts = () => page.evaluate(() => !!document.querySelector('.v4opts'))
  const optDisabled = () => page.evaluate(() => {
    const b = document.querySelector('.v4opt')
    return b ? b.disabled : null
  })

  await tapText('开始')
  await wait(600)
  await tapText('继续')
  await wait(900)

  // 往前翻，直到出现四选一（前面是基础词拼写 / 预习卡）
  let hit = false
  for (let round = 0; round < 50 && !hit; round++) {
    if (await hasOpts()) { hit = true; break }
    await tapText('先看意思'); await wait(200)
    await tapText('记住了'); await wait(200)
    // 拼写题：点「不会，看答案」直接过（这一屏不是本次验收对象）
    await tapText('不会，看答案'); await wait(250)
    await tapText('下一个'); await wait(250)
    await tapText('跳过'); await wait(250)
    await tapText('开始'); await wait(250)
  }

  ok(hit, '找到一道四选一')
  if (!hit) {
    await page.screenshot({ path: OUT + '/shot-pick-lock-fail.png' })
    throw new Error('五十轮都没碰到四选一')
  }

  const t0 = await bodyText()
  const locked = await optDisabled()
  ok(locked === true, '刚进来选项是灰的（锁住的）')
  ok(/听完再选（\d）/.test(t0), `屏幕上有剩余秒数（${(t0.match(/听完再选（\d）/) || ['没找到'])[0]}）`)
  await page.screenshot({ path: OUT + '/shot-pick-lock.png' })

  await wait(3600)
  const unlocked = await optDisabled()
  const t1 = await bodyText()
  ok(unlocked === false, '3 秒后选项可点')
  ok(!/听完再选（\d）/.test(t1), '倒计时提示消失')

  await page.evaluate(() => {
    const b = document.querySelector('.v4opt')
    if (b && !b.disabled) b.click()
  })
  await wait(200)
  const sel = await page.evaluate(() => !!document.querySelector('.v4opt.sel'))
  ok(sel, '点下去能选中（锁是真解除的）')
} catch (e) {
  fails.push(String(e).slice(0, 200))
} finally {
  await browser.close()
}

console.log('')
if (fails.length) {
  for (const f of fails) console.log('  NG  ' + f)
  console.log(`\n${fails.length} 项未通过`)
  process.exit(1)
}
console.log('全部通过')
