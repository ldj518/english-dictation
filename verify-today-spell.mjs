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
 * 「错答」必须是**像在拼**的错答（2026-11-27 / 12-06 两轮）。
 *
 * 第一轮：原来一律硬敲 `zzz`，被「同一个字母连打三次」拦下。
 * 换成 `qwertyuiop…` 之后能过 11-27 的判据，可 12-06 加的「键盘连排」＋
 * 「跟答案重合度 <0.5」又把 `qwer` 和没头没脑的假词判成乱敲了。
 *
 * 现在只能按真题造错答：从刚播过的 mp3 文件名反查这个词（manifest 里 words 是
 * 「词 → words/xxx.mp3」），再改掉一个字母——一定不对，但看着就是在拼。
 * 这样脚本的输入和孩子的真实错答是同一类，判据才验得准。
 */
const MANIFEST = JSON.parse(fs.readFileSync('dist/audio/manifest.json', 'utf8'))
const FILE2WORD = new Map(Object.entries(MANIFEST.words || {}).map(([w, f]) => [f, w]))
const audioReqs = []
const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']
/** 跟 lib/keyGate 的 keyRun 同一套判法：键盘上顺着按了 4 个以上 */
const keyRun = (s) => {
  const t = String(s || '').toLowerCase()
  for (const row of KEY_ROWS) {
    for (let i = 0; i + 3 < row.length; i++) {
      const a = row.slice(i, i + 4)
      if (t.includes(a) || t.includes(a.split('').reverse().join(''))) return true
    }
  }
  return false
}
/** 造一个「像在拼的错答」：改掉一个字母，重合度自然 ≥0.5，也不会有三连/连排 */
const wrongForm = (word, minLen = 1) => {
  const L = String(word || '').replace(/[^a-zA-Z]/g, '')
  const cands = []
  for (let i = L.length - 1; i >= 0; i--) {
    for (const ch of 'aeiostrn') {
      if (ch === L[i]) continue
      const s = L.slice(0, i) + ch + L.slice(i + 1)
      if (s.length >= Math.max(1, minLen)) cands.push(s)
    }
  }
  for (const s of cands) {
    if (!/(.)\1\1/.test(s) && /[aeiouy]/.test(s) && !keyRun(s)) return s
  }
  return L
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
    const u = r.url()
    if (u.includes('/audio/words/') && /\.mp3(\?|$)/.test(u)) audioReqs.push(u)
    if (u.includes('/api/')) {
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

  /**
   * 当前这道拼写题是哪个词。
   *
   * 屏上只有首字母和字母数，拿不到整词；但这一题进来时会自动播真人录音，
   * 请求的路径就是 manifest 里的 words/xxx.mp3。反查出来再按「首字母 + 字母数」
   * 核对一遍，避免把预取里同长度的词认成当前题。
   */
  const wordNow = async (total, given) => {
    const hintTxt = await page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
    const first = given ? (hintTxt.match(/^[A-Za-z]/) || [''])[0].toLowerCase() : ''
    for (let i = audioReqs.length - 1; i >= 0; i--) {
      const k = (audioReqs[i].match(/words\/[^/?#]+\.mp3/) || [])[0]
      const w = k ? FILE2WORD.get(k) : ''
      if (!w) continue
      const L = w.replace(/[^a-zA-Z]/g, '')
      if (L.length !== total) continue
      if (first && L[0].toLowerCase() !== first) continue
      return w
    }
    return ''
  }

  /** 回忆关处于「看答案」阶段时，屏幕上能读到 .v4ans（绿色答案高亮） */
  /*
   * 读「屏上的正确答案」。
   *
   * 2026-12-09 起答错先出一张岔口卡，上面写着「你写成了 ga」——那也是 .v4ans。
   * 直接取第一个的话，读到的是**他自己写的错答**，后面「答案已从屏上撤掉」之类
   * 全会假过（读到的永远非空）。所以按上下文认：只有跟在「正确答案 / 看过了 / 这句是」
   * 后面的那个才算答案。
   */
  const readAnswer = () => page.evaluate(() => {
    for (const b of document.querySelectorAll('.v4ans')) {
      const p = (b.parentElement && b.parentElement.textContent) || ''
      if (/正确答案|看过了|这句是/.test(p)) return b.textContent.trim()
    }
    return ''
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
      /*
       * 2026-12-09 加的三条「清场」：判错之后页面不再直接进回忆关，是先出一张岔口卡。
       * 不清掉就往下走，会停在一道**已经答错过**的题上——第 7 段拿它测乱敲，
       * tries 已经不是 0，isMash 那个分支根本不进，脚本会报「第一下没挡回去」
       * （其实是这一题已经被答错过了）。所以遇到岔口卡 / 回忆关 / 跳过按钮，
       * 一律先走完再继续找下一道干净题。
       */
      if (/差在这，再打一遍/.test(await bodyText())) {
        await tapText('差在这，再打一遍'); await wait(5600); continue
      }
      if (/跳过这个词/.test(await bodyText())) { await tapText('跳过'); await wait(900); continue }
      if (await isSpell()) return true
      if (await hasRecallType()) { await wait(5600); continue }
      const btns = await btnTexts()
      if (btns.some(t => t.includes('记住了'))) { await tapText('记住了'); continue }
      /*
       * 重教卡（2026-12-09）：错够多的词先摆一遍完整词形，按钮是「看好了，遮住打一遍」。
       * 不认这个按钮，脚本会停在教学卡上，后面每一步都读不到 .v4hint——
       * 第 7 段「第一下挡回去」就是这么挂的（页面上根本没有输入框）。
       */
      if (btns.some(t => t.includes('遮住打一遍'))) { await tapText('遮住打一遍'); await wait(400); continue }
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

  /* 反查当前题是哪个词：改一个字母就是「像在拼的错答」 */
  let word1 = ''
  for (let i = 0; i < 12 && !word1; i++) {
    word1 = await wordNow(total, given)
    if (!word1) await wait(250)
  }
  ok(!!word1, `从播放的音频反查到这一题是「${word1 || '?'}」`)
  const wrong1 = wrongForm(word1 || 'apple', need)
  console.log(`     错答用：${wrong1}`)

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
  ok(/先想 \d+ 秒再交/.test(await bodyText()), '③ 挡回之后写明「先 N 秒再交」，不是按了没反应')

  /* ── 2. 敲够就放行，放行后正常判错 ── */
  console.log('== 2. 敲够长度 ==')
  // 2b 刚被挡回来 → ③ 要隔 3 秒才准再交，这里必须等够，否则 pressGo 等于没按
  await wait(3200)
  await clearKeys()
  for (const ch of wrong1) await tapKey(ch)
  const lenN = await inputLen()
  ok(lenN >= need, `敲到 ${lenN} 个字母（门槛 ${need}）`)
  const goState2 = await pressGo()
  ok(goState2 === 'clicked', `✓ 可以按了（按钮状态：${goState2}）`)
  await wait(700)
  /* ── 3a. 答错先给岔口（2026-12-09），点掉它才进闭卷回忆 ── */
  console.log('== 3a. 答错：先给岔口 ==')
  const tDiff = await bodyText()
  ok(/差在这，再打一遍/.test(tDiff), '答错先出岔口卡，不是直接摆答案')
  ok(/你写成了/.test(tDiff), '屏上写明他写成了什么')
  ok(/第 \d+ 个字母/.test(tDiff), '指出从第几个字母开始岔开')
  ok(!/正确答案/.test(tDiff), '岔口卡上不摆整词（摆了他就只剩「看」，没有「比」）')
  ok(!(await hasRecallType()), '这一屏还没有输入框（先看完再打）')
  await tapText('差在这，再打一遍')
  await wait(500)

  /* ── 3b. 然后才是 5 秒答案 ── */
  console.log('== 3b. 点掉岔口：先看 5 秒答案 ==')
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
    for (let k = 0; k < need; k++) await tapKey(wrong1[k] || 'a')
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
    const given2 = /^[A-Za-z]/.test(hint2)
    const need2 = Math.max(1, n2 - (given2 ? 1 : 0))
    // 音频是懒加载的：3 秒（12 × 250ms）等不到就兜底成 apple，后面全歪。给到 10 秒
    let word2 = ''
    for (let i = 0; i < 40 && !word2; i++) {
      word2 = await wordNow(n2, given2)
      if (!word2) await wait(250)
    }
    const wrong2 = wrongForm(word2 || 'apple', need2)
    await clearKeys()
    for (const ch of wrong2) await tapKey(ch)
    await pressGo()
    await wait(600)
    // 答错先出岔口卡，点掉它才看得到答案
    if (/差在这，再打一遍/.test(await bodyText())) {
      await tapText('差在这，再打一遍')
      await wait(500)
    }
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
    /*
     * ③ 每次提交之间要隔 3 秒（block / again 都会上锁），所以这里先等够。
     * 不等的话第二下、第三下会被门槛直接吃掉——脚本会读到「还在原位」然后误报。
     */
    const mashOnce = async (waitGap = true) => {
      if (waitGap) await wait(3300)
      await clearKeys()
      for (let i = 0; i < n7 + 1; i++) await tapKey('k')
      await pressGo()
    }

    await mashOnce(false); await wait(700)
    ok((await isSpell()) && /这不是在拼/.test(await bodyText()), '第一下：挡回去，并说明「这不是在拼」')
    ok(/先想 \d+ 秒再交/.test(await bodyText()), '③ 挡住之后上 3 秒锁，屏上写着还剩几秒')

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

    /* 一直补到 MASH_PEN_MAX：第 3 遍写完还在乱敲 → 记错跳过，并且要坐 15 秒 */
    await mashOnce(); await wait(1600)
    ok(/这一题重来一遍（第 3 遍）/.test(await bodyText()), '补到第 3 遍还有一次机会')
    await mashOnce(); await wait(1200)
    const tSkip = await bodyText()
    ok(!/正确答案/.test(tSkip), '跳过也不给答案（认输可以，换答案不行）')
    ok(/先坐一会儿/.test(tSkip), '② 补满 3 遍还在乱敲：跳过之后整屏冷却')
    const secShown = Number((tSkip.match(/(\d{1,2})\s+先坐一会儿/) || [])[1] || 0)
    ok(secShown > 0 && secShown <= 15, `冷却读数是 ${secShown} 秒（1–15）`)
    // 冷却中敲键盘不推进：换下一题要等到点
    await wait(16000)
    ok(!/先坐一会儿/.test(await bodyText()), '② 15 秒到点自动放行，不用刷新（出口在，不会死锁）')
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
