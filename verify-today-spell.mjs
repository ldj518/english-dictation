/**
 * 本地验收：日常场（/today）拼写题的两道关（2026-11-09 立，11-11 改）。
 *
 * 第一关：敲够字母才交得上去。
 *   11-09 当天常规场 7 道拼写题 0 对，`steamed chicken soup` 19 个字母只用 3.9 秒。
 *   前一晚加的门槛只进了 Midterm 和独立 Spell 页，漏了这里——
 *   而这里才是每天真正在用的那一屏。
 *
 * 第二关：答错之后不再「把答案摆在眼前照着抄」，改成看 5 秒 → 遮住 → 凭记忆打。
 *   11-11 的 `brightly` 一晚上考了三遍（4.4s 错 / 10.7s 错 / 35.7s 错），
 *   中间每遍都抄过，第三遍还是错。抄过了不等于记住了。
 *
 * 要验的六件事：
 *  1. 敲 2 个字母时 ✓ 是灰的，按下去页面前进不了
 *  2. 敲够（首字母已给，所以是 len-1）才放行，放行后正常判错
 *  3. 答错先给 5 秒看答案，屏幕上没有键盘、没有「跳过」
 *  4. 到点遮住，出现「遮住了，凭记忆打一遍」+「N 个字母」，答案不在屏上
 *  5. 打错会再看 5 秒；连错 3 次才给「跳过这个词」（出口在，不会死锁）
 *  6. 凭记忆打对 → 离开这一屏（这才是真正的放行条件）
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

/*
 * 「错答」必须是**像在拼**的错答（2026-11-27）。
 *
 * 原来一律硬敲 `zzz`，而新加的乱敲拦截（isMash）把「同一个字母连打三次」
 * 判成「没在拼」，不给判、不给看答案——于是整段流程卡在原地，
 * 脚本报出来的两条失败（读到第二道题的答案 / 遮住了）其实是门槛生效的证据。
 *
 * 换成有元音、不重复的假词：qwert / qwer / qwerty…… 一定不对，但看着像在拼。
 */
const WRONGSEQ = 'qwertyuiopasdfghjkl'
const wrongOf = n => WRONGSEQ.slice(0, Math.max(1, n))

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

  const bodyText = () => page.evaluate(() => document.body.innerText)

  /** 回忆关处于「看答案」阶段时，屏幕上能读到 .v4ans（绿色答案高亮） */
  const readAnswer = () => page.evaluate(() => {
    const b = document.querySelector('.v4ans')
    return b ? b.textContent.trim() : ''
  })

  const hasRecallType = () => page.evaluate(() =>
    !!document.querySelector('input.v4input[placeholder="凭记忆写出来"]'))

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
  const clearKeys = async () => {
    await page.evaluate(() => {
      const b = document.querySelector('.kb-key[aria-label="退格"]')
      for (let i = 0; i < 30; i++) b?.click()
    })
    await wait(150)
  }
  const inputLen = () => page.evaluate(() => {
    const el = document.querySelector('input.v4input[placeholder="在这里拼出来"]')
    return el ? el.value.length : -1
  })

  /** 往前翻到下一道拼写题（跳过预习卡、选项题、结算页的「下一个」） */
  const walkToSpell = async () => {
    for (let i = 0; i < 70; i++) {
      await wait(280)
      if (await isSpell()) return true
      if (await hasRecallType()) return false
      const btns = await btnTexts()
      if (btns.some(t => t.includes('记住了'))) { await tapText('记住了'); continue }
      if (btns.some(t => t.includes('先看意思'))) { await tapText('先看意思'); continue }
      if (btns.some(t => t.includes('下一个'))) { await tapText('下一个'); continue }
      const picked = await page.evaluate(() => {
        const o = document.querySelector('.v4opt:not(.ok):not(.bad)')
        if (!o) return false
        o.click(); return true
      })
      if (picked) { await wait(200); await tapText('确定'); continue }
      if (!(await tapText('继续'))) break
    }
    return false
  }

  /* ── 进答题 ── */
  ok(await tapText('开始'), '点「开始」进入答题')
  await wait(1200)

  ok(await walkToSpell(), '走到了一道拼写题')

  const hint = await page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
  const m = hint.match(/(\d+)\s*个字母/)
  const total = m ? Number(m[1]) : 4
  /*
   * 首字母给没给，得从屏上读，不能假定。
   * 2026-11-21 加了基础词段：3 个字母以内的词（go / do / big）故意不给首字母，
   * 门槛就不是 len-1 而是 len。脚本里写死 -1 会把「2 个字母的题」判成门槛 1，
   * 敲 2 键就放行——测出来的「✓ 是灰的」是假的。
   */
  const given = /^[A-Za-z]/.test(hint)
  const need = Math.max(1, total - (given ? 1 : 0))
  console.log(`     首字母${given ? '已给' : '未给（短词）'}`)
  console.log(`     这题：${hint} → 至少要敲 ${need} 键`)

  /*
   * ── 1. 差一个字母，✓ 必须灰 ──
   *
   * 原来硬敲 2 个字母（因为当时所有题都有首字母，门槛至少 3-1=2）。
   * 现在基础词段有 2 个字母的短词（go / do），门槛正好是 2——
   * 硬敲 2 个就直接达标了，测出来的是假失败。改成按门槛减一。
   */
  console.log(`== 1. 只敲 ${need - 1} 个字母（门槛 ${need}）==`)
  for (let i = 0; i < need - 1; i++) await tapKey('q')
  const len2 = await inputLen()
  ok(len2 === need - 1, `输入框里确实只有 ${need - 1} 个字母（读到 ${len2}）`)
  const goState = await pressGo()
  ok(goState === 'disabled', `✓ 是灰的（按钮状态：${goState}）`)
  await wait(500)
  ok(await isSpell(), '按了没反应，还停在这一屏')
  ok(/还差 \d+ 个字母/.test(await bodyText()), '屏上写清了还差几个字母')

  /* ── 2b. 乱敲不算数：不给判、不给看答案 ── */
  console.log('== 2b. 乱敲一串废字母 ==')
  await clearKeys()
  for (let i = 0; i < need + 2; i++) await tapKey('h')
  await pressGo()
  await wait(600)
  ok(await isSpell(), '还停在这一屏（没有判错）')
  ok(!/正确答案/.test(await bodyText()), '没有把答案摆出来')
  ok(/这不是在拼/.test(await bodyText()), '屏幕上说明了为什么不算')

  /* ── 2. 敲够就放行，放行后正常判错 ── */
  console.log('== 2. 敲够长度 ==')
  await clearKeys()
  for (let i = 0; i < need; i++) await tapKey(wrongOf(need)[i])
  const lenN = await inputLen()
  ok(lenN >= need, `敲到 ${lenN} 个字母（门槛 ${need}）`)
  const goState2 = await pressGo()
  ok(goState2 === 'clicked', `✓ 可以按了（按钮状态：${goState2}）`)
  await wait(700)
  /* ── 3. 答错先看 5 秒答案 ── */
  console.log('== 3. 答错：先看 5 秒答案 ==')
  const t3 = await bodyText()
  ok(/正确答案/.test(t3), '屏幕上给出正确答案')
  ok(/看 \d+ 秒/.test(t3), '写着「看 N 秒，到点会遮住」')
  ok(!(await hasRecallType()), '看答案时没有输入框（键盘收起来了，抄不了）')
  ok(!/跳过这个词/.test(t3), '看答案时没有「跳过这个词」')
  const answer = await readAnswer()
  ok(!!answer, `从屏上读到答案：${answer}`)

  /* ── 4. 到点遮住 ── */
  console.log('== 4. 到点遮住 ==')
  await wait(5800)
  ok(await hasRecallType(), '5 秒后出现「凭记忆写出来」的输入框')
  const t4 = await bodyText()
  ok(/遮住了，凭记忆打一遍/.test(t4), '屏幕上明说「遮住了，凭记忆打一遍」')
  ok(/个字母/.test(t4), '给出了字母数（不给答案）')
  ok((await readAnswer()) === '', '答案已经从屏上撤掉，没有可抄的东西')

  /* ── 5. 连错 3 次才给出口 ── */
  console.log('== 5. 连错 3 次 ==')
  for (let i = 1; i <= 3; i++) {
    await clearKeys()
    for (let k = 0; k < need; k++) await tapKey(wrongOf(need)[k])
    await pressGo()
    await wait(400)
    const has = /跳过这个词/.test(await bodyText())
    if (i < 3) {
      ok(!has, `第 ${i} 次打错：还没有「跳过这个词」`)
      const back = await bodyText()
      ok(/看 \d+ 秒/.test(back) || /正确答案/.test(back), `第 ${i} 次打错：又给 5 秒重新看一遍`)
      await wait(5600)
    } else {
      ok(has, `第 ${i} 次打错：出现「跳过这个词」（出口在，不会死锁）`)
    }
  }
  ok(await tapText('跳过'), '点「跳过」能离开这一屏')
  await wait(900)

  /* ── 6. 再来一道：遮住后打对，才算放行 ── */
  console.log('== 6. 凭记忆打对才放行 ==')
  const got = await walkToSpell()
  if (!got) {
    console.log('     （今天没有第二道拼写题了，这一段跳过）')
  } else {
    const hint2 = await page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
    const n2 = Number((hint2.match(/(\d+)\s*个字母/) || [])[1] || 5)
    // 同上：短词不给首字母，门槛是全长；给了首字母才是 len-1
    const need2 = Math.max(1, n2 - (/^[A-Za-z]/.test(hint2) ? 1 : 0))
    await clearKeys()
    for (let i = 0; i < need2; i++) await tapKey(wrongOf(need2)[i])
    await pressGo()
    await wait(600)
    const ans2 = await readAnswer()
    ok(!!ans2, `读到第二道题的答案：${ans2}`)
    await wait(5800)
    ok(await hasRecallType(), '遮住了，等凭记忆打')
    for (const ch of ans2.toLowerCase()) {
      if (/[a-z]/.test(ch)) await tapKey(ch)
      else if (ch === ' ') await tapKey(' ')
    }
    await pressGo()
    await wait(1000)
    const stillThere = await hasRecallType()
    ok(!stillThere, `打对之后离开了回忆关（${ans2}）`)
  }
  /* ── 7. 连敲三次乱码：记错但不算必做，这一题重排补做，且不给答案 ── */
  console.log('== 7. 连敲三次乱码 ==')
  const got7 = await walkToSpell()
  if (!got7) {
    console.log('     （没有拼写题了，这一段跳过）')
  } else {
    /*
     * 2026-12-06 改的口径（家长定的 A+B）：
     *   第 1 下 挡回去；第 2 下 再挡并打开中文；
     *   第 3 下 记为错、**不算必做**（A），这题以「补做」身份重排一遍（B）——不跳题。
     * 所以要验四件事：不给答案、题没换、必做总数 +1 而已做数没涨、补做屏再乱敲直接第 2 遍。
     */
    const readMust = () => page.evaluate(() => {
      const el = document.querySelectorAll('.v4pv')[2]
      const t = (el && el.textContent) || ''
      const mm = t.match(/(\d+)\s*\/\s*(\d+)/)
      return mm ? { done: Number(mm[1]), total: Number(mm[2]) } : null
    })
    const h7 = await page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
    const n7 = Number((h7.match(/(\d+)\s*个字母/) || [])[1] || 5)
    const must0 = await readMust()
    const mashOnce = async () => {
      await clearKeys()
      for (let i = 0; i < n7 + 1; i++) await tapKey('k')
      await pressGo()
    }

    await mashOnce(); await wait(700)
    ok((await isSpell()) && /这不是在拼/.test(await bodyText()), '第一下：挡回去，并说明「这不是在拼」')

    await mashOnce(); await wait(700)
    const t2 = await bodyText()
    ok((await isSpell()) && /这不是在拼/.test(t2), '第二下：还在原题上挡回去')
    ok(!/点这里看中文/.test(t2), '第二下之后中文已经打开（不然他写不出来）')

    await mashOnce(); await wait(1600)
    const t3 = await bodyText()
    ok(!/正确答案/.test(t3), '三次乱敲也没有摆出答案')
    ok(/这一题重来一遍/.test(t3), '第三次：记错之后这一题重排补做，没有跳过去')
    const h3 = await page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
    ok(h3 === h7, `题面没换，还是同一道（${h7}）`)
    const must1 = await readMust()
    ok(!!must0 && !!must1 && must1.done === must0.done && must1.total === must0.total + 1,
      `乱敲那一条不算必做，补做那条补进来（${must0 ? must0.done + '/' + must0.total : '?'} → ${must1 ? must1.done + '/' + must1.total : '?'}）`)

    await mashOnce(); await wait(1600)
    ok(/这一题重来一遍（第 2 遍）/.test(await bodyText()), '补做那屏再乱敲：直接重排第 2 遍，不白送机会')
  }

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
