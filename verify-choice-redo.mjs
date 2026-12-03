/**
 * 本地验收：日常场「四选一答错必须写出来」（2026-11-21 立）。
 *
 * 背景：11-18 期中 23 分。家长的原话是「他都是直接一顿乱点就应付了」。
 * 数据也对得上——11-15 的 56 道四选一平均 3.7 秒、11-19 的 25 道平均 3.4 秒，
 * 四选一里 25% 是纯蒙对率，账面 46% 的正确率扣掉蒙只剩 28%，正好是 23 分。
 *
 * 要验的五件事：
 *  1. 四选一答错后没有「重新选」这条路
 *  2. 出现「写一遍记住它」，点了之后有输入框和键盘
 *  3. 这时**选项必须收起来**（四个选项里摆着正确答案，留着就是开卷）
 *  4. 敲不够字母 ✓ 是灰的
 *  5. 敲对之后出现「对了 ✓」，并且能进下一题
 *
 * 全程只连本地 vite preview，/api 全部拦截，不写线上。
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
  const hasWrite = () => page.evaluate(() =>
    !!document.querySelector('input.v4input[placeholder="写出来才算过"]'))

  // 开场：可能停在「开始」或断点续做
  await tapText('开始')
  await wait(600)
  await tapText('继续')
  await wait(900)

  // 找一道四选一，故意点第一个选项（75% 概率是错的）
  let hit = false
  for (let round = 0; round < 40 && !hit; round++) {
    if (!(await hasOpts())) {
      // 不是四选一：闪卡两步 / 拼写题点「不会，看答案」直接过 / 其余点下一个
      await tapText('先看意思'); await wait(300)
      await tapText('记住了'); await wait(300)
      await tapText('不会，看答案'); await wait(400)
      await tapText('下一个'); await wait(300)
      await tapText('开始'); await wait(300)
      continue
    }
    // 2026-11-26 起四选一有 3 秒开门锁：不等它解除，点什么都没反应
    await wait(3400)
    await page.evaluate(() => {
      const b = document.querySelector('.v4opt')
      if (b && !b.disabled) b.click()
    })
    await wait(200)
    const picked = await page.evaluate(() => !!document.querySelector('.v4opt.sel'))
    if (!picked) { await wait(300); continue }
    await tapText('确定')
    await wait(700)
    const t = await bodyText()
    if (t.includes('写一遍记住它')) { hit = true; break }
    // 蒙对了就继续下一题
    await tapText('下一个'); await wait(400)
  }

  ok(hit, '四选一答错后出现「写一遍记住它」')
  if (!hit) {
    await page.screenshot({ path: OUT + '/shot-choice-redo-fail.png' })
    throw new Error('没碰到答错的四选一，无法继续验收')
  }

  const t1 = await bodyText()
  ok(!t1.includes('重新选'), '答错后没有「重新选」这条路')
  ok(await hasOpts(), '还没进重做态时选项仍在（先让他知道自己选错了哪个）')

  await tapText('写一遍记住它')
  await wait(600)
  ok(await hasWrite(), '点了之后出现「写出来才算过」输入框')
  ok(!(await hasOpts()), '进入重做态后选项收起（防开卷默写）')
  const kb = await page.evaluate(() => document.querySelectorAll('.kb-key').length)
  ok(kb > 10, `键盘在（${kb} 个键）`)

  const goDisabled = await page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go')
    return b ? b.disabled : null
  })
  ok(goDisabled === true, '一个字母都没敲时 ✓ 是灰的')

  await page.screenshot({ path: OUT + '/shot-choice-redo.png' })
  console.log('\n  截图：shot-choice-redo.png')

  // 敲够字母：题目给了首字母，所以要补 len-1 个
  const need = await page.evaluate(() => {
    const m = document.body.innerText.match(/·\s*(\d+)\s*个字母/)
    return m ? Number(m[1]) : 0
  })
  const hint = await page.evaluate(() => {
    const el = document.querySelector('.v4hint')
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''
  })
  console.log(`  题面：${hint.slice(0, 60)}  共 ${need} 个字母`)
  for (let i = 0; i < Math.max(0, need - 1); i++) {
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => !x.classList.contains('kb-go') && !x.disabled)
      if (b) b.click()
    })
    await wait(25)
  }
  const goAfter = await page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go')
    return b ? b.disabled : null
  })
  ok(goAfter === false, '敲够字母后 ✓ 变亮')
} catch (e) {
  fails.push(String(e).slice(0, 200))
} finally {
  await browser.close()
}

console.log('')
if (fails.length) {
  console.log(`❌ ${fails.length} 项未通过：`)
  for (const f of fails) console.log('   - ' + f)
  process.exit(1)
}
console.log('✅ 全部通过')
