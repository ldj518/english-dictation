/**
 * 验收：/paper/u6.html（Unit 6 周末听写练习，2026-12-19 第三版：孩子端/家长端分离）。
 *
 * 验八件事：
 *  1. 孩子端默认：只有「听音写词 / 看中文写词」两个页签；练习纸/词表点读/拍照判题/答案都隐藏
 *  2. 家长入口：右上角「家长 ›」→ 必须先输解锁码（输错不放行、输对才显示 6 个页签并进练习纸）；
 *     「← 孩子端」锁回去后答案/判题结果清空
 *  3. 乱序 + 先抄后听：抄写纸 3 页（54 词，英文抄 2 遍、中文抄 1 遍）、听写纸 1 页
 *     （只有题号 + 四线格，不出英文/中文）、看中文写词纸 2 页、句子填空 2 页；
 *     分步打印页数（copy=3 / listen=1 / zh=2 / fill=2 / all=8）
 *  4. 听音写词：点开始真拉 mp3，屏幕只出题号不出英文
 *  5. 看中文写词：出中文、题号对得上，不露英文
 *  6. 答案门禁：解锁后答案才渲染 54 词 + 填空答案；只打印答案 = 1 页
 *  7. 拍照判题：选图 → POST /api/paper-grade（54 题、题号与页面对齐）→
 *     出得分/工整分/逐题对错/罚写清单（mock 模型返回）；未配置 key 有 503 提示
 *  8. 锁回孩子端：页签回到 2 个、答案/判题全部清空
 *
 * 本地跑：npx vite preview --port 4173，然后 node verify-paper-u6.mjs
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))
const PIN = '123456'

const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
})

const audioReqs = []
let gradeBodies = []
let gradeOffline = false

async function pdfPages(page, part, name) {
  await page.evaluate(p => { document.body.className = 'printing print-' + p }, part)
  const path = OUT + '/_shots/' + name
  await page.pdf({ path, format: 'A4', printBackground: false })
  await page.evaluate(() => { document.body.className = '' })
  const buf = fs.readFileSync(path)
  return (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
}

const visibleTabs = page => page.evaluate(() =>
  [...document.querySelectorAll('nav button')].filter(b => b.offsetParent !== null).map(b => b.dataset.t))

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 900, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 200)))
  page.on('request', r => { if (r.url().includes('/audio/')) audioReqs.push(r.url()) })
  await page.setRequestInterception(true)
  page.on('request', req => {
    const u = req.url()
    if (u.includes('/api/parent-pin')) {
      let pin = ''
      try { pin = JSON.parse(req.postData() || '{}').pin || '' } catch { /* ignore */ }
      const yes = pin === PIN
      req.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(yes ? { ok: true, unlocked: true } : { ok: false, error: '密码不对，还能试 2 次' }),
      })
      return
    }
    if (u.includes('/api/paper-grade')) {
      let body = {}
      try { body = JSON.parse(req.postData() || '{}') } catch { /* ignore */ }
      gradeBodies.push(body)
      if (gradeOffline) {
        req.respond({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: '判题模型还没开通（服务器没配 VISION_API_KEY），先人工对照答案批改' }) })
        return
      }
      const items = (body.items || []).map((it, i) => {
        if (i === 1) return { no: it.no, word: it.word, got: 'zzz', ok: false, legible: true, neat: 50, penalty: 7, reason: '写错，字迹不工整加罚 2 遍' }
        if (i === 2) return { no: it.no, word: it.word, got: '?', ok: false, legible: false, neat: 40, penalty: 8, reason: '看不清，按错算，字迹不工整加罚 2 遍' }
        return { no: it.no, word: it.word, got: it.word, ok: true, legible: true, neat: 64, penalty: 0, reason: '' }
      })
      const rightN = items.filter(x => x.ok).length
      const penalties = items.filter(x => x.penalty > 0).map(x => ({ no: x.no, word: x.word, got: x.got, times: x.penalty, reason: x.reason }))
      req.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          ok: true, total: items.length, rightN, score: Math.round((rightN / items.length) * 100),
          neatScore: 64, neatLow: true, items, penalties,
          penaltyTotal: penalties.reduce((a, p) => a + p.times, 0),
          saved: true, savedN: 2, nextDue: '2026-12-20', snapshot: true,
        }),
      })
      return
    }
    req.continue()
  })

  // 同设备本机进度：判完要把错词写回这个 localStorage（SPA 读它排课）
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('eng-dict-active-profile', 'p1')
    localStorage.setItem('eng-dict-profiles', JSON.stringify([{ id: 'p1', name: '测试', emoji: '🦁', color: '#e8590c' }]))
    localStorage.setItem('eng-dict-v1:p1', JSON.stringify({
      wordState: { keepme: { S: 12, due: '2026-12-01', lapses: 2, streak: 1, master: 1, at: 1, ok: 3, n: 5 } },
      spellMiss: {},
      settings: {},
    }))
  })
  await page.goto(BASE + '/paper/u6.html', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await wait(1000)

  /* 1. 孩子端默认：只有听写/播放 */
  const totalTabs = await page.evaluate(() => document.querySelectorAll('nav button').length)
  ok(totalTabs === 6, `共 6 个页签（实到 ${totalTabs}）`)
  const vis0 = await visibleTabs(page)
  ok(vis0.length === 3 && vis0.includes('listen') && vis0.includes('zh') && vis0.includes('grade'), `孩子端看到 3 个页签：${vis0.join('/')}`)
  const kid0 = await page.evaluate(() => ({
    paperDisplay: getComputedStyle(document.getElementById('paper')).display,
    active: (document.querySelector('nav button.on') || {}).dataset?.t,
    entry: !document.getElementById('parentEntry').hidden,
    lockHidden: document.getElementById('parentLock').hidden,
    hasPaperBtn: [...document.querySelectorAll('nav button')].some(b => b.dataset.t === 'paper' && b.offsetParent !== null),
  }))
  ok(kid0.paperDisplay === 'none' && kid0.active === 'listen', '孩子端默认停在听音写词，练习纸不可见')
  ok(kid0.entry && kid0.lockHidden && !kid0.hasPaperBtn, '右上角只有「家长 ›」入口，看不到锁定按钮/打印页签')

  /* 孩子端可以直接进「拍照判题」（不用家长码） */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'grade').click())
  await wait(200)
  const kidGrade = await page.evaluate(() => ({
    on: [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'grade').classList.contains('on'),
    modal: !document.getElementById('pinModal').hidden,
    section: document.getElementById('grade').offsetParent !== null,
  }))
  ok(kidGrade.on && kidGrade.section && !kidGrade.modal, '孩子端点「拍照判题」直接可用，不弹家长码')
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'listen').click())
  await wait(150)

  const DATA = await page.evaluate(() => window.__U6)
  const items = DATA.items
  ok(items.length === 54, `乱序词表 54 个（实到 ${items.length}）`)
  const words = items.map(x => x.w)
  const sorted = [...words].sort((a, b) => a.localeCompare(b))
  ok(words.join('|') !== sorted.join('|'), '词序不是字母序（已乱序）')
  const w0 = words[0], c0 = items[0].cn, c1 = items[1].cn

  /* 3. 练习纸结构（DOM 里能查，孩子端看不到） */
  const sh = await page.evaluate(() => ({
    copy: [...document.querySelectorAll('#paper .sheet[data-sheet="copy"]')].map(s => s.querySelectorAll('.cp').length),
    copyFirstSpans: [...document.querySelectorAll('#paper .sheet[data-sheet="copy"] .cp')].slice(0, 1).map(cp =>
      [...cp.querySelectorAll('.cpl')].map(l => ({ label: l.querySelector('em').textContent, spans: l.querySelectorAll('span').length }))),
    listen: [...document.querySelectorAll('#paper .sheet[data-sheet="listen"]')].map(s => s.querySelectorAll('.it').length),
    zh: [...document.querySelectorAll('#paper .sheet[data-sheet="zh"]')].map(s => s.querySelectorAll('.zi').length),
    fill: [...document.querySelectorAll('#paper .sheet[data-sheet="fill"]')].map(s => s.querySelectorAll('.fill').length),
    g4: document.querySelectorAll('#paper .g4').length,
    total: document.querySelectorAll('#paper .sheet').length,
    notice: (document.querySelector('.notice') || {}).innerText || '',
  }))
  ok(sh.total === 9, `练习纸共 9 张（实到 ${sh.total}）`)
  ok(sh.copy.length === 4 && sh.copy.join('/') === '14/14/14/12', `抄写纸 4 张、14/14/14/12 词（${sh.copy.join('/')}）`)
  const cpl = sh.copyFirstSpans[0] || []
  ok(cpl.length === 2 && cpl[0].label === '英×3' && cpl[0].spans === 3 && cpl[1].label === '中×2' && cpl[1].spans === 2, `抄写纸每词：英×3 + 中×2（${cpl.map(x => x.label + ':' + x.spans).join(' ')}）`)
  ok(sh.listen.length === 1 && sh.listen[0] === 54, `听写纸 1 张、54 题（${sh.listen.join('/')}）`)
  ok(sh.zh.length === 2 && sh.zh[0] === 27 && sh.zh[1] === 27, `看中文写词 2 张、27+27（${sh.zh.join('/')}）`)
  ok(sh.fill.length === 2 && sh.fill[0] === 12 && sh.fill[1] === 11, `句子填空 12+11（${sh.fill.join('/')}）`)
  ok(sh.g4 === 108, `四线格 54+54=108 行（实到 ${sh.g4}）`)
  ok(/写字要求/.test(sh.notice) && /罚写 6 遍/.test(sh.notice) && /加罚 2 遍/.test(sh.notice), `页面顶部醒目写了字迹要求：${sh.notice.slice(0, 40)}…`)

  const sheetText = await page.evaluate(() => {
    const g = k => [...document.querySelectorAll(`#paper .sheet[data-sheet="${k}"]`)].map(s => s.textContent).join('\n')
    return { copy: g('copy'), listen: g('listen'), zh: g('zh'), fill: g('fill') }
  })
  ok(sheetText.copy.includes(w0) && sheetText.copy.includes(c0), '抄写纸有英文 + 中文')
  ok(sheetText.copy.includes('英×3') && sheetText.copy.includes('中×2'), '抄写纸标了英×3 / 中×2')
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  ok(!new RegExp('\\b' + esc(w0) + '\\b', 'i').test(sheetText.listen), `听写纸不出现英文（${w0} 不在）`)
  ok(!new RegExp('\\b' + esc(w0) + '\\b', 'i').test(sheetText.zh), `看中文写词纸不出现英文（${w0} 不在）`)
  ok(sheetText.zh.includes(c0), '看中文写词纸有中文')
  ok(!sheetText.fill.includes('Sorry, I have to clean the bathroom now'), '填空纸没有把完整答案印出来')
  ok(sheetText.fill.includes('Sorry, I have to clean the'), '填空句在纸上')
  ok(/书写要求/.test(sheetText.listen) && /罚写 6 遍/.test(sheetText.listen) && /加罚 2 遍/.test(sheetText.listen), '听写纸印了醒目书写要求（5/6 遍 + 3/2 遍加罚）')

  /* 分步打印页数 */
  const pCopy = await pdfPages(page, 'copy', 'paper-u6-copy.pdf')
  const pListen = await pdfPages(page, 'listen', 'paper-u6-listen-sheet.pdf')
  const pZh = await pdfPages(page, 'zh', 'paper-u6-zh-sheet.pdf')
  const pFill = await pdfPages(page, 'fill', 'paper-u6-fill.pdf')
  const pAll = await pdfPages(page, 'all', 'paper-u6-all.pdf')
  ok(pCopy === 4, `只打印抄写纸 = 4 页（实到 ${pCopy}）`)
  ok(pListen === 1, `只打印听写纸 = 1 页（实到 ${pListen}）`)
  ok(pZh === 2, `只打印看中文写词纸 = 2 页（实到 ${pZh}）`)
  ok(pFill === 2, `只打印句子填空 = 2 页（实到 ${pFill}）`)
  ok(pAll === 9, `全部 = 9 页（实到 ${pAll}）`)

  /* 2. 家长入口门禁 */
  await page.click('#parentEntry')
  await wait(250)
  const modal1 = await page.evaluate(() => ({
    open: !document.getElementById('pinModal').hidden,
    title: document.getElementById('pinTitle').textContent,
  }))
  ok(modal1.open && /家长入口/.test(modal1.title), '点「家长 ›」先弹解锁框')
  const vis1 = await visibleTabs(page)
  ok(vis1.length === 3, '没输码时仍只有孩子端 3 个页签')

  // 输错
  await page.type('#pinInput', '000000')
  await page.click('#pinOk')
  await wait(350)
  const wrong = await page.evaluate(() => ({
    msg: document.getElementById('pinMsg').textContent,
    open: !document.getElementById('pinModal').hidden,
    paperVisible: document.getElementById('paper').offsetParent !== null,
  }))
  ok(wrong.open && /密码不对/.test(wrong.msg), `输错提示且不放行：${wrong.msg}`)
  ok(!wrong.paperVisible, '输错后练习纸仍不可见')

  // 输对
  await page.click('#pinInput', { clickCount: 3 })
  await page.type('#pinInput', PIN)
  await page.click('#pinOk')
  await wait(400)
  const vis2 = await visibleTabs(page)
  ok(vis2.length === 6, `输对后显示 6 个页签：${vis2.join('/')}`)
  const parent0 = await page.evaluate(() => ({
    open: !document.getElementById('pinModal').hidden,
    active: (document.querySelector('nav button.on') || {}).dataset?.t,
    paperVisible: document.getElementById('paper').offsetParent !== null,
    entryHidden: document.getElementById('parentEntry').hidden,
    lockShown: !document.getElementById('parentLock').hidden,
  }))
  ok(!parent0.open && parent0.active === 'paper' && parent0.paperVisible, '输对后进家长模式并切到练习纸')
  ok(parent0.entryHidden && parent0.lockShown, '家长模式显示「← 孩子端」锁定按钮')
  await page.screenshot({ path: OUT + '/_shots/paper-u6-paper.png' })

  /* 6. 答案：家长模式才渲染 */
  const keyLocked = await page.evaluate(() => document.querySelectorAll('#key .kw').length)
  ok(keyLocked === 0, '没点答案页签时 #key 里没有内容')
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'key').click())
  await wait(300)
  const unlocked = await page.evaluate(() => ({
    on: [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'key').classList.contains('on'),
    kw: document.querySelectorAll('#key .kw').length,
    text: document.getElementById('key').innerText,
  }))
  ok(unlocked.on, '能切到答案页签')
  ok(unlocked.kw === 54, `答案渲染 54 词（实到 ${unlocked.kw}）`)
  ok(unlocked.text.includes(w0) && unlocked.text.includes('Sorry, I have to clean the bathroom now.'), '答案有词 + 完整填空句')
  const pKey = await (async () => {
    await page.evaluate(() => { document.body.className = 'printing print-key' })
    const path = OUT + '/_shots/paper-u6-key.pdf'
    await page.pdf({ path, format: 'A4', printBackground: false })
    await page.evaluate(() => { document.body.className = '' })
    const buf = fs.readFileSync(path)
    return (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  })()
  ok(pKey === 1, `只打印答案 = 1 页（实到 ${pKey}）`)
  await page.screenshot({ path: OUT + '/_shots/paper-u6-key.png' })

  /* 5. 看中文写词 */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'zh').click())
  await wait(200)
  const z1 = await page.evaluate(() => ({
    cn: document.getElementById('zhCn').textContent,
    no: document.getElementById('zhNo').textContent,
    body: document.getElementById('zh').innerText,
  }))
  ok(z1.cn === c0, `看中文第 1 题 = ${c0}（实到 ${z1.cn}）`)
  ok(/第 1 题/.test(z1.no), `题号 1（${z1.no}）`)
  ok(!new RegExp('\\b' + esc(w0) + '\\b', 'i').test(z1.body), '看中文界面不露英文')
  await page.evaluate(() => document.getElementById('zhNext').click())
  await wait(150)
  const z2 = await page.evaluate(() => document.getElementById('zhCn').textContent)
  ok(z2 === c1, `下一题是 ${c1}（实到 ${z2}）`)

  /* 4. 听音写词 */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'listen').click())
  await wait(200)
  const t0 = await page.evaluate(() => ({
    no: document.getElementById('lsNo').textContent,
    dots: document.querySelectorAll('#lsDots .dot').length,
  }))
  ok(t0.no === '1', `听音一开始题号 1（实到 ${t0.no}）`)
  ok(t0.dots === 18, `进度点 18（实到 ${t0.dots}）`)

  await page.evaluate(() => document.getElementById('lsStart').click())
  await wait(2500)
  const t1 = await page.evaluate(() => ({
    no: document.getElementById('lsNo').textContent,
    body: document.getElementById('listen').innerText,
  }))
  ok(audioReqs.length >= 1 && /\.mp3/.test(audioReqs[0] || ''), `点了开始真拉 mp3（${audioReqs.length} 条）`)
  ok(!new RegExp('\\b' + esc(w0) + '\\b', 'i').test(t1.body), '听音界面不露英文答案')
  ok(t1.no === '1', `题号还停在第 1 题（实到 ${t1.no}）`)
  await page.evaluate(() => document.getElementById('lsNext').click())
  await wait(300)
  const t2 = await page.evaluate(() => document.getElementById('lsNo').textContent)
  ok(t2 === '2', `下一题到 2（实到 ${t2}）`)
  await page.evaluate(() => document.getElementById('lsPause').click())
  await wait(150)
  await page.screenshot({ path: OUT + '/_shots/paper-u6-listen.png' })

  /* 词表点读 */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'wordlist').click())
  await wait(200)
  const wl = await page.evaluate(() => ({
    n: document.querySelectorAll('#wl .lrow').length,
    w: document.querySelector('#wl .lrow .w').textContent,
  }))
  ok(wl.n === 54, `词表 54 行（实到 ${wl.n}）`)
  ok(wl.w === w0, `词表第 1 个与乱序词表一致（${wl.w}）`)
  const n1 = audioReqs.length
  await page.evaluate(() => document.querySelectorAll('#wl .play')[8].click())
  await wait(1200)
  ok(audioReqs.length > n1, '词表点读会播音频')

  /* 7. 拍照判题 */
  await page.evaluate(() => [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'grade').click())
  await wait(200)
  const gradeOn = await page.evaluate(() => ({
    on: [...document.querySelectorAll('nav button')].find(b => b.dataset.t === 'grade').classList.contains('on'),
    pick: !!document.getElementById('phPick'),
  }))
  ok(gradeOn.on && gradeOn.pick, '能进「拍照判题」页签')

  const shotPath = OUT + '/_shots/paper-u6-listen.png'
  const input = await page.$('#phFile')
  await input.uploadFile(shotPath)
  await wait(600)
  const beforeGo = await page.evaluate(() => ({ dis: document.getElementById('phGo').disabled, prev: !!document.querySelector('#phPrev img') }))
  ok(!beforeGo.dis && beforeGo.prev, '选图后出现预览、可点判题')

  await page.evaluate(() => document.getElementById('phGo').click())
  await wait(900)
  const res = await page.evaluate(() => ({
    html: document.getElementById('phRes').innerText,
    pens: document.querySelectorAll('#penaltyBody .pn').length,
  }))
  ok(gradeBodies.length === 1, `判题请求发出 1 次（${gradeBodies.length}）`)
  const gb = gradeBodies[0]
  ok(gb.items && gb.items.length === 54 && gb.items[0].no === 1 && gb.items[0].word === w0, '请求带 54 题、题号与页面乱序一致')
  ok(/data:image\/jpeg;base64,/.test(gb.image || ''), '照片压缩成 jpeg dataURL 上传')
  ok(/答对/.test(res.html) && /得分/.test(res.html) && /工整分/.test(res.html), '结果有答对/得分/工整分')
  ok(/字迹不合格/.test(res.html) && /再加罚 2 遍/.test(res.html), '工整分 <78 显示字迹不合格与加罚 2 遍')
  ok(/要罚写/.test(res.html) && /15/.test(res.html) && /打印罚写清单/.test(res.html), '显示罚写清单入口与 15 遍合计')
  ok(res.pens === 2, `罚写清单 2 个词（实到 ${res.pens}）`)
  ok(gb.studentId === 'p1', `判题请求带 studentId=p1（实到 ${gb.studentId}）`)
  const savedMsg = await page.evaluate(() => document.getElementById('phMsg').textContent)
  ok(/已记入错词本/.test(savedMsg) && /下次听写先考/.test(savedMsg), `判完提示错词已入库：${savedMsg}`)
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('eng-dict-v1:p1')))
  const wrongWords = [items[1].w, items[2].w]
  const expToday = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
  const expDue = new Date(Date.parse(expToday + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  const wsOk = wrongWords.every(w => local.wordState && local.wordState[w]
    && local.wordState[w].due === expDue && local.wordState[w].S === 1
    && local.wordState[w].lapses === 1 && local.wordState[w].master === 0
    && local.wordState[w].d === expToday && local.wordState[w].ss === 0)
  const smOk = wrongWords.every(w => local.spellMiss && local.spellMiss[w] === expToday)
  ok(wsOk && smOk, `本机进度写入错词：due=明天 S=1 lapses+1 ss=0 + spellMiss（${wrongWords.join('/')}）`)
  ok(local.wordState && local.wordState.keepme && local.wordState.keepme.S === 12, '本机已有词状态没被破坏')
  await page.screenshot({ path: OUT + '/_shots/paper-u6-grade.png' })
  const pPen = await (async () => {
    await page.evaluate(() => { document.body.className = 'printing print-penalty' })
    const path = OUT + '/_shots/paper-u6-penalty.pdf'
    await page.pdf({ path, format: 'A4', printBackground: false })
    await page.evaluate(() => { document.body.className = '' })
    const buf = fs.readFileSync(path)
    return (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  })()
  ok(pPen >= 1, `罚写清单能打印（${pPen} 页）`)

  // 模型未配置的 503 提示
  gradeOffline = true
  await page.evaluate(() => document.getElementById('phGo').click())
  await wait(700)
  const offline = await page.evaluate(() => document.getElementById('phMsg').textContent)
  ok(/没开通|VISION_API_KEY/.test(offline), `模型未配置有明确提示：${offline}`)
  gradeOffline = false

  /* 8. 锁回孩子端 */
  await page.click('#parentLock')
  await wait(300)
  const back = await page.evaluate(() => ({
    vis: [...document.querySelectorAll('nav button')].filter(b => b.offsetParent !== null).map(b => b.dataset.t),
    active: (document.querySelector('nav button.on') || {}).dataset?.t,
    kw: document.querySelectorAll('#key .kw').length,
    pen: document.querySelectorAll('#penaltyBody .pn').length,
    gradeHtml: document.getElementById('phRes').innerHTML,
    entryShown: !document.getElementById('parentEntry').hidden,
  }))
  ok(back.vis.length === 3 && back.active === 'listen', `锁回孩子端：页签 ${back.vis.join('/')}，停在听音`)
  ok(back.kw === 0 && back.pen === 0 && back.gradeHtml === '', '锁回后答案/判题/罚写清单都清空')
  ok(back.entryShown, '「家长 ›」入口重新出现')
  await page.screenshot({ path: OUT + '/_shots/paper-u6-kid.png' })
} catch (e) {
  console.log('  [脚本中断]', String(e && e.stack || e).slice(0, 800))
  fails.push('脚本中断：' + String(e).slice(0, 200))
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
