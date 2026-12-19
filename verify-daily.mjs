/**
 * 验收：/paper/daily.html（每日 5/10 词，2026-12-19）。
 * 本地：先构建并 `npx vite preview --port 4173`，再 node verify-daily.mjs
 *
 * 验：① 周末 10 词学习页（没听满 2 遍/没到时间不能开始听写）
 *     ② 进入听写后词表隐藏 + 听音必须播完才解锁拍照
 *     ③ 分卷防抄：A 卷（听音写）提交后不公布任何对错/拼写、#zhCard 全程藏着；
 *        家长收走 A 卷后点「开始 B 卷」→ B 卷（看中文写）才出现；B 卷提交合并判分
 *        两向都过 8/10；本机进度写入（对 S/due，错 S=1/due=明天/lapses+1/spellMiss）
 *     ④ 第 2 轮（下午）→ 完成卡
 *     ⑤ 家长端打印：练习纸 10 词×5 行；每轮 A 卷（10 行只有题号，A 码 AB12/CD34）
 *        与 B 卷（10 行带中文，B 码 WXYZ/HJKL）分开两张；全部打印 6 页
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))
const DAY = '2026-12-19'
const PIN = '123456'
const words = ['bathroom', 'nod', 'invite', 'plan', 'decorate', 'wise', 'poster', 'scissors', 'joke', 'arrival']
const cns = ['浴室', '点头', '邀请', '计划', '装饰', '明智的', '海报', '剪刀', '笑话', '到达']
const EX = [
  ['The bathroom is clean.', '浴室很干净。'],
  ['I nod to him.', '我向他点头。'],
  ['Please invite your friends.', '请邀请你的朋友。'],
  ['We plan to visit the museum.', '我们计划参观博物馆。'],
  ["Let's decorate the room.", '我们来装饰房间吧。'],
  ['It is wise to ask before you act.', '行动前先问是明智的。'],
]
const W = words.map((w, i) => ({
  word: w, cn: cns[i], unit: 'unit06', sy: w,
  ...(i === 1 ? { f: [{ k: '过去式', v: 'nodded' }, { k: '三单', v: 'nods' }] } : {}),
  ...(EX[i] ? { ex: EX[i][0], exc: EX[i][1] } : {}),
}))
const sh = (a, k) => { const r = a.slice(); const n = r.length; let s = k; for (let i = n - 1; i > 0; i--) { s = (s * 9301 + 49297) % 233280; const j = Math.floor((s / 233280) * (i + 1)); [r[i], r[j]] = [r[j], r[i]] } return r }
const rounds = [
  { round: 0, code: 'AB12', zhCode: 'WXYZ', listen: sh([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 7), zh: sh([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 19), listenIn: false, official: false, officialAt: null, attempts: 0 },
  { round: 1, code: 'CD34', zhCode: 'HJKL', listen: sh([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 31), zh: sh([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 43), listenIn: false, official: false, officialAt: null, attempts: 0 },
]
const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
})
let gradeBodies = []
let phase = 'study'
const mkStatus = (roundNo, full) => W.map((w, i) => {
  if (full) return { word: w.word, cn: w.cn, listenOk: true, zhOk: true, bothOk: true, listenGot: w.word, zhGot: w.word, listenLegible: true, zhLegible: true, penalty: 0, reason: '' }
  if (i === 1) return { word: w.word, cn: w.cn, listenOk: true, zhOk: false, bothOk: false, listenGot: w.word, zhGot: 'postr', listenLegible: true, zhLegible: true, penalty: 5, reason: '看中文写错' }
  if (i === 2) return { word: w.word, cn: w.cn, listenOk: false, zhOk: true, bothOk: false, listenGot: '?', zhGot: w.word, listenLegible: false, zhLegible: true, penalty: 6, reason: '听音写错·看不清' }
  return { word: w.word, cn: w.cn, listenOk: true, zhOk: true, bothOk: true, listenGot: w.word, zhGot: w.word, listenLegible: true, zhLegible: true, penalty: 0, reason: '' }
})

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 900, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 300)))
  page.on('console', m => { if (m.type() === 'error') console.log('  [console]', m.text().slice(0, 200)) })
  await page.setRequestInterception(true)
  page.on('request', req => {
    const u = req.url()
    const reply = (obj, status = 200) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(obj) })
    if (u.includes('/api/daily-pack')) {
      if (req.method() === 'POST') {
        let b = {}
        try { b = JSON.parse(req.postData() || '{}') } catch (e) {}
        if (b.action === 'start-dictation') {
          if (phase === 'study') {
            // 服务端时间闸这里由 mock 直接放行（学习页的时间闸由 studyAt 控制）
            phase = 'dictate'
          }
          return reply({ ok: true, started: true, phase: 'dictate', dictationAt: Date.now() })
        }
        return reply({ ok: false, error: 'bad action' }, 400)
      }
      const studyAt = Date.now() - 700000
      return reply({
        ok: true, studentId: 'p1', day: DAY, kind: 'weekend', weekend: true, n: 10,
        words: W, rounds, phase, studyAt, dictationAt: phase === 'dictate' ? Date.now() - 1000 : null,
        minStudyMs: 600000, complete: rounds.every(r => r.official),
        doneRounds: rounds.filter(r => r.official).length, totalRounds: 2,
      })
    }
    if (u.includes('/api/parent-pin')) {
      let pin = ''
      try { pin = JSON.parse(req.postData() || '{}').pin || '' } catch (e) {}
      return reply(pin === PIN ? { ok: true, unlocked: true } : { ok: false, error: '密码不对' })
    }
    if (u.includes('/api/paper-grade')) {
      let b = {}
      try { b = JSON.parse(req.postData() || '{}') } catch (e) {}
      gradeBodies.push(b)
      const r = Number(b.round)
      if (b.part === 'listen') {
        // A 卷：只回执，绝不含对错/拼写/成绩（防 B 卷照抄）
        rounds[r].listenIn = true
        return reply({ ok: true, mode: 'daily', part: 'listen', received: true, already: false, round: r, n: 10 })
      }
      if (b.part !== 'zh') return reply({ ok: false, error: '缺少 part' }, 400)
      if (!rounds[r].listenIn) return reply({ ok: false, error: '还没交 A 卷（听音写）：先把 A 卷拍照提交，再回来做 B 卷' }, 409)
      const full = r === 1
      const st = mkStatus(r, full)
      const wrong = st.filter(x => !x.bothOk)
      if (r === 0) { rounds[0].official = true; rounds[0].officialAt = Date.now() } // 模拟 mock 状态（不影响页面，页面自己记）
      if (full) { rounds[1].official = true; rounds[1].officialAt = Date.now() }
      const complete = full
      return reply({
        ok: true, mode: 'daily', part: 'zh', day: DAY, round: r, code: rounds[r].code,
        official: true, alreadyOfficial: false, n: 10,
        bothOkN: st.filter(x => x.bothOk).length,
        listenOkN: st.filter(x => x.listenOk).length, zhOkN: st.filter(x => x.zhOk).length,
        score: full ? 100 : 80, neatScore: 86, neatLow: false,
        penaltyTotal: wrong.reduce((a, x) => a + x.penalty, 0),
        wordStatus: st, penalties: wrong.map(x => ({ word: x.word, times: x.penalty, reason: x.reason })),
        saved: true, savedN: wrong.length, nextDue: '2026-12-20', snapshot: true, saveErr: '',
        complete, doneRounds: full ? 2 : 1, totalRounds: 2,
      })
    }
    if (u.includes('/audio/manifest.json')) {
      const m = {}; W.forEach(w => { m[w.word] = 'words/x.mp3' })
      return reply({ words: m })
    }
    req.continue()
  })

  await page.evaluateOnNewDocument(() => {
    // 本机已有词状态（用来确认写完不被破坏 + 错词写入）
    if (!sessionStorage.getItem('vd-seed')) {
      sessionStorage.setItem('vd-seed', '1')
      localStorage.setItem('eng-dict-active-profile', 'p1')
      localStorage.setItem('eng-dict-profiles', JSON.stringify([{ id: 'p1', name: '测试', emoji: '🦁', color: '#e8590c' }]))
      localStorage.setItem('eng-dict-v1:p1', JSON.stringify({ wordState: { keepme: { S: 12, due: '2026-12-01', lapses: 2, streak: 1, master: 1, at: 1, ok: 3, n: 5 } }, spellMiss: {} }))
    }
    // 即时假音频：所有 new Audio(...).play() 20ms 后 ended（测试不等真实 mp3 时长）
    class FakeAudio {
      constructor() { this._l = {} }
      addEventListener(t, fn) { (this._l[t] = this._l[t] || []).push(fn) }
      removeEventListener(t, fn) { this._l[t] = (this._l[t] || []).filter(x => x !== fn) }
      play() { setTimeout(() => { (this._l.ended || []).slice().forEach(fn => fn()) }, 20); return Promise.resolve() }
      pause() {}
      set src(v) { this._src = v } get src() { return this._src }
    }
    window.Audio = FakeAudio
    const st = window.setTimeout
    window.setTimeout = function (fn, ms) { return st(fn, ms && ms > 200 ? 25 : ms) }
  })

  await page.goto(BASE + '/paper/daily.html', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await wait(600)

  /* ① 学习页 */
  ok(await page.evaluate(() => !document.getElementById('app').hidden && !document.getElementById('studyStep').hidden), '打开是「① 学」')
  const title = await page.evaluate(() => document.getElementById('pgTitle').textContent)
  ok(/2026-12-19/.test(title) && /周末 10 词两轮/.test(title), `标题带日期与周末 10 词两轮：${title}`)
  ok(await page.evaluate(() => document.querySelectorAll('.wordCard').length === 10), '10 个词卡')
  ok(await page.evaluate(() => document.getElementById('goDictate').disabled), '没听满两遍时「开始听写」是灰的')
  ok(await page.evaluate(() => document.getElementById('parentPanel').hidden), '孩子端看不到家长打印面板')

  // 每个词点两次 ▶（每个 20ms 结束）
  await page.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms))
    const btns = [...document.querySelectorAll('.wcPlay')]
    for (const b of btns) {
      b.click(); await wait(45); b.click(); await wait(45)
    }
  })
  await wait(400)
  const ready = await page.evaluate(() => ({
    dis: document.getElementById('goDictate').disabled,
    done: [...document.querySelectorAll('.wcPlay')].filter(b => /2\/2/.test(b.textContent)).length,
  }))
  ok(ready.done === 10, `10 个词都听满 2 遍（${ready.done}/10）`)
  ok(!ready.dis, '听满且时间够后「开始听写」可点')

  /* ② 进听写（A 卷 听音写）：词表隐藏，听完才解锁拍 A 卷；B 卷（看中文）整块藏着 */
  await page.click('#goDictate')
  await wait(500)
  const dictOn = await page.evaluate(() => ({
    studyHidden: document.getElementById('studyStep').hidden,
    dictShown: !document.getElementById('dictateStep').hidden,
    step2: document.getElementById('st2').className,
    stage: document.getElementById('stageName').textContent,
    listenShown: !document.getElementById('listenCard').hidden,
    zhHidden: document.getElementById('zhCard').hidden,
    text: document.getElementById('dictateStep').innerText,
  }))
  ok(dictOn.studyHidden && dictOn.dictShown && dictOn.step2 === 'on', '进入「② 听写」')
  ok(/A 卷/.test(dictOn.stage) && dictOn.listenShown && dictOn.zhHidden, '先做 A 卷（听音写），B 卷（看中文写）整块藏着')
  ok(!/bathroom|nod|invite/.test(dictOn.text.toLowerCase()) && !/浴室|点头|邀请/.test(dictOn.text), '听写界面不显英文词、也不提前露 B 卷的中文')
  ok(await page.evaluate(() => document.getElementById('toPhotoA').disabled), '没播完前「去拍 A 卷」是灰的')
  ok(await page.evaluate(() => document.getElementById('roundCode').textContent === 'AB12' && document.getElementById('roundCodeB').textContent === 'WXYZ'), '页头显示 A 码 AB12 / B 码 WXYZ')

  await page.click('#playAll')
  await wait(1600)
  const played = await page.evaluate(() => ({
    dis: document.getElementById('toPhotoA').disabled,
    no: document.getElementById('playNo').textContent,
  }))
  ok(!played.dis && played.no === '✓', `听音全部播完才解锁拍 A 卷（${played.no}）`)

  /* ③ 拍 A 卷交卷：只回执，不公布任何对错/拼写（防做 B 卷时照抄） */
  await page.click('#toPhotoA')
  await wait(300)
  ok(await page.evaluate(() => !document.getElementById('photoStep').hidden
    && /A 卷 · 听音写/.test(document.getElementById('phPart').textContent)
    && /AB12/.test(document.getElementById('phNote').innerText)), '进入拍照 · A 卷（听音写），提示要看清 A 码 AB12')
  const inputA = await page.$('#fileInput')
  await inputA.uploadFile(OUT + '/_shots/u6v3-listen.png')
  await wait(500)
  ok(await page.evaluate(() => !document.getElementById('submitPhoto').disabled), '选图后可以提交 A 卷')
  await page.click('#submitPhoto')
  await wait(900)

  ok(gradeBodies.length === 1, `A 卷判题请求 1 次（${gradeBodies.length}）`)
  const g0 = gradeBodies[0]
  ok(g0.kind === 'daily' && g0.part === 'listen' && g0.studentId === 'p1' && g0.day === DAY && g0.round === 0, 'A 卷请求 part=listen + studentId/day/round')
  ok(/^data:image\/jpeg;base64,/.test(g0.image || ''), 'A 卷照片压成 jpeg dataURL')
  const afterA = await page.evaluate(() => ({
    html: document.getElementById('resultBox').innerText,
    cardHidden: document.getElementById('photoCard').hidden,
    toZh: !!document.getElementById('toZhBtn'),
    zhHidden: document.getElementById('zhCard').hidden,
    storage: JSON.parse(localStorage.getItem('eng-dict-v1:p1')),
  }))
  ok(/A 卷（听音写）已收到/.test(afterA.html) && afterA.toZh && afterA.cardHidden, 'A 卷交完只回执 + 提示交给家长 → 开始 B 卷')
  const receipt = afterA.html.replace('✓ A 卷（听音写）已收到', '')
  ok(!/两向都过|罚写|本轮成绩|工整分|✓ 听|✗/.test(receipt) && !words.some(w => receipt.toLowerCase().includes(w)), 'A 卷回执不露任何对错/正确拼写/成绩')
  ok(!afterA.storage.wordState.bathroom && !afterA.storage.wordState.nod, 'A 卷交完还没动本机词状态（等 B 卷合并判）')
  ok(afterA.zhHidden, 'A 卷交完 B 卷仍藏着（要点「开始 B 卷」）')

  /* 点「开始 B 卷」（家长收走 A 卷后）→ 看中文写 */
  await page.click('#toZhBtn')
  await wait(350)
  const stageB = await page.evaluate(() => ({
    dictated: !document.getElementById('dictateStep').hidden,
    listenHidden: document.getElementById('listenCard').hidden,
    zhShown: !document.getElementById('zhCard').hidden,
    stage: document.getElementById('stageName').textContent,
    zhRows: [...document.querySelectorAll('#zhList .zhRow')].map(x => x.innerText.replace(/\s+/g, ' ').trim()),
    toPhotoDisabled: document.getElementById('toPhoto').disabled,
    toPhotoText: document.getElementById('toPhoto').textContent,
  }))
  ok(stageB.dictated && stageB.listenHidden && stageB.zhShown && /B 卷/.test(stageB.stage), '切到 B 卷（看中文写）：A 卷界面藏起来')
  ok(stageB.zhRows.length === 10 && stageB.zhRows.some(x => /^11\b/.test(x) || x.startsWith('11')) && stageB.zhRows.some(x => x.includes('浴室')), `看中文列表 10 行、题号 11 起（首行 ${stageB.zhRows[0]}）`)
  ok(!stageB.toPhotoDisabled && /B 卷/.test(stageB.toPhotoText), 'B 卷不用再等播放，写完即可去拍 B 卷')

  /* 拍 B 卷 → 合并判分 */
  await page.click('#toPhoto')
  await wait(300)
  ok(await page.evaluate(() => /B 卷 · 看中文写/.test(document.getElementById('phPart').textContent)
    && /WXYZ/.test(document.getElementById('phNote').innerText)), '进入拍照 · B 卷（看中文写），提示 B 码 WXYZ')
  const inputB = await page.$('#fileInput')
  await inputB.uploadFile(OUT + '/_shots/u6v3-listen.png')
  await wait(500)
  await page.click('#submitPhoto')
  await wait(900)

  ok(gradeBodies.length === 2 && gradeBodies[1].part === 'zh' && gradeBodies[1].round === 0, `B 卷提交 part=zh（实到 ${gradeBodies.map(b => b.part).join(',')}）`)
  const res1 = await page.evaluate(() => ({
    html: document.getElementById('resultBox').innerText,
    msg: document.getElementById('photoMsg').textContent,
    storage: JSON.parse(localStorage.getItem('eng-dict-v1:p1')),
  }))
  ok(/本轮成绩：第 1 轮/.test(res1.html) && /两向都过/.test(res1.html), 'B 卷交完才出结果卡（第 1 轮 / 两向都过）')
  ok(/8/.test(res1.html) && /10/.test(res1.html) && /听音写/.test(res1.html) && /看中文写/.test(res1.html), '显示 8/10 与听音写/看中文写分列')
  ok(/已记录/.test(res1.msg) && /2 个错词已进错词本/.test(res1.msg), `提示本轮已记录 + 错词入库：${res1.msg}`)
  const ws = res1.storage.wordState
  ok(ws.bathroom && ws.bathroom.S >= 8 && ws.bathroom.due === '2026-12-22', `两向都过：S≥8、due+3（实到 S=${ws.bathroom?.S} due=${ws.bathroom?.due}）`)
  ok(ws.nod && ws.nod.S === 1 && ws.nod.due === '2026-12-20' && ws.nod.lapses === 1 && ws.nod.d === DAY, `错的：S=1、due=明天、lapses+1、d=今天（nod S=${ws.nod?.S} due=${ws.nod?.due} lapses=${ws.nod?.lapses}）`)
  ok(res1.storage.spellMiss && res1.storage.spellMiss.nod === DAY && res1.storage.spellMiss.invite === DAY, '错词写进 spellMiss')
  ok(!res1.storage.spellMiss.bathroom, '对的词不写 spellMiss')
  ok(ws.keepme && ws.keepme.S === 12, '本机已有词状态没被破坏')

  /* ④ 第 2 轮 → 完成（同样是 A 卷 → B 卷 两张卷） */
  ok(await page.evaluate(() => !!document.getElementById('nextRoundBtn')), '第 1 轮拿到「开始第 2 轮」按钮')
  await page.click('#nextRoundBtn')
  await wait(400)
  const r2 = await page.evaluate(() => ({
    shown: !document.getElementById('dictateStep').hidden,
    no: document.getElementById('roundNo').textContent,
    codeA: document.getElementById('roundCode').textContent,
    codeB: document.getElementById('roundCodeB').textContent,
    dis: document.getElementById('toPhotoA').disabled,
    listenShown: !document.getElementById('listenCard').hidden,
    zhHidden: document.getElementById('zhCard').hidden,
  }))
  ok(r2.shown && r2.no === '2' && r2.codeA === 'CD34' && r2.codeB === 'HJKL' && r2.dis, `第 2 轮：题号 2、A 码 CD34 / B 码 HJKL、重新锁住（${r2.no}/${r2.codeA}/${r2.codeB}）`)
  ok(r2.listenShown && r2.zhHidden, '第 2 轮也先做 A 卷（听音写）')
  await page.click('#playAll')
  await wait(1600)
  await page.click('#toPhotoA')
  await wait(250)
  await (await page.$('#fileInput')).uploadFile(OUT + '/_shots/u6v3-listen.png')
  await wait(450)
  await page.click('#submitPhoto')
  await wait(850)
  ok(gradeBodies.length === 3 && gradeBodies[2].part === 'listen' && gradeBodies[2].round === 1, `第 2 轮 A 卷带 round=1 / listen（实到 ${gradeBodies[2]?.round}/${gradeBodies[2]?.part}）`)
  await page.click('#toZhBtn')
  await wait(300)
  await page.click('#toPhoto')
  await wait(250)
  await (await page.$('#fileInput')).uploadFile(OUT + '/_shots/u6v3-listen.png')
  await wait(450)
  await page.click('#submitPhoto')
  await wait(850)
  ok(gradeBodies.length === 4 && gradeBodies[3].part === 'zh' && gradeBodies[3].round === 1, `第 2 轮 B 卷带 round=1 / zh（实到 ${gradeBodies[3]?.round}/${gradeBodies[3]?.part}）`)
  const res2 = await page.evaluate(() => ({ html: document.getElementById('resultBox').innerText, msg: document.getElementById('photoMsg').textContent }))
  ok(/本轮成绩：第 2 轮/.test(res2.html) && /今天已完成/.test(res2.html), '第 2 轮结果给「今天已完成」')
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('#resultBox button')].find(x => /今天已完成/.test(x.textContent))
    if (b) b.click()
  })
  await wait(300)
  const done = await page.evaluate(() => ({ shown: !document.getElementById('doneStep').hidden, t: document.getElementById('doneTitle').textContent }))
  ok(done.shown && /今天.*完成了/.test(done.t), `完成卡：${done.t}`)

  /* ⑤ 家长端打印：A/B 两张卷分开打 */
  await page.click('#parentEntry')
  await wait(250)
  ok(await page.evaluate(() => !document.getElementById('pinModal').hidden), '家长入口弹解锁框')
  await page.type('#pinInput', PIN)
  await page.click('#pinOk')
  await wait(350)
  const par = await page.evaluate(() => ({
    panel: !document.getElementById('parentPanel').hidden,
    btns: [...document.querySelectorAll('#pBtns button')].map(b => b.textContent),
    sheets: [...document.querySelectorAll('#printArea .psheet')].map(s => ({
      kind: s.dataset.pkind, round: s.dataset.round || '',
      plines: s.querySelectorAll('.pline').length,
      rows: s.querySelectorAll('.prow').length,
      items: s.querySelectorAll('.pitem').length,
      text: s.innerText,
    })),
    words: document.getElementById('pWords').innerText,
  }))
  ok(par.panel, '解锁后显示家长面板')
  ok(par.btns.length === 7 && /练习纸/.test(par.btns[0]) && /第 1 轮 · A 卷/.test(par.btns[1]) && /第 1 轮 · B 卷/.test(par.btns[2])
    && /第 2 轮 · A 卷/.test(par.btns[3]) && /第 2 轮 · B 卷/.test(par.btns[4]) && /句子填空/.test(par.btns[5]) && /全部/.test(par.btns[6]),
    `打印按钮 7 个（${par.btns.join(' | ')}）`)
  ok(/AB12/.test(par.btns[1]) && /WXYZ/.test(par.btns[2]) && /CD34/.test(par.btns[3]) && /HJKL/.test(par.btns[4]), '按钮上标出每轮 A 码 / B 码')
  const learn = par.sheets.find(s => s.kind === 'learn')
  const a0 = par.sheets.find(s => s.kind === 'dictA' && s.round === '0')
  const b0 = par.sheets.find(s => s.kind === 'dictB' && s.round === '0')
  const a1 = par.sheets.find(s => s.kind === 'dictA' && s.round === '1')
  const b1 = par.sheets.find(s => s.kind === 'dictB' && s.round === '1')
  const sent = par.sheets.find(s => s.kind === 'sent')
  ok(!!learn && par.sheets.length === 6, `打印区 6 张纸：练习纸 + 每轮 A/B 各一张 + 句子（${par.sheets.map(s => s.kind + s.round).join(',')}）`)
  ok(learn && learn.plines === 50 && words.every(w => learn.text.includes(w)), `练习纸每词 5 行（英3中2）×10=50，且 10 词全在（${learn?.plines}）`)
  ok(a0 && a0.rows === 10 && /今日码：AB12/.test(a0.text) && /A 卷（听音写）/.test(a0.text), `第 1 轮 A 卷：10 行 + 今日码 AB12（${a0?.rows}）`)
  ok(a1 && a1.rows === 10 && /今日码：CD34/.test(a1.text), `第 2 轮 A 卷：10 行 + 今日码 CD34（${a1?.rows}）`)
  ok(b0 && b0.rows === 10 && /今日码：WXYZ/.test(b0.text) && /B 卷（看中文写）/.test(b0.text) && b0.text.includes(cns[0]), `第 1 轮 B 卷：10 行 + 中文 + 今日码 WXYZ（${b0?.rows}）`)
  ok(b1 && b1.rows === 10 && /今日码：HJKL/.test(b1.text), `第 2 轮 B 卷：10 行 + 今日码 HJKL（${b1?.rows}）`)
  ok(!words.some(w => new RegExp('\\b' + w + '\\b', 'i').test(a0.text)) && !words.some(w => new RegExp('\\b' + w + '\\b', 'i').test(b0.text)), 'A 卷 / B 卷纸上都不出现英文答案')
  ok(/交给家长收走/.test(a0.text) && /A 卷/.test(b0.text) && /收走/.test(b0.text), 'A 卷印「交给家长收走」，B 卷印「A 卷收走后再拿」')
  ok(par.words.includes(words[0]) && par.words.includes(cns[0]), '家长面板显示今日词与中文')
  ok(sent && sent.items === 5 && /选词/.test(sent.text) && /bathroom/.test(sent.text) && /________/.test(sent.text), `周末句子填空（选词）5 句 + 挖空 + 选词框（${sent?.items}）`)
  const pSent = await page.evaluate(() => (document.getElementById('pSents') || {}).innerText || '')
  ok(/句子填空答案/.test(pSent) && /I nod to him\./.test(pSent), '家长面板有句子填空答案')
  await page.evaluate(() => { document.body.className = 'print-all' })
  await page.pdf({ path: OUT + '/_shots/daily-print-all.pdf', format: 'A4', printBackground: false })
  await page.evaluate(() => { document.body.className = '' })
  const pdf = fs.readFileSync(OUT + '/_shots/daily-print-all.pdf')
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  ok(pages === 6, `全部打印 6 页（练习纸 1 + 每轮 A/B 各一页 ×2 轮 + 句子 1；实到 ${pages}）`)
  await page.screenshot({ path: OUT + '/_shots/daily-parent.png' })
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
