/**
 * 本地验收：重教通道（2026-12-07）。
 *
 * 起因是家长那句「他不会的词，不乱敲了咋办」。查出来的是：
 * stay in 错 21/35、such 20/37、freezing 15/25、painting 12/21、die 5/5（一次没对过）。
 * 系统原来只有「考」，没有「教」——同一个词在同一条件下提取失败 20 次，越考越不会。
 *
 * 要验的八件事：
 *  1. 错够多的词今天不出听写，先出一张「这个词还没记住 · 先看清楚」的教学卡
 *  2. 教学卡上摆着完整词形 + 音节 + 中文（这是它唯一被允许泄题的地方）
 *  3. 教学卡不计分、不算必做
 *  4. 点「看好了，遮住打一遍」→ 下一屏词形消失，只剩首字母和字母数
 *  5. 这一屏写着「刚才看过这个词 · 遮住凭记忆打」
 *  6. 打错不记 lapses、不进错词本（S 一个数都不动）
 *  7. 打对/跳过之后 due 被压到明天，rt 记成今天（三天内不再重教）
 *  8. 冷却期内的词不再出教学卡，照常出听写
 *
 * 全程只连本地 vite preview，所有 /api 请求拦截，一个字节都不写线上。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const BASEWORDS = JSON.parse(fs.readFileSync('src/data/basewords.json', 'utf8')).map(x => x.word)
const ALLWORDS = JSON.parse(fs.readFileSync('src/data/words.json', 'utf8')).map(x => x.word)
const wait = ms => new Promise(r => setTimeout(r, ms))

const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

/* ── 北京日 ── */
const bjDay = (d = new Date()) => {
  const t = new Date(d.getTime() + 8 * 3600 * 1000)
  return t.toISOString().slice(0, 10)
}
const addDay = (day, n) => {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const TODAY = bjDay()
const YEST = addDay(TODAY, -1)
const TOMORROW = addDay(TODAY, 1)

/*
 * 造一个「必须重教」的词。
 *
 * 用 such 而不是随机挑一个：线上它真错了 20 次，是这个通道存在的理由。
 * 前提是它得在快照里、且今天的到期池里——都要显式写进去，不然进不了 review 段。
 */
const HARD = 'such'
snap.lastActiveDay = YEST                     // 昨天学过 → 正常档（不是重启档）
snap.wordState = snap.wordState || {}
/*
 * 先把所有教材词补成「学过、几天后到期」，再单独把 such 打成重教候选。
 *
 * 不补的话快照里没状态的词会被当成新词，开场先出一串「新词 · 先记住」的卡，
 * 验重教的那一屏要翻好几页——第一版就是这么跑偏的（读到的是 only if 的新词卡）。
 * 补完 newN=0，第一屏就是 review 段的重教卡。
 */
for (const w of ALLWORDS) {
  if (!snap.wordState[w]) {
    snap.wordState[w] = {
      S: 4, due: addDay(TODAY, 6), lapses: 0, streak: 0, master: 1,
      at: Date.now(), ok: 8, n: 10,
    }
  }
}
snap.wordState[HARD] = {
  S: 1, due: TODAY, lapses: 20, streak: 0, master: 0, at: Date.now(), ok: 5, n: 30,
}
/*
 * 基础词段静音：它们排在最前，5 道拼写会把「第一屏是教学卡」这件事冲掉。
 * master=2 是「已毕业」，basePickOf 直接跳过，这一段就空了。
 * 注意：快照里没有状态的基础词也要补一条——只改「已有的」，没状态的那些
 * 仍然算 fresh，照样会被选中（第一版就是这么漏的：第一屏变成了一道 2 字母的题）。
 */
for (const w of BASEWORDS) {
  snap.wordState[w] = {
    S: 60, due: addDay(TODAY, 30), lapses: 0, streak: 3, master: 2,
    at: Date.now(), ok: 20, n: 20,
  }
}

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
    if (!sessionStorage.getItem('vr-init')) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
      }
      sessionStorage.setItem('vr-init', '1')
    }
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3500)

  /* ── 页面工具 ── */
  const bodyText = () => page.evaluate(() => document.body.innerText)
  const tapText = async (kw) => page.evaluate(k => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes(k) && !x.disabled)
    if (!b) return false
    b.click(); return true
  }, kw)
  const inputLen = () => page.evaluate(() => (document.querySelector('input.v4input')?.value || '').length)
  const tapKey = async (ch) => {
    await page.evaluate(k => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === k)
      if (b) b.click()
    }, ch === ' ' ? '空格' : ch)
    await wait(40)
  }
  const clearKeys = async () => {
    for (let i = 0; i < 30; i++) await tapKey('⌫')
  }
  const pressGo = () => page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => {
      const t = (x.textContent || '').trim()
      return (t === '✓' || t.includes('确定') || t.includes('提交')) && !x.disabled
    })
    if (!b) return 'none'
    b.click(); return 'clicked'
  })
  const stateOf = (w) => page.evaluate(word => {
    try {
      const p = JSON.parse(localStorage.getItem('eng-dict-v1:dev') || '{}')
      return p.wordState?.[word] || null
    } catch { return null }
  }, w)

  /* ── 1. 第一屏就是重教卡 ── */
  console.log('== 1. 教学卡 ==')
  // 开始屏：正常情况下是「▶ 开始」；万一读到了断点就是「▶ 继续」
  if (!(await tapText('▶ 开始'))) await tapText('▶ 继续')
  await wait(1400)
  let t = await bodyText()
  for (let i = 0; i < 8 && !/这个词还没记住/.test(t); i++) {
    await tapText('记住了'); await tapText('下一个'); await tapText('▶ 开始')
    await wait(600)
    t = await bodyText()
  }
  ok(/这个词还没记住/.test(t), '错够多的词先出教学卡（不是听写）')
  const cardWord = await page.evaluate(() => (document.querySelector('.v4word')?.innerText || '').trim())
  ok(cardWord.toLowerCase() === HARD, `卡上摆着完整词形（${cardWord}）—— 这是唯一允许泄题的地方`)
  ok(/遮住打一遍/.test(t), '按钮写着下一步要做什么')
  const syl = await page.evaluate(() => (document.querySelector('.v4syl')?.innerText || '').trim())
  /*
   * such 是单音节词，syllableText 原样返回，所以这里不渲染音节行（见 Today 的条件）。
   * 换成多音节词才会有——这不是漏，是「拆不出来就别摆一行跟上面一模一样的字」。
   */
  ok(syl === '' || /·/.test(syl), `音节行要么不显示、要么真拆开了（${syl || '不显示'}）`)
  const cn = await page.evaluate(() => (document.querySelector('.v4teachcn')?.innerText || '').trim())
  ok(!!cn, `卡上给了中文（${cn}）`)

  await tapText('看好了')
  await wait(900)
  t = await bodyText()
  ok(/刚才看过这个词/.test(t), '下一屏写明「刚才看过 · 遮住凭记忆打」')
  const shown = await page.evaluate(() => (document.querySelector('.v4word')?.innerText || '').trim())
  ok(shown.toLowerCase() !== HARD, '词形已经收起来了（遮住才算数）')
  const hint = await page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
  ok(!!hint && /^[A-Za-z]/.test(hint), `只剩首字母和长度（${hint}）`)

  /* ── 2. 打错不记 lapses / 不动 S ── */
  console.log('== 2. 打错不罚 ==')
  const before = await stateOf(HARD)
  const L = HARD.replace(/[^a-zA-Z]/g, '')
  const need = Math.max(1, L.length - 1)             // 首字母已给
  await clearKeys()
  const wrong = L.slice(0, -1) + (L[L.length - 1] === 'z' ? 'q' : 'z')
  for (const ch of wrong.slice(1)) await tapKey(ch)
  const n1 = await inputLen()
  ok(n1 >= need, `敲够 ${n1} 个（门槛 ${need}）`)
  const go1 = await pressGo()
  ok(go1 === 'clicked', `✓ 可以按（${go1}）`)
  await wait(1200)
  const mid = await stateOf(HARD)
  ok(!!mid && mid.lapses === (before?.lapses || 0), `打错不加 lapses（${before?.lapses} → ${mid?.lapses}）`)
  ok(!!mid && mid.S === (before?.S || 0), `打错不动 S（${before?.S} → ${mid?.S}）`)

  /* ── 3. 走完这一屏，due 压到明天 ── */
  console.log('== 3. 教完压到明天 ==')
  t = await bodyText()
  // 答错会进闭卷回忆关（看 5 秒 → 遮住 → 凭记忆打）；这里直接点出口
  if (/凭记忆写出来|遮住|看 \d+ 秒/.test(t)) {
    await wait(5600)
    for (const ch of L) await tapKey(ch)
    await pressGo()
    await wait(1200)
  }
  // 还没走就找任何能走的按钮
  for (let i = 0; i < 4; i++) {
    const moved = await tapText('下一个') || await tapText('跳过这个词') || await tapText('记住了')
    if (moved) break
    await wait(400)
  }
  await wait(900)
  const after = await stateOf(HARD)
  ok(!!after && after.due === TOMORROW, `教完 due 压到明天（${before?.due} → ${after?.due}）`)
  ok(!!after && after.rt === TODAY, `rt 记成今天（${after?.rt}）—— 三天内不再重教`)

  /* ── 4. 冷却期：不再出教学卡，照常听写 ── */
  console.log('== 4. 冷却期照常考 ==')
  const probe = await page.evaluate(word => {
    /*
     * 直接问排课函数不现实（跑在 bundle 里），这里用最小近似：
     * rt 是今天、lapses 还是 20 —— needsReteach 的冷却条件会拦住它。
     * 判据本身在单测里逐条覆盖，这一条只确认「rt 写进去了」这个前提。
     */
    try {
      const p = JSON.parse(localStorage.getItem('eng-dict-v1:dev') || '{}')
      const s = p.wordState?.[word]
      return { rt: s?.rt || '', lapses: s?.lapses || 0 }
    } catch { return null }
  }, HARD)
  ok(!!probe && probe.rt === TODAY && probe.lapses >= 8,
    `rt=${probe?.rt}、lapses=${probe?.lapses} → 判据会判进冷却（单测逐条覆盖）`)
} catch (e) {
  fails.push('脚本异常：' + (e?.message || e))
  console.log('  [err]', e?.message || e)
} finally {
  await browser.close()
}

console.log('\n' + (fails.length ? '失败 ' + fails.length + ' 项：\n  - ' + fails.join('\n  - ') : '全部通过'))
process.exit(fails.length ? 1 : 0)
