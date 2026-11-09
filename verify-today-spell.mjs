/**
 * 本地验收：日常场（/today）的拼写题也要敲够字母才能交卷（2026-11-09）。
 *
 * 为什么单独立这一条：11-09 当天常规场 7 道拼写题 0 对，
 * `steamed chicken soup` 19 个字母只用了 3.9 秒。
 * 前一晚加的门槛只进了 Midterm 和独立 Spell 页，漏了这里——
 * 而这里才是每天真正在用的那一屏。
 *
 * 要验的四件事：
 *  1. 敲 2 个字母时 ✓ 是灰的，按下去页面前进不了
 *  2. 敲够（首字母已给，所以是 len-1）才放行，放行后正常判错
 *  3. 抄写屏没抄够时点「抄完了」只给提示，不放行
 *  4. 「跳过这个词」不再常驻——抄错满 3 次才出现
 *
 * 全程只连本地 vite preview，所有 /api 请求拦截，一个字节都不写线上。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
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
  await wait(3500)

  const tapText = async (kw) => page.evaluate(k => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes(k) && !x.disabled)
    if (!b) return false
    b.click(); return true
  }, kw)

  const btnTexts = () => page.evaluate(() => [...document.querySelectorAll('button')]
    .map(b => (b.textContent || '').trim()).filter(Boolean))

  const isSpell = () => page.evaluate(() =>
    !!document.querySelector('input.v4input[placeholder="在这里拼出来"]'))

  /* ── 进答题 ── */
  ok(await tapText('开始'), '点「开始」进入答题')
  await wait(1200)

  /* ── 往前翻到第一道拼写题 ── */
  let found = false
  for (let i = 0; i < 70 && !found; i++) {
    await wait(300)
    if (await isSpell()) { found = true; break }
    const btns = await btnTexts()
    // 预习卡的按钮是「记住了 →」，答对后是「下一个 →」——按包含判定，别写死整串
    if (btns.some(t => t.includes('记住了'))) { await tapText('记住了'); continue }
    if (btns.some(t => t.includes('先看意思'))) { await tapText('先看意思'); continue }
    if (btns.some(t => t.includes('下一个'))) { await tapText('下一个'); continue }
    // 选项题：选第一个再确定
    const picked = await page.evaluate(() => {
      const o = document.querySelector('.v4opt:not(.ok):not(.bad)')
      if (!o) return false
      o.click(); return true
    })
    if (picked) { await wait(200); await tapText('确定'); continue }
    // 别的屏：能点的「继续」就点
    if (!(await tapText('继续'))) break
  }
  ok(found, '走到了一道拼写题')
  if (!found) throw new Error('没走到拼写题，后面的断言没法验')

  const hint = await page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
  const m = hint.match(/(\d+)\s*个字母/)
  const need = m ? Math.max(1, Number(m[1]) - 1) : 3
  console.log(`     这题：${hint} → 至少要敲 ${need} 键`)

  const tapKey = async (ch) => {
    await page.evaluate(k => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === k)
      if (b) b.click()
    }, ch === ' ' ? '空格' : ch)
    await wait(30)
  }
  const pressGo = async () => page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go')
    if (!b) return 'no-go'
    if (b.disabled) return 'disabled'
    b.click(); return 'clicked'
  })
  const inputLen = () => page.evaluate(() => {
    const el = document.querySelector('input.v4input[placeholder="在这里拼出来"]')
    return el ? el.value.length : -1
  })

  /* ── 1. 敲 2 键，✓ 必须灰 ── */
  console.log('== 1. 只敲 2 个字母 ==')
  await tapKey('q'); await tapKey('w')
  const len2 = await inputLen()
  ok(len2 === 2, `输入框里确实只有 2 个字母（读到 ${len2}）`)
  const goState = await pressGo()
  ok(goState === 'disabled', `✓ 是灰的（按钮状态：${goState}）`)
  await wait(500)
  ok(await isSpell(), '按了没反应，还停在这一屏')

  const tip = await page.evaluate(() => document.body.innerText)
  ok(/还差 \d+ 个字母/.test(tip), '屏上写清了还差几个字母')

  /* ── 2. 敲够就放行，放行后正常判错 ── */
  console.log('== 2. 敲够长度 ==')
  for (let i = 2; i < need; i++) await tapKey('z')
  const lenN = await inputLen()
  ok(lenN >= need, `敲到 ${lenN} 个字母（门槛 ${need}）`)
  const goState2 = await pressGo()
  ok(goState2 === 'clicked', `✓ 可以按了（按钮状态：${goState2}）`)
  await wait(700)
  const afterSubmit = await page.evaluate(() => document.body.innerText)
  ok(/正确拼写是/.test(afterSubmit), '放行后正常判错，屏幕上给出正确写法')

  /* ── 3. 抄写屏：没抄够点「抄完了」不放行 ── */
  console.log('== 3. 抄写屏 ==')
  ok(/跳过这个词/.test(await page.evaluate(() => document.body.innerText)) === false,
    '「跳过这个词」不在第一屏（抄错满 3 次才出现）')

  await tapText('抄完了')
  await wait(400)
  const t3 = await page.evaluate(() => document.body.innerText)
  ok(/先把字母抄够/.test(t3), '没抄够时点「抄完了」只给提示，不放行')
  ok(await page.evaluate(() => !!document.querySelector('input.v4input[placeholder="照着抄一遍"]')),
    '还停在抄写屏，没有被放过去')

  /* ── 3b. 抄错 3 次，出口才出现（证明不会死锁） ── */
  console.log('== 3b. 连抄错 3 次 ==')
  for (let i = 0; i < need; i++) await tapKey('z')
  for (let i = 1; i <= 3; i++) {
    await tapText('抄完了')
    await wait(260)
    const has = /跳过这个词/.test(await page.evaluate(() => document.body.innerText))
    if (i < 3) ok(!has, `第 ${i} 次抄错：还没有「跳过这个词」`)
    else ok(has, `第 ${i} 次抄错：出现「跳过这个词」（出口在，不会死锁）`)
  }
  // 清空重来，腾出位置给第 4 步
  await page.evaluate(() => {
    const b = document.querySelector('.kb-key[aria-label="退格"]')
    for (let i = 0; i < 20; i++) b?.click()
  })
  await wait(300)

  /* ── 4. 抄对 → 下一题 ── */
  console.log('== 4. 抄对往后走 ==')
  const word = await page.evaluate(() => {
    const b = document.querySelector('.v4ans')
    return b ? b.textContent.trim() : ''
  })
  ok(!!word, `从屏上读到正确写法：${word}`)
  for (const ch of word.toLowerCase()) {
    if (/[a-z]/.test(ch)) await tapKey(ch)
  }
  await tapText('抄完了')
  await wait(900)
  const moved = await page.evaluate(() =>
    !document.querySelector('input.v4input[placeholder="照着抄一遍"]'))
  ok(moved, '抄对之后离开了这一屏')
} catch (e) {
  console.log('  [脚本中断]', String(e).slice(0, 300))
  fails.push('脚本中断：' + String(e).slice(0, 120))
} finally {
  await browser.close()
}

console.log('')
if (fails.length) {
  console.log(`❌ ${fails.length} 项未通过：`)
  for (const f of fails) console.log('   · ' + f)
  process.exit(1)
}
console.log('✅ 全部通过')
