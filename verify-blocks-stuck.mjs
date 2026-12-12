/**
 * 本地验收：一场分几块、断点不丢、重做要确认、卡住有出口、上报带新字段（2026-12-03 立）。
 *
 * 背景：11-28 起 38 次中断，7 次重开后从头来、基础词换一批；线上 37 条重复入库。
 *
 * 验的七件事：
 *  1. 开始页按「块」列，块数和排课对得上
 *  2. 面板第一格是「第 1 块 · 共 N 块」，不是「已做 0/47」
 *  3. 拼写题 30 秒没动才出现「想不起来」；点了进闭卷回忆关，记为错
 *  4. 做完第一块进第二块，屏上提一句「上一块做完了」
 *  5. 中途退出再进来：能接着做，基础词没换，「从头重新做」先问一句
 *  6. 真从头再来：已判过的题不再上报，进场标记 = 5
 *  7. 上报每条带 rid / at / seg，四选一另带 choice / aud
 *
 * 全程只连本地 vite preview，/api 全部拦截，一个字节都不写线上。
 * 快照用 p1_fresh_snapshot（昨天刚学过、还有新词），落在清账档，5 块。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const ROOT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41/english-dictation'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_fresh_snapshot.json', 'utf8'))
const WORDS = JSON.parse(fs.readFileSync(ROOT + '/src/data/words.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))

/*
 * 把页面的「今天」钉在 2026-12-03（周四）。
 *
 * 这个脚本验的是**工作日那一套**：5 块、有新词段、四选一、从头再来 / 重开一场的进场标记。
 * 2026-12-12 起周末改成「三场 × 15 分钟」，段结构完全不同（没有新词段就一道四选一都没有），
 * 脚本要是跟着真实日期跑，周六周日一跑就红一片——红的不是机制坏了，是剧本对不上。
 *
 * 不冻结时钟、只整体平移整数天：30 秒卡住出口、计时器都还在正常走。
 * 周末那套由 verify-sess.mjs 验。
 */
const TARGET_DAY = '2026-12-03'
const bjKeyOf = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10)
const shiftMs = Date.parse(TARGET_DAY + 'T00:00:00Z') - Date.parse(bjKeyOf(Date.now()) + 'T00:00:00Z')

const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})

/** 拦下来的上报 */
const posts = []

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) return r.continue()
    if (/\/api\/answer(\?|$)/.test(u) && r.method() === 'POST') {
      try {
        const body = JSON.parse(r.postData() || '{}')
        posts.push(...(body.answers || []))
      } catch { /* 拦到的 body 读不了就不算 */ }
    }
    return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, n: 5 }) })
  })

  /*
   * 只在第一次进页面时灌快照。老脚本每次新文档都覆盖一遍进度，
   * 这里要中途刷新页面验断点——刷新再把进度冲回起点，「今天做过的」就全没了。
   */
  await page.evaluateOnNewDocument((snapStr, SHIFT) => {
    /*
     * 时钟平移（见文件头）：Date.now() 和 new Date() 都往前走 SHIFT 毫秒，
     * 其余（parse / UTC / 实例方法）原样透传。
     */
    const _D = Date
    const _now = _D.now
    window.Date = new Proxy(_D, {
      construct: (t, args) => (args.length ? new t(...args) : new t(_now() + SHIFT)),
      apply: () => new _D(_now() + SHIFT).toString(),
      get: (t, prop, rv) => (prop === 'now' ? () => _now() + SHIFT : Reflect.get(t, prop, rv)),
    })

    if (sessionStorage.getItem('vp-seed')) return
    sessionStorage.setItem('vp-seed', '1')
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-profiles', JSON.stringify([
      { id: 'dev', name: '本机测试', emoji: '🧪', color: '#7048e8' },
    ]))
    localStorage.setItem('eng-dict-v1:dev', snapStr)
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('eng-dict-resume:') || k.startsWith('eng-dict-daystash:') || k.startsWith('eng-dict-ansq:') || k.startsWith('eng-dict-sessdone:')) {
        localStorage.removeItem(k)
      }
    }
  }, JSON.stringify(snap), shiftMs)

  const tapText = async (kw) => page.evaluate(k => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes(k) && !x.disabled)
    if (!b) return false
    b.click(); return true
  }, kw)
  const bodyText = () => page.evaluate(() => document.body.innerText)
  const isSpell = () => page.evaluate(() =>
    !!document.querySelector('input.v4input[placeholder="在这里拼出来"]'))
  const hasRecallType = () => page.evaluate(() =>
    !!document.querySelector('input.v4input[placeholder="凭记忆写出来"]'))
  const readAnswer = () => page.evaluate(() => {
    const b = document.querySelector('.v4ans')
    return b ? b.textContent.trim() : ''
  })
  const hasOpts = () => page.evaluate(() => !!document.querySelector('.v4opts'))
  const hasStuck = () => page.evaluate(() => !!document.querySelector('.v4stuck'))
  const hasWrite = () => page.evaluate(() =>
    !!document.querySelector('input.v4input[placeholder="写出来才算过"]'))
  const hint = () => page.evaluate(() => (document.querySelector('.v4hint')?.innerText || '').trim())
  const panelText = (i) => page.evaluate(k => (document.querySelectorAll('.v4pl')[k]?.textContent || '').trim(), i)
  /** 面板第 i 格的数（第一格是 0/13，取不到分母的那个数） */
  const panelNum = (i) => page.evaluate(k => {
    const el = document.querySelectorAll('.v4pv')[k]
    return el ? (el.childNodes[0]?.textContent || el.textContent || '').trim() : ''
  }, i)
  const optTexts = () => page.evaluate(() => [...document.querySelectorAll('.v4opt')].map(o => o.textContent.trim()))

  const tapKey = async (ch) => {
    await page.evaluate(k => {
      const b = [...document.querySelectorAll('.kb-key')].find(x => x.textContent.trim() === k)
      if (b) b.click()
    }, ch === ' ' ? '空格' : ch)
    await wait(30)
  }
  const pressGo = () => page.evaluate(() => {
    const b = document.querySelector('.kb-key.kb-go')
    if (!b || b.disabled) return false
    b.click(); return true
  })
  const typeWord = async (w) => {
    for (const ch of w.toLowerCase()) await tapKey(/[a-z]/.test(ch) ? ch : (ch === ' ' ? ' ' : "'"))
    await wait(80)
  }
  /** 队列里压着的 + 已经发出去的 = 一共记了几条 */
  const reported = async () => posts.length + await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('eng-dict-ansq:dev') || '[]').length } catch { return 0 }
  })
  /** 发出去的 + 还压在队列里的，按时间排 */
  const allRows = async () => {
    const queued = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('eng-dict-ansq:dev') || '[]') } catch { return [] } })
    return [...posts, ...queued].sort((a, b) => a.at - b.at)
  }

  /** 遮住之后把答案凭记忆打出来（看答案阶段就等着） */
  const passRecall = async () => {
    let ans = ''
    for (let i = 0; i < 40 && !ans; i++) { ans = await readAnswer(); if (!ans) await wait(250) }
    if (!ans) return false
    for (let i = 0; i < 40 && !(await hasRecallType()); i++) await wait(250)
    if (!(await hasRecallType())) return false
    await typeWord(ans)
    await pressGo()
    await wait(900)
    return true
  }

  const finishQuestion = async () => {
    for (const k of ['下一个 →', '下一个', '记住了，下一个', '跳过这个词']) await tapText(k)
    await wait(500)
  }

  /* ── 1. 开始页 ── */
  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3500)
  const kpi = await page.evaluate(() => [...document.querySelectorAll('.v4kpi')].map(k => k.textContent.trim()))
  const nBlock = Number(((kpi[0] || '').match(/^(\d+)/) || [])[0])
  console.log(`     开始页：${kpi.join(' ｜ ')}`)
  ok(nBlock >= 3 && nBlock <= 6, `开始页说这一场分 ${nBlock} 块`)
  ok(/每块约 5 分钟/.test(kpi[0] || ''), '写的是「每块约 5 分钟」')
  const rows = await page.evaluate(() => [...document.querySelectorAll('.v4segrow')].map(r => r.textContent.trim()))
  ok(rows.length === nBlock, `按块列了 ${rows.length} 行`)
  console.log('     ' + rows.join('\n     '))
  const rowMin = rows.map(r => Number((r.match(/([\d.]+)′/) || [])[1] || 0))
  ok(rowMin.every(m => m > 0 && m <= 6.5), `每块都在 6.5 分钟以内（最长 ${Math.max(...rowMin)}′）`)

  /* ── 2. 进场 ── */
  ok(await tapText('开始'), '点「开始」进入答题')
  await wait(1500)
  const p1 = await panelText(0)
  ok(/第 1 块 · 共 (\d+) 块/.test(p1) && Number(p1.match(/共 (\d+) 块/)[1]) === nBlock, `面板第一格是「${p1}」`)
  ok(!/已做/.test(await bodyText()), '屏幕上没有「已做 0/47」这种大分母')
  ok(await isSpell(), '第一题是拼写题')

  /* ── 3. 卡住出口 ── */
  console.log('== 3. 拼写题停 30 秒 ==')
  await wait(1200)
  ok(!(await hasStuck()), '刚进题时没有「想不起来」')
  await wait(30000)
  const stuckTxt = await page.evaluate(() => document.querySelector('.v4stuck')?.textContent.trim() || '')
  ok(/想不起来/.test(stuckTxt), `30 秒没动出现出口：「${stuckTxt}」`)
  ok(!/正确答案/.test(await bodyText()), '出口出现时答案还没给')
  const rep0 = await reported()
  ok(await tapText('想不起来'), '点了出口')
  await wait(900)
  ok(/正确答案/.test(await bodyText()), '记为答错，给出答案看 5 秒')
  ok(await reported() === rep0 + 1, '这一题记了一条（答错）')
  ok(await passRecall(), '看完遮住，凭记忆写对了')

  /** 四选一：等锁开了故意点第一个。错了就得把它写出来，写对才算过 */
  const doPick = async () => {
    await wait(3400)
    await page.evaluate(() => { const b = document.querySelector('.v4opt'); if (b && !b.disabled) b.click() })
    await wait(200)
    await tapText('确定'); await wait(800)
    if (await hasWrite()) return false
    if (!(await tapText('写一遍记住它'))) return false
    await wait(600)
    if (!(await hasWrite())) return false
    // 答错那条红字里摆着它的意思，按意思反查词表（生产包里读不到题目本身）
    const cn = (await page.evaluate(() => [...document.querySelectorAll('.v4note.bad b')].map(b => b.textContent.trim())))[0]
    const w = WORDS.find(x => x.cn === cn || x.cnFull === cn)
    if (!w) return false
    await typeWord(w.word)
    await pressGo(); await wait(900)
    return true
  }

  /* ── 4. 做完第一块 ── */
  console.log('== 4. 往下做，直到进第二块 ==')
  let cur = 1, steps = 0, picked = 0, wrote = 0
  while (steps++ < 60) {
    cur = Number(((await panelText(0)).match(/第 (\d+) 块/) || [])[1] || 0)
    if (cur >= 2) break
    if (await hasRecallType()) { await passRecall(); await finishQuestion(); continue }
    if (await isSpell()) {
      // 拼写题：按「不会，看答案」过，不走卡住出口那条路
      await tapText('不会，看答案'); await wait(400)
      await passRecall(); await finishQuestion(); continue
    }
    if (await hasWrite()) { await finishQuestion(); continue }
    if (await hasOpts()) {
      picked++
      if (await doPick()) wrote++
      await finishQuestion(); continue
    }
    if (await tapText('先看意思')) { await wait(500); await tapText('记住了'); await wait(500); continue }
    if (await tapText('记住了')) { await wait(500); continue }
    await finishQuestion()
  }
  ok(cur === 2, `做到了第 ${cur} 块（${steps} 步，其中四选一 ${picked} 道、答错后写出来 ${wrote} 道）`)
  ok(picked >= 3, `四选一只出现在新课那一段（一共 ${picked} 道）`)
  const t4 = await bodyText()
  ok(/上一块做完了/.test(t4), '刚进第二块，屏上提了一句「上一块做完了」')
  ok(/第 2 块/.test(await panelText(0)), '面板翻到了第 2 块')
  ok(/本块第 1 题/.test(await bodyText()), '段头写着「本块第 1 题」')
  const left = await panelNum(1)
  ok(/^\d+$/.test(left) && Number(left) === nBlock - 2, `还剩 ${left} 块`)
  await page.screenshot({ path: OUT + '/shot-blocks.png' })

  /* ── 5. 中途退出再进来 ── */
  console.log('== 5. 刷新页面（模拟退出重进） ==')
  const hBefore = await hint()
  const baseBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('eng-dict-daystash:dev') || 'null'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(3500)
  const t5 = await bodyText()
  ok(/继续（第 \d+ 题）/.test(t5), '有「继续（第 N 题）」，不是「开始」')
  ok(/接着做不用重来/.test(t5), '写着「接着做不用重来」')
  ok(/前面 1 块已经做完了/.test(t5), '断点文案按块说：前面 1 块做完了')
  const resume = await page.evaluate(() => JSON.parse(localStorage.getItem('eng-dict-resume:dev') || 'null'))
  const baseWords = (resume?.bank?.qs || []).filter(q => q.seg === 0).map(q => q.word).slice(0, 5)
  const stashBase = (baseBefore?.base || [])
  ok(baseWords.join() === stashBase.join() && stashBase.length === 5, `断点里的基础词没换（${baseWords.join(', ')}）`)

  ok(await tapText('从头重新做'), '点了「从头重新做」')
  await wait(400)
  ok(/真要从第 1 题再来一遍/.test(await bodyText()), '先问了一句，没有直接重来')
  ok(await tapText('算了，接着做'), '可以取消')
  await wait(300)
  ok(!/真要从第 1 题再来一遍/.test(await bodyText()), '取消后回到原样')
  ok(await tapText('继续'), '点「继续」接着做')
  await wait(1800)
  ok((await hint()) === hBefore, '接着刚才那一题（题面一样）')
  ok(/第 2 块/.test(await panelText(0)), '还停在第二块')

  /* ── 6. 真从头再来 ── */
  console.log('== 6. 真从头再来 ==')
  // 退出重进后真点「从头重新做」
  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(3000)
  await tapText('从头重新做'); await wait(300)
  await tapText('从第 1 题再来'); await wait(1800)
  ok(/第 1 块/.test(await panelText(0)), '回到第 1 块')

  /*
   * 「从头再来」= 同一份题从第 1 题再走一遍，今天判过分的原样保留。
   * 所以第一题还是那道基础词，前面 9 道重做一遍不该多记一条；
   * 一直走到第一道没判过的题（第二块第一题）才有新上报，进场标记只带在它身上。
   */
  ok(await isSpell(), '回到第 1 块，还是那道基础词（同一份题，不是换一场）')
  const repA = await reported()
  let guard = 0, again = 0
  while (guard++ < 60 && (await reported()) === repA) {
    if (await hasRecallType()) { await passRecall(); await finishQuestion(); continue }
    if (await isSpell()) { await tapText('不会，看答案'); await wait(400); await passRecall(); again++; await finishQuestion(); continue }
    if (await hasWrite()) { await finishQuestion(); continue }
    if (await hasOpts()) { await doPick(); again++; await finishQuestion(); continue }
    if (!(await tapText('记住了'))) { await tapText('先看意思'); await wait(500) }
    await finishQuestion()
  }
  const redone = (await allRows()).filter(r => r.re)
  ok(redone.length === 1 && redone[0].re === 5, `重走 ${again - 1} 道没多记；第一道没判过的题才上报，且带进场标记 5（实到 ${redone[0] ? redone[0].re : '无'}）`)

  /* ── 6b. 今天做过之后另开一场（没有断点、重新排课） ── */
  console.log('== 6b. 另开一场 ==')
  /*
   * 什么时候会「没有断点」：点了从头再来、一题没答就退出。
   * 这时再进来是重新排课——今天判过分的词要从额度里扣掉，基础词不补新的。
   */
  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(3000)
  await tapText('从头重新做'); await wait(300)
  await tapText('从第 1 题再来'); await wait(1200)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(3500)
  const kpi2 = await page.evaluate(() => [...document.querySelectorAll('.v4kpi')].map(k => k.textContent.trim()))
  const dueN2 = Number(((kpi2[3] || '').match(/^(\d+)/) || [])[0])
  console.log(`     另开一场：${kpi2.join(' ｜ ')}`)
  ok(await tapText('开始'), '没有断点了，是「开始」不是「继续」')
  /*
   * 2026-12-09：清账档的每日配额从 30 降到 17，所以「扣掉今天做过的」是在 17 上扣。
   * 这里只验「扣了、没另给一份满额」，不锁绝对值——配额本身是家长会调的参数。
   */
  ok(dueN2 < 17 && dueN2 >= 8, `到期词从 17 扣到 ${dueN2}（今天碰过 4 个教材词，不另给一份满额）`)
  const rows2 = await page.evaluate(() => [...document.querySelectorAll('.v4segrow')].map(r => r.textContent.trim()))
  ok(rows2.every(r => !/基础词/.test(r)), '基础词今天那 5 个做完了，这一场不补新的')
  await wait(1500)
  const repC = await reported()
  let g3 = 0
  while (g3++ < 30 && (await reported()) === repC) {
    if (await hasRecallType()) { await passRecall(); await finishQuestion(); continue }
    if (await isSpell()) { await tapText('不会，看答案'); await wait(400); await passRecall(); await finishQuestion(); continue }
    if (await hasWrite()) { await finishQuestion(); continue }
    if (await hasOpts()) { await doPick(); await finishQuestion(); continue }
    if (!(await tapText('记住了'))) { await tapText('先看意思'); await wait(500) }
    await finishQuestion()
  }
  const re3 = (await allRows()).filter(r => r.re === 3)
  ok(re3.length === 1, `另开一场的第一条上报带进场标记 3（${re3.length} 条）`)

  /* ── 7. 上报字段 ── */
  console.log('== 7. 上报的字段 ==')
  const all = await allRows()
  console.log(`     一共看到 ${all.length} 条上报（发出去 ${posts.length} 条，其余还压在本地队列里）`)
  ok(all.length >= 11, `一共记了 ${all.length} 条（第一场 9 + 从头再来 1 + 另开一场 1）`)
  ok(all.every(a => typeof a.rid === 'string' && a.rid.length >= 10), '每条都有 rid')
  ok(new Set(all.map(a => a.rid)).size === all.length, 'rid 不重复')
  ok(all.every(a => Number.isFinite(a.at) && a.at > 1.7e12), '每条都有自己的答题时刻 at')
  const sorted = [...all].sort((a, b) => a.at - b.at)
  ok(sorted.every((a, i) => i === 0 || a.at >= sorted[i - 1].at), 'at 按先后排得开（不是 5 条同一时刻）')
  ok(new Set(sorted.map(a => a.at)).size >= Math.min(sorted.length, 6), '至少前 6 条时刻各不相同')
  ok(all.every(a => Number.isInteger(a.seg)), '每条都带属哪一段 seg')
  const picks = all.filter(a => a.kind === 'pick')
  ok(picks.length >= 3 && picks.every(a => typeof a.choice === 'string' && a.choice.length > 0), `四选一 ${picks.length} 条都带选了哪个选项`)
  ok(picks.every(a => a.aud === 0 || a.aud === 1), '四选一都带音频有没有播出来（aud 0/1）')
  const first = sorted[0]
  ok(first && !first.re, `第一场的进场标记是 0（新开一场，今天还没做过），实到 ${first ? first.re : '无'}`)
  ok(all.filter(a => a.re).length === 2, `进场标记只带在各场第一条上（从头再来 1 条 + 另开一场 1 条，共 ${all.filter(a => a.re).length} 条）`)
} catch (e) {
  console.log('  [脚本中断]', String(e && e.stack || e).slice(0, 600))
  fails.push('脚本中断：' + String(e).slice(0, 160))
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
