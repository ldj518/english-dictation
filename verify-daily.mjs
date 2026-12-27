/**
 * 验收：/paper/daily.html（2026-12-20 版）
 *   ① 学（听满两遍 + 时间闸）→ ② 看中文读英文（遮住英文 + 逐词录音上传）→ ③ 听写（A卷拍照→交家长收走→B卷拍照）
 *   → ④ 自己判 ✓/✗ → 正式成绩写本机（对 S/due+3、错 S=1/due+1/lapses+1/spellMiss）
 *   → 换顺序再练一遍（加练，不计分、不改本机状态）→ 家长回看（录音回放 / 照片 / 改判 / 按日期翻）→ 打印
 *   另起一页验工作日 5 词：练习页多「今日不考·认读区」8 词、A/B 卷铺满 + 罚写区、共 3 页。
 * 本地：构建后 `npx vite preview --port 4173`，再 node verify-daily.mjs
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://127.0.0.1:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const wait = ms => new Promise(r => setTimeout(r, ms))
const DAY = '2026-12-20'
const PIN = '123456'

const ALLW = ['bathroom', 'nod', 'invite', 'plan', 'decorate', 'wise', 'poster', 'scissors', 'joke', 'arrival']
const ALLC = ['浴室', '点头', '邀请', '计划', '装饰', '明智的', '海报', '剪刀', '笑话', '到达']
const EX = [
  ['The bathroom is clean.', '浴室很干净。'],
  ['I nod to him.', '我向他点头。'],
  ['Please invite your friends.', '请邀请你的朋友。'],
  ['We plan to visit the museum.', '我们计划参观博物馆。'],
  ["Let's decorate the room.", '我们来装饰房间吧。'],
  ['It is wise to ask before you act.', '行动前先问是明智的。'],
  ['The poster is on the wall.', '海报在墙上。'],
  ['Cut it with scissors.', '用剪刀剪。'],
  ['He told a joke.', '他讲了个笑话。'],
  ['We arrived at the station.', '我们到达车站。'],
]
const mkWord = (i) => ({
  word: ALLW[i], cn: ALLC[i], unit: 'unit06', sy: ALLW[i] + '-x',
  // 真实词包里常有多个词带变形行（占位比原来只给 nod 一个更多），用它们压测一页排版
  ...(i === 1 ? { f: [{ k: '过去式', v: 'nodded' }, { k: '三单', v: 'nods' }] } : {}),
  ...(i === 5 ? { f: [{ k: '比较级', v: 'wiser' }, { k: '最高级', v: 'wisest' }] } : {}),
  ...(i === 6 ? { f: [{ k: '复数', v: 'posters' }] } : {}),
  ...(EX[i] ? { ex: EX[i][0], exc: EX[i][1] } : {}),
})
const review8 = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ word: 'oldword' + i, cn: '旧词' + i, sy: 'old-word' + i }))
// 周末加练区（不计分的打印内容）：6 个旧错词回炉 + 3 个固定搭配，均不在今天的 10 个主词里
const weekendRework = [
  { word: 'through', cn: '穿过；通过', sy: 'through' },
  { word: 'lightning', cn: '闪电', sy: 'light-ning' },
  { word: 'freezing', cn: '极冷的；冰冻的', sy: 'freez-ing' },
  { word: 'tiring', cn: '令人疲惫的', sy: 'tir-ing' },
  { word: 'duckling', cn: '小鸭', sy: 'duck-ling' },
  // 长短语（22 字符）走右侧答案栏的自动缩字 class；真实数据里旧错词可能是这类多词条目
  { word: "take one's breath away", cn: '令人惊叹；让人叹绝', sy: "take one's breath away" },
]
const weekendPhrases = [
  { word: 'look forward to', cn: '盼望', sy: 'look forward to' },
  { word: 'take part in', cn: '参加', sy: 'take part in' },
  { word: 'get together', cn: '聚会；相聚', sy: 'get together' },
]
const sh = (a, k) => { const r = a.slice(); let s = k; for (let i = r.length - 1; i > 0; i--) { s = (s * 9301 + 49297) % 233280; const j = Math.floor((s / 233280) * (i + 1)); [r[i], r[j]] = [r[j], r[i]] } return r }

const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg); else console.log('  ok   ' + msg) }

let MODE = 'weekend'
let pack = {}
let attempts = []
let readingItems = []
let gradeBodies = []
let readingBodies = []
let auditBodies = []
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

function setupPack() {
  if (MODE === 'weekend') {
    pack = { words: Array.from({ length: 10 }, (_, i) => mkWord(i)), n: 10, weekend: true, kind: 'weekend', review: [], rework: weekendRework, phrases: weekendPhrases }
  } else {
    pack = { words: Array.from({ length: 5 }, (_, i) => mkWord(i)), n: 5, weekend: false, kind: 'weekday', review: review8, rework: [], phrases: [] }
  }
  attempts = []
  readingItems = []
  gradeBodies = []
  readingBodies = []
  auditBodies = []
  attempts.push(newAttempt(0, null))
}
function newAttempt(no, prev) {
  const n = pack.words.length
  const codes = no === 0 ? ['AB12', 'WXYZ'] : (no === 1 ? ['CD34', 'HJKL'] : ['EF56', 'MNOP'])
  if (prev) { /* 避开上一遍 */ }
  let study = sh(Array.from({ length: n }, (_, i) => i), 11 + no * 7)
  if (prev && study.join(',') === prev.study.join(',')) study = study.slice().reverse()
  let listen = sh(Array.from({ length: n }, (_, i) => i), 29 + no * 5)
  if (prev && listen.join(',') === prev.listen.join(',')) listen = listen.slice().reverse()
  let zh = sh(Array.from({ length: n }, (_, i) => i), 47 + no * 3)
  if (zh.join(',') === listen.join(',')) zh = zh.slice().reverse()
  return {
    attempt: no, code: codes[0], zhCode: codes[1], study, listen, zh,
    phase: 'study', studyAt: Date.now() - 700000, hasA: false, hasB: false,
    self: null, audit: null, selfAt: null, auditAt: null, auditChanged: 0, official: false,
  }
}
function curA() { return attempts[attempts.length - 1] }
function viewAttempt(a) {
  return {
    attempt: a.attempt, code: a.code, zhCode: a.zhCode, study: a.study, listen: a.listen, zh: a.zh,
    phase: a.phase, studyAt: a.studyAt, hasA: a.hasA, hasB: a.hasB,
    self: a.self, selfAt: a.selfAt, official: a.official, audit: a.audit, auditAt: a.auditAt,
  }
}
function buildView() {
  const c = curA()
  return {
    ok: true, studentId: 'p1', day: DAY, kind: pack.kind, weekend: pack.weekend, n: pack.n,
    words: pack.words, review: pack.review, rework: pack.rework || [], phrases: pack.phrases || [], cur: viewAttempt(c),
    attempts: attempts.map(a => ({ attempt: a.attempt, code: a.code, zhCode: a.zhCode, phase: a.phase, hasA: a.hasA, hasB: a.hasB, selfAt: a.selfAt, official: a.official, auditAt: a.auditAt, auditChanged: a.auditChanged })),
    curAttempt: c.attempt, officialDone: !!(attempts[0] && attempts[0].official), complete: !!(attempts[0] && attempts[0].selfAt),
    maxAttempts: 2, minStudyMs: pack.n * 60000,
  }
}
function gradeMock(a, marksA, marksB) {
  const n = pack.words.length
  const lOk = new Array(n).fill(false), zOk = new Array(n).fill(false)
  for (let k = 0; k < n; k++) {
    if (marksA[k]) lOk[a.listen[k]] = true
    if (marksB[k]) zOk[a.zh[k]] = true
  }
  const wordStatus = pack.words.map((w, i) => {
    const listenOk = lOk[i], zhOk = zOk[i], bothOk = listenOk && zhOk
    return {
      word: w.word, cn: w.cn, listenOk, zhOk, bothOk, listenGot: '', zhGot: '', listenLegible: true, zhLegible: true,
      penalty: bothOk ? 0 : 5,
      reason: bothOk ? '' : (!listenOk && !zhOk ? '听音、看中文都错' : (!listenOk ? '听音写错' : '看中文写错')),
    }
  })
  const penalties = wordStatus.filter(x => !x.bothOk).map(x => ({ word: x.word, times: 5, reason: x.reason }))
  return {
    wordStatus, bothOkN: wordStatus.filter(x => x.bothOk).length,
    listenOkN: wordStatus.filter(x => x.listenOk).length, zhOkN: wordStatus.filter(x => x.zhOk).length,
    penalties, penaltyTotal: penalties.length * 5,
  }
}
const addDays = (d, k) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10) }

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
})

async function makePage() {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 940, deviceScaleFactor: 2 })
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 300)))
  page.on('console', m => { if (m.type() === 'error') console.log('  [console]', m.text().slice(0, 200)) })
  page.on('dialog', d => { d.accept().catch(() => {}) })
  await page.setRequestInterception(true)
  page.on('request', req => {
    const u = req.url()
    const reply = (obj, status = 200) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(obj) })
    if (u.includes('/api/daily-pack')) {
      if (req.method() === 'POST') {
        let b = {}
        try { b = JSON.parse(req.postData() || '{}') } catch (e) {}
        if (b.action === 'start-dictation') {
          const c = curA()
          if (c.phase === 'study') c.phase = 'dictate'
          return reply({ ok: true, started: true, phase: 'dictate', dictationAt: Date.now() })
        }
        if (b.action === 'restart') {
          const c = curA()
          if (c.phase !== 'done') {
            const fresh = newAttempt(c.attempt, c)
            fresh.phase = 'study'
            attempts[attempts.length - 1] = fresh
          } else {
            attempts.push(newAttempt(c.attempt + 1, c))
          }
          return reply(buildView())
        }
        return reply({ ok: false, error: 'bad action' }, 400)
      }
      return reply(buildView())
    }
    if (u.includes('/api/daily-grade')) {
      if (req.method() === 'POST') {
        let b = {}
        try { b = JSON.parse(req.postData() || '{}') } catch (e) {}
        gradeBodies.push(b)
        const c = curA()
        if (b.action === 'a-photo') { c.hasA = true; return reply({ ok: true, part: 'listen', received: true, attempt: c.attempt }) }
        if (b.action === 'b-photo') { c.hasB = true; return reply({ ok: true, part: 'zh', received: true, attempt: c.attempt }) }
        if (b.action === 'self-grade') {
          const g = gradeMock(c, b.marksA, b.marksB)
          c.self = { marksA: b.marksA, marksB: b.marksB, ...g }
          c.selfAt = Date.now(); c.phase = 'done'
          const official = c.attempt === 0
          if (official) c.official = true
          return reply({
            ok: true, attempt: c.attempt, official, officialDone: !!attempts[0].official,
            ...g, saved: official, savedN: official ? g.penalties.length : 0, nextDue: addDays(DAY, 1),
          })
        }
        if (b.action === 'audit') {
          auditBodies.push(b)
          const a = attempts.find(x => x.attempt === b.attempt)
          const g = gradeMock(a, b.marksA, b.marksB)
          let changed = 0
          const sf = a.self || { marksA: [], marksB: [] }
          for (let k = 0; k < pack.words.length; k++) {
            if (!!sf.marksA[k] !== !!b.marksA[k]) changed++
            if (!!sf.marksB[k] !== !!b.marksB[k]) changed++
          }
          a.audit = { marksA: b.marksA, marksB: b.marksB, ...g }
          a.auditAt = Date.now(); a.auditChanged = changed
          return reply({ ok: true, attempt: a.attempt, official: a.attempt === 0, changed, ...g, saved: a.attempt === 0, savedN: g.penalties.length, nextDue: addDays(DAY, 1) })
        }
        return reply({ ok: false, error: 'bad action' }, 400)
      }
      const dd = new URL(u).searchParams.get('day')
      if (dd !== DAY) return reply({ ok: true, day: dd, words: [], attempts: [] })
      return reply({
        ok: true, day: DAY, words: pack.words,
        attempts: attempts.filter(a => a.self).map(a => ({
          attempt: a.attempt, code: a.code, zhCode: a.zhCode, study: a.study, listen: a.listen, zh: a.zh,
          hasA: a.hasA, hasB: a.hasB, self: a.self, audit: a.audit, selfAt: a.selfAt, auditAt: a.auditAt,
          auditChanged: a.auditChanged, official: a.official,
        })),
      })
    }
    if (u.includes('/api/reading')) {
      if (req.method() === 'POST') {
        let b = {}
        try { b = JSON.parse(req.postData() || '{}') } catch (e) {}
        readingBodies.push(b)
        if (!readingItems.some(x => x.word === b.word)) readingItems.push({ word: b.word, ms: b.ms || 0, at: Date.now() })
        return reply({ ok: true, saved: true, word: b.word, ms: b.ms || 0 })
      }
      const dd = new URL(u).searchParams.get('day')
      return reply({ ok: true, day: dd, items: dd === DAY ? readingItems : [] })
    }
    if (u.includes('/api/daily-media')) {
      return req.respond({ status: 200, contentType: 'image/png', body: PIXEL })
    }
    if (u.includes('/api/parent-pin')) {
      let pin = ''
      try { pin = JSON.parse(req.postData() || '{}').pin || '' } catch (e) {}
      return reply(pin === PIN ? { ok: true, unlocked: true } : { ok: false, error: '密码不对' })
    }
    if (u.includes('/audio/manifest.json')) {
      const m = {}; pack.words.forEach(w => { m[w.word] = 'words/x.mp3' })
      return reply({ words: m })
    }
    req.continue()
  })
  await page.evaluateOnNewDocument(() => {
    if (!sessionStorage.getItem('vd-seed')) {
      sessionStorage.setItem('vd-seed', '1')
      localStorage.setItem('eng-dict-active-profile', 'p1')
      localStorage.setItem('eng-dict-profiles', JSON.stringify([{ id: 'p1', name: '测试', emoji: '🦁', color: '#e8590c' }]))
      localStorage.setItem('eng-dict-v1:p1', JSON.stringify({ wordState: { keepme: { S: 12, due: '2026-12-01', lapses: 2, streak: 1, master: 1, at: 1, ok: 3, n: 5 } }, spellMiss: {} }))
    }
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
  return page
}

async function uploadAndSubmit(page, file) {
  const input = await page.$('#fileInput')
  await input.uploadFile(file)
  await wait(450)
  await page.click('#submitPhoto')
  await wait(850)
}

try {
  MODE = 'weekend'
  setupPack()
  const page = await makePage()
  await page.goto(BASE + '/paper/daily.html', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await wait(700)

  /* ① 学 */
  ok(await page.evaluate(() => !document.getElementById('app').hidden && !document.getElementById('studyStep').hidden), '打开是「① 学」')
  const title = await page.evaluate(() => document.getElementById('pgTitle').textContent)
  ok(/2026-12-20/.test(title) && /周末 10 词/.test(title), `标题带日期与周末 10 词：${title}`)
  ok(await page.evaluate(() => document.querySelectorAll('.wordCard').length === 10), '10 个词卡')
  ok(await page.evaluate(() => document.getElementById('goRead').disabled), '没听满两遍「去读英文」是灰的')
  ok(await page.evaluate(() => document.getElementById('parentPanel').hidden), '孩子端看不到家长面板')
  // 10 词各点两次 ▶
  await page.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms))
    for (const b of [...document.querySelectorAll('.wcPlay')]) { b.click(); await wait(45); b.click(); await wait(45) }
  })
  await wait(400)
  ok(await page.evaluate(() => !document.getElementById('goRead').disabled), '听满两遍 + 时间够 → 「去读英文」可点')

  /* ② 看中文，读英文 + 录音 */
  await page.click('#goRead')
  await wait(350)
  const readOpen = await page.evaluate(() => ({
    shown: !document.getElementById('readStep').hidden,
    rows: document.querySelectorAll('#readList .rdRow').length,
    en: [...document.querySelectorAll('#readList .rdEn')].filter(x => !x.classList.contains('rdMask')).length,
    audioBtns: document.querySelectorAll('#readList .rdPlay').length,
    toDis: document.getElementById('toDictate').disabled,
    firstWord: (document.querySelector('#readList .rdEn') || {}).textContent || '',
  }))
  ok(readOpen.shown && readOpen.rows === 10 && readOpen.en === 10 && readOpen.audioBtns === 10, '读英文页：10 行 中文+英文+🔊')
  ok(readOpen.toDis, '还没点「遮住英文」不能进听写')
  await page.click('#hideEn')
  await wait(250)
  const readHid = await page.evaluate(() => ({
    enLeft: [...document.querySelectorAll('#readList .rdEn')].filter(x => !x.classList.contains('rdMask')).length,
    masks: document.querySelectorAll('#readList .rdEn.rdMask').length,
    recs: document.querySelectorAll('#readList .rdRec').length,
    mode: document.getElementById('readMode').textContent,
    toDis: document.getElementById('toDictate').disabled,
  }))
  ok(readHid.enLeft === 0 && readHid.masks === 10, '遮住英文：英文全藏（• • •）')
  ok(readHid.recs === 10 && /录音/.test(readHid.mode), `每词有 🎤 录音按钮（${readHid.recs} 个 · ${readHid.mode}）`)
  ok(!readHid.toDis, '遮住后可点「读完了，开始听写」')
  // 录第一个词（点 🎤 → 0.6s → 点 ■ 停）
  await page.click('#readList .rdRec')
  await wait(650)
  const recOn = await page.evaluate(() => ({ txt: document.querySelector('#readList .rdRec').textContent, cls: document.querySelector('#readList .rdRec').className }))
  ok(/停/.test(recOn.txt) && /recording/.test(recOn.cls), `录音中按钮变「■ 停」（${recOn.txt}）`)
  await page.click('#readList .rdRec')
  await wait(1400)
  ok(readingBodies.length === 1 && readingBodies[0].word === readOpen.firstWord
    && /^data:audio\//.test(readingBodies[0].audio || '') && readingBodies[0].ms > 200,
    `录音已上传：${readingBodies[0]?.word} ${Math.round((readingBodies[0]?.ms || 0) / 100) / 10}s`)
  const recDone = await page.evaluate(() => ({
    st: document.querySelector('#readList .rdSt').textContent,
    self: !!document.querySelector('#readList .rdPlaySelf'),
    msg: document.getElementById('readMsg').textContent,
  }))
  ok(/✓/.test(recDone.st) && recDone.self, `录音完成显示 ✓ + 可回放（${recDone.st}）`)

  /* ③ 听写：A 卷 */
  await page.click('#toDictate')
  await wait(450)
  const d0 = await page.evaluate(() => ({
    shown: !document.getElementById('dictateStep').hidden,
    stage: document.getElementById('stageName').textContent,
    listenShown: !document.getElementById('listenCard').hidden,
    zhHidden: document.getElementById('zhCard').hidden,
    codeA: document.getElementById('roundCode').textContent,
    codeB: document.getElementById('roundCodeB').textContent,
    label: document.getElementById('attemptLabel').textContent,
    text: document.getElementById('dictateStep').innerText,
    toDis: document.getElementById('toPhotoA').disabled,
  }))
  ok(d0.shown && /A 卷/.test(d0.stage) && d0.listenShown && d0.zhHidden, '进入听写：先 A 卷（听音写），B 卷藏着')
  ok(d0.codeA === 'AB12' && d0.codeB === 'WXYZ' && /第 1 遍/.test(d0.label), `页头 A 码 AB12 / B 码 WXYZ / ${d0.label}`)
  ok(d0.toDis, '没播完前「去拍 A 卷」是灰的')
  ok(!/bathroom|nod|invite/.test(d0.text.toLowerCase()) && !/浴室|点头|邀请/.test(d0.text), '听写界面不显英文词、也不提前露 B 卷的中文')
  await page.click('#playAll')
  await wait(1700)
  ok(await page.evaluate(() => document.getElementById('playNo').textContent === '✓' && !document.getElementById('toPhotoA').disabled), '听音全部播完才解锁拍 A 卷')
  await page.click('#toPhotoA')
  await wait(280)
  ok(await page.evaluate(() => !document.getElementById('photoStep').hidden && /A 卷 · 听音写/.test(document.getElementById('phPart').textContent) && /AB12/.test(document.getElementById('phNote').innerText)), '进入拍照 · A 卷，提示 A 码 AB12')
  await uploadAndSubmit(page, OUT + '/_shots/u6v3-listen.png')
  const gA = gradeBodies[gradeBodies.length - 1]
  ok(gA.action === 'a-photo' && gA.attempt === 0 && /^data:image\/jpeg;base64,/.test(gA.image || ''), 'A 卷照片上传（action=a-photo, attempt=0）')
  const afterA = await page.evaluate(() => ({
    receipt: document.getElementById('receiptBox').innerText,
    cardHidden: document.getElementById('photoCard').hidden,
    zhHidden: document.getElementById('zhCard').hidden,
    toZh: !!document.getElementById('toZhBtn'),
  }))
  ok(/A 卷（听音写）照片已交/.test(afterA.receipt) && afterA.toZh && afterA.cardHidden, 'A 卷交完只回执 + 「交给家长收走 → 开始 B 卷」')
  ok(!/两向都过|罚写|✓|✗/.test(afterA.receipt.replace('✓ A 卷（听音写）照片已交', '')) && !ALLW.some(w => afterA.receipt.toLowerCase().includes(w)), 'A 卷回执不露任何答案/对错')
  ok(afterA.zhHidden, 'A 卷交完 B 卷仍藏着')

  /* B 卷 */
  await page.click('#toZhBtn')
  await wait(300)
  const dB = await page.evaluate(() => ({
    listenedHidden: document.getElementById('listenCard').hidden,
    zhShown: !document.getElementById('zhCard').hidden,
    rows: [...document.querySelectorAll('#zhList .zhRow')].map(x => x.innerText.replace(/\s+/g, ' ').trim()),
    toDis: document.getElementById('toPhoto').disabled,
  }))
  ok(dB.listenedHidden && dB.zhShown && dB.rows.length === 10 && dB.rows.some(x => /^11\b/.test(x)) && dB.rows.some(x => x.includes('浴室')), `切到 B 卷看中文写：10 行题号 11 起（${dB.rows[0]}）`)
  ok(!dB.toDis, 'B 卷不用再等播放')
  await page.click('#toPhoto')
  await wait(280)
  ok(await page.evaluate(() => /B 卷 · 看中文写/.test(document.getElementById('phPart').textContent) && /WXYZ/.test(document.getElementById('phNote').innerText)), '进入拍照 · B 卷，提示 B 码 WXYZ')
  await uploadAndSubmit(page, OUT + '/_shots/u6v3-listen.png')
  const gB = gradeBodies[gradeBodies.length - 1]
  ok(gB.action === 'b-photo' && gB.attempt === 0, 'B 卷照片上传（action=b-photo）')

  /* ④ 自己判 */
  const self0 = await page.evaluate(() => ({
    shown: !document.getElementById('selfStep').hidden,
    rowsA: document.querySelectorAll('#selfAList .sfRow').length,
    rowsB: document.querySelectorAll('#selfBList .sfRow').length,
    wordsA: [...document.querySelectorAll('#selfAList .sfWord')].map(x => x.textContent),
    wordsB: [...document.querySelectorAll('#selfBList .sfWord')].map(x => x.textContent),
    dis: document.getElementById('submitSelf').disabled,
    hint: document.getElementById('selfHint').textContent,
  }))
  ok(self0.shown && self0.rowsA === 10 && self0.rowsB === 10, '交完 B 卷进「自己判」：A/B 各 10 行答案')
  ok(self0.dis && /还有 20 格/.test(self0.hint), '没点完不能交（默认空白，不预选对）')
  const att0 = attempts[0]
  const kAInvite = att0.listen.indexOf(2)  // invite 听音写判错
  const kBNod = att0.zh.indexOf(1)         // nod 看中文写判错
  ok(self0.wordsA[kAInvite] === 'invite' && self0.wordsB[kBNod] === 'nod', `自判表按题序排：A第${kAInvite + 1}题 invite / B第${kBNod + 1}题 nod`)
  await page.evaluate((kA, kB) => {
    document.querySelectorAll('#selfAList .sfRow').forEach((row, k) => row.querySelector(k === kA ? '.sfBtn.bad' : '.sfBtn.ok').click())
    document.querySelectorAll('#selfBList .sfRow').forEach((row, k) => row.querySelector(k === kB ? '.sfBtn.bad' : '.sfBtn.ok').click())
  }, kAInvite, kBNod)
  await wait(150)
  ok(await page.evaluate(() => !document.getElementById('submitSelf').disabled && /还有 0 格/.test(document.getElementById('selfHint').textContent)), '20 格点完解锁「交判分结果」')
  await page.click('#submitSelf')
  await wait(900)
  const sg = gradeBodies[gradeBodies.length - 1]
  ok(sg.action === 'self-grade' && sg.attempt === 0 && sg.marksA.length === 10 && sg.marksB.length === 10
    && sg.marksA[kAInvite] === false && sg.marksB[kBNod] === false && sg.marksA.filter(Boolean).length === 9,
    '自判提交带 marksA/marksB（10 位布尔，invite 听音错、nod 看中文错）')
  const res1 = await page.evaluate(() => ({
    shown: !document.getElementById('resultStep').hidden,
    html: document.getElementById('resultBox').innerText,
    rows: [...document.querySelectorAll('#resultBox table.gt tr')].slice(1).map(tr => ({
      no: (tr.children[0] || {}).innerText || '',
      w: (tr.querySelector('b') || {}).textContent || '',
    })),
    penLine: ([...document.querySelectorAll('#resultBox .sub.small')].map(x => x.textContent).find(t => /罚写区/.test(t)) || ''),
    storage: JSON.parse(localStorage.getItem('eng-dict-v1:p1')),
  }))
  ok(res1.shown && /正式成绩/.test(res1.html) && /两向都过/.test(res1.html), '出结果卡：正式成绩')
  ok(res1.rows.map(r => r.w).join(',') === att0.listen.map(i => pack.words[i].word).join(','),
    `判罚结果表按 A 卷（听音写）题序排：${res1.rows.slice(0, 3).map(r => r.no.replace(/\s+/g, '') + ' ' + r.w).join(' / ')}…`)
  ok(/^A·1\b/.test(res1.rows[0].no.replace(/\s+/g, ' ')) && /B·\d+/.test(res1.rows[0].no), `结果表带 A/B 卷题号（${res1.rows[0].no.replace(/\s+/g, ' ')}）`)
  const wrongIdx = [2, 1].sort((x, y) => att0.listen.indexOf(x) - att0.listen.indexOf(y))
  const expectPen = wrongIdx.map(i => 'A·' + (att0.listen.indexOf(i) + 1) + ' ' + pack.words[i].word + ' ×5')
  ok(expectPen.every((s, i) => res1.penLine.includes(s) && (i === 0 || res1.penLine.indexOf(expectPen[i - 1]) < res1.penLine.indexOf(s))),
    `罚写清单也按 A 卷题序（${expectPen.join(' → ')}；实际：${res1.penLine.replace(/\s+/g, ' ').slice(0, 90)}）`)
  ok(/8/.test(res1.html) && /10/.test(res1.html) && /罚写/.test(res1.html) && /10/.test(res1.html), '显示 8/10 两向都过 + 罚写 10 遍（2 词×5）')
  ok(/正式成绩已记录/.test(res1.html) && /2 个错词已进错词本/.test(res1.html), '提示正式成绩已记录 + 2 错词进错词本')
  const ws = res1.storage.wordState
  ok(ws.bathroom && ws.bathroom.S >= 8 && ws.bathroom.due === addDays(DAY, 3), `两向都过：S≥8、due+3（S=${ws.bathroom?.S} due=${ws.bathroom?.due}）`)
  ok(ws.nod && ws.nod.S === 1 && ws.nod.due === addDays(DAY, 1) && ws.nod.lapses === 1 && ws.nod.d === DAY, `错的：S=1、due=明天、lapses+1（nod S=${ws.nod?.S} due=${ws.nod?.due} lapses=${ws.nod?.lapses}）`)
  ok(res1.storage.spellMiss && res1.storage.spellMiss.nod === DAY && res1.storage.spellMiss.invite === DAY && !res1.storage.spellMiss.bathroom, '错词进 spellMiss，对的不进')
  ok(ws.keepme && ws.keepme.S === 12, '本机已有词状态没被破坏')

  /* 换顺序再练一遍（加练，不计分） */
  ok(await page.evaluate(() => /换顺序再练一遍（不计分）/.test(document.getElementById('restartBtn')?.textContent || '')), '结果卡有「换顺序再练一遍（不计分）」')
  await page.click('#restartBtn')
  await wait(700)
  const r2 = await page.evaluate(() => ({
    study: !document.getElementById('studyStep').hidden,
    title: document.getElementById('studyTitle').textContent,
    first: (document.querySelector('.wordCard .wcWord') || {}).textContent || '',
    order: Array.from(document.querySelectorAll('.wordCard .wcWord')).map(x => x.textContent.replace(/\s.*$/, '')),
    cur: PACK.cur.attempt,
  }))
  ok(r2.study && /加练第 1 遍/.test(r2.title) && r2.cur === 1, `重新开始 → 回到「① 学」加练第 1 遍（${r2.title}）`)
  ok(r2.order.length === 10 && r2.order.join(',') !== att0.study.map(i => pack.words[i].word).join(','), '重开后学习词序被打乱（与第 1 遍不同）')
  ok(attempts[1].code === 'CD34' && attempts[1].zhCode === 'HJKL', '重开后 A/B 码换成新的')

  // 加练一遍：快速走完（全对）
  await page.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms))
    for (const b of [...document.querySelectorAll('.wcPlay')]) { b.click(); await wait(45); b.click(); await wait(45) }
  })
  await wait(350)
  await page.click('#goRead'); await wait(300)
  await page.click('#hideEn'); await wait(200)
  await page.click('#toDictate'); await wait(450)
  const d2 = await page.evaluate(() => ({ a: document.getElementById('roundCode').textContent, b: document.getElementById('roundCodeB').textContent, label: document.getElementById('attemptLabel').textContent }))
  ok(d2.a === 'CD34' && d2.b === 'HJKL' && /加练第 1 遍/.test(d2.label), `加练页头：CD34 / HJKL / ${d2.label}`)
  await page.click('#playAll'); await wait(1700)
  await page.click('#toPhotoA'); await wait(250)
  await uploadAndSubmit(page, OUT + '/_shots/u6v3-listen.png')
  await page.click('#toZhBtn'); await wait(300)
  await page.click('#toPhoto'); await wait(250)
  await uploadAndSubmit(page, OUT + '/_shots/u6v3-listen.png')
  await page.evaluate(() => {
    document.querySelectorAll('#selfAList .sfRow').forEach(row => row.querySelector('.sfBtn.ok').click())
    document.querySelectorAll('#selfBList .sfRow').forEach(row => row.querySelector('.sfBtn.ok').click())
  })
  await wait(150)
  await page.click('#submitSelf'); await wait(850)
  const res2 = await page.evaluate(() => ({
    html: document.getElementById('resultBox').innerText,
    rows: [...document.querySelectorAll('#resultBox table.gt tr')].slice(1).map(tr => (tr.querySelector('b') || {}).textContent || ''),
    storage: JSON.parse(localStorage.getItem('eng-dict-v1:p1')),
  }))
  ok(/加练结果/.test(res2.html) && /不计正式成绩/.test(res2.html) && /10\b/.test(res2.html), '加练结果：10/10，标明不计正式成绩')
  ok(res2.rows.join(',') === attempts[1].listen.map(i => pack.words[i].word).join(','), '加练判罚表按加练这一遍的 A 卷题序排（换序后跟着变）')
  ok(res2.storage.wordState.nod.lapses === 1 && res2.storage.wordState.nod.S === 1, '加练全对也不改本机词状态（nod lapses 仍 1）')
  ok(await page.evaluate(() => PACK.cur.attempt === 1 && /再换顺序练一遍（不计分）/.test(document.getElementById('restartBtn')?.textContent || '')), '加练完还能再练一遍（attempt 2 额度）')

  /* 模拟孩子在另一台设备上又换了顺序：服务器上当前遍的学习/B 卷词序变了（码不变），家长页手里的 PACK 还是旧的 */
  attempts[1].study = attempts[1].study.slice().reverse()
  attempts[1].zh = attempts[1].zh.slice().reverse()

  /* 家长端：回看 / 录音 / 核对改判 / 按日期 */
  await page.evaluate(() => {
    // 从结果页回首页？不，直接点右上角家长入口
    document.getElementById('parentEntry').click()
  })
  await wait(250)
  ok(await page.evaluate(() => !document.getElementById('pinModal').hidden), '家长入口弹解锁框')
  await page.type('#pinInput', PIN)
  await page.click('#pinOk')
  await wait(700)
  const par = await page.evaluate(() => ({
    panel: !document.getElementById('parentPanel').hidden,
    readHtml: document.getElementById('pvReadBox').innerText,
    audioSrc: [...document.querySelectorAll('#pvReadBox audio')].map(a => a.getAttribute('src')),
    blocks: document.querySelectorAll('#pvGradeBox .pvBlock').length,
    imgs: [...document.querySelectorAll('#pvGradeBox img.pvImg')].map(i => i.getAttribute('src')),
    badge0: (document.querySelector('.pvBlock[data-att="0"] .pvBadge') || {}).textContent || '',
    badge1: (document.querySelector('.pvBlock[data-att="1"] .pvBadge') || {}).textContent || '',
    btns: [...document.querySelectorAll('#pBtns button')].map(b => b.textContent),
    gradeText: document.getElementById('pvGradeBox').innerText,
    pWords: document.getElementById('pWords').innerText,
  }))
  ok(par.panel, '解锁后显示家长面板')
  ok(par.blocks === 2 && /待核对/.test(par.badge0) && /待核对/.test(par.badge1), '回看列出 2 遍（第 1 遍·正式 / 加练第 1 遍），都标「待核对」')
  ok(par.imgs.length === 4 && par.imgs.some(s => /slot=a/.test(s)) && par.imgs.some(s => /slot=b/.test(s)), '每遍 A/B 卷照片都显示（4 张 → /api/daily-media）')
  ok(par.readHtml.includes(readOpen.firstWord) && par.audioSrc.length === 1 && /word=/.test(par.audioSrc[0]), `录音回放列出 ${readOpen.firstWord} 且带 audio 播放器`)
  ok(par.btns.length === 5 && /练习纸/.test(par.btns[0]) && /A 卷/.test(par.btns[1]) && /B 卷/.test(par.btns[2]) && /句子填空/.test(par.btns[3]) && /全部打印/.test(par.btns[4]), `打印按钮 5 个（${par.btns.join(' | ')}）`)
  ok(/10 词/.test(par.btns[0]) && /回炉 6/.test(par.btns[0]) && /短语 3/.test(par.btns[0]), `周末练习纸按钮标出主词 + 回炉 + 短语（${par.btns[0]}）`)
  ok(/周末回炉词（6 个，只加练不计分）/.test(par.pWords) && weekendRework.every(r => par.pWords.includes(r.word)) && /短语加练（3 个，只加练不计分）/.test(par.pWords) && weekendPhrases.every(r => par.pWords.includes(r.word)), '家长面板词表列出回炉词/短语，并标明只加练不计分')
  ok(/CD34/.test(par.btns[1]) && /HJKL/.test(par.btns[2]) && /加练 1/.test(par.btns[1]), '打印按钮按当前遍次（加练 1 · CD34/HJKL）')
  ok(/第 1 遍 · 正式/.test(par.gradeText) && /加练第 1 遍/.test(par.gradeText), '回看里两遍标题正确')
  const parOrder = await page.evaluate(() => ({
    learn: [...document.querySelectorAll('#printArea [data-pkind="learn"] .pblock b')].map(b => b.textContent.replace(/^\d+\.\s*/, '')),
    bCn: [...document.querySelectorAll('#printArea [data-pkind="dictB"] .prow .pcn2')].map(x => x.textContent),
  }))
  ok(parOrder.learn.join(',') === attempts[1].study.map(i => pack.words[i].word).join(','), '家长打开就拉最新：重排序后练习纸打印顺序跟着变')
  ok(parOrder.bCn.join('|') === attempts[1].zh.map(i => pack.words[i].cn).join('|'), '重排序后 B 卷打印顺序（中文）跟着变')

  // 家长改判：第 1 遍里 nod（B 卷第 kBNod+1 题）孩子判错，家长改成对
  await page.evaluate((k) => {
    const b = document.querySelector('.pvBlock[data-att="0"]')
    const row = b.querySelectorAll('table.gt tr')
    // 表头 1 行 + A 10 行 + B 10 行；B 的第 k 行 = 1+10+k
    const tr = row[1 + 10 + k]
    tr.querySelector('.pvBtn.ok').click()
  }, kBNod)
  await page.evaluate(() => document.querySelector('[data-save="0"]').click())
  await wait(900)
  ok(auditBodies.length === 1 && auditBodies[0].attempt === 0 && auditBodies[0].marksB[kBNod] === true, '家长改判提交（attempt=0，nod 看中文改成 ✓）')
  const afterAudit = await page.evaluate(() => ({
    badge0: (document.querySelector('.pvBlock[data-att="0"] .pvBadge') || {}).textContent || '',
    badge1: (document.querySelector('.pvBlock[data-att="1"] .pvBadge') || {}).textContent || '',
  }))
  ok(/已核对/.test(afterAudit.badge0) && /改了 1 处/.test(afterAudit.badge0) && /待核对/.test(afterAudit.badge1), `改判后：第 1 遍「${afterAudit.badge0}」，加练仍「${afterAudit.badge1}」`)

  // 按日期翻：前一天 → 空；后一天 → 回到今天
  await page.click('#pvPrev')
  await wait(500)
  const prevDayText = await page.evaluate(() => ({
    date: document.getElementById('pvDate').value,
    grade: document.getElementById('pvGradeBox').innerText,
    read: document.getElementById('pvReadBox').innerText,
  }))
  ok(prevDayText.date === '2026-12-19' && /这天没有听写记录/.test(prevDayText.grade) && /这天没有录音/.test(prevDayText.read), '◀ 前一天 → 2026-12-19：没有记录/没有录音')
  await page.click('#pvNext')
  await wait(500)
  ok(await page.evaluate(() => document.getElementById('pvDate').value === '2026-12-20' && /第 1 遍 · 正式/.test(document.getElementById('pvGradeBox').innerText)), '后一天 ▶ 回到 2026-12-20 有记录')
  await page.evaluate(() => { document.getElementById('pvDate').value = '2026-12-18'; document.getElementById('pvDate').dispatchEvent(new Event('change')) })
  await wait(500)
  ok(await page.evaluate(() => /这天没有听写记录/.test(document.getElementById('pvGradeBox').innerText)), '指定日期 2026-12-18 → 空记录')

  /* 打印（当前这一遍 = 加练 1） */
  const sheets = await page.evaluate(() => [...document.querySelectorAll('#printArea .psheet')].map(s => ({
    kind: s.dataset.pkind,
    plines: s.querySelectorAll('.pline').length,
    prow: s.querySelectorAll('.prow').length,
    pw: s.querySelectorAll('.prow.pw').length,
    rows: s.querySelectorAll('.pg4').length,
    items: s.querySelectorAll('.pitem').length,
    rw: s.querySelectorAll('.pxrw').length,
    ph: s.querySelectorAll('.pxph').length,
    rwQ: [...s.querySelectorAll('.pxrw .pxask')].map(x => x.textContent),
    rwH: [...s.querySelectorAll('.pxrw .pxhint')].map(x => x.textContent),
    rwA: [...s.querySelectorAll('.pxrw .pxans')].map(x => x.textContent),
    rwLong: s.querySelectorAll('.pxrw .pxans.pxlong').length,
    phQ: [...s.querySelectorAll('.pxph .pxask')].map(x => x.textContent),
    phH: [...s.querySelectorAll('.pxph .pxhint')].map(x => x.textContent),
    phA: [...s.querySelectorAll('.pxph .pxans')].map(x => x.textContent),
    text: s.innerText,
  })))
  const learn = sheets.find(s => s.kind === 'learn'), dA = sheets.find(s => s.kind === 'dictA'), dB2 = sheets.find(s => s.kind === 'dictB'), sent = sheets.find(s => s.kind === 'sent')
  ok(sheets.length === 4 && !!learn && !!dA && !!dB2 && !!sent, `打印区 4 张纸：练习 + A + B + 句子（${sheets.map(s => s.kind).join(',')}）`)
  ok(learn.plines === 50 && ALLW.every(w => learn.text.includes(w)), '练习纸 10 词×5 行=50 行，10 词全在')
  ok(learn.rw === 6 && learn.ph === 3 && /写完再考 · 周末加练区/.test(learn.text) && /不计入今日 10 词正式听写成绩/.test(learn.text), `周末练习纸附 6 个回炉词 + 3 个短语，明示只加练不计分（${learn.rw}+${learn.ph}）`)
  ok(learn.rwQ.join('|') === weekendRework.map(r => r.cn).join('|') && learn.rwA.join('|') === weekendRework.map(r => r.word).join('|'), '回炉区 6 行：左列只印中文提示，英文答案在右侧独立栏')
  ok(learn.rwQ.every((s, i) => !s.includes(weekendRework[i].word)) && learn.rwH.join(' ') === weekendRework.map(r => r.word.split(' ').map(x => x[0] + '…').join(' ')).join(' '), `回炉题面不直接露答案，只给每个词首字母提示（${learn.rwH.join(' / ')}）`)
  ok(learn.rwLong === 1, '超长英文答案（>19 字符）自动套用缩小字号 class，不换行、不挤出第二页')
  ok(learn.phQ.join('|') === weekendPhrases.map(r => r.cn).join('|') && learn.phA.join('|') === weekendPhrases.map(r => r.word).join('|'), '短语区 3 行：中文提示 + 右侧英文答案')
  ok(learn.phH.join(' ') === weekendPhrases.map(r => r.word.split(' ').map(x => x[0] + '…').join(' ')).join(' '), `短语只露每个词的首字母提示（${learn.phH.join(' / ')}）`)
  ok(/右侧答案栏先沿虚线向后折/.test(learn.text) && /沿虚线折到背面/.test(learn.text) && /对的 ✓/.test(learn.text) && /订正后折回重写/.test(learn.text) && /短语可先看写再折回默写/.test(learn.text), '印有折叠答案栏用法：先折好 → 独立写 → 展开核对 → 错的订正再折回重写')
  ok(!learn.text.includes('今日不考 · 认读区') && !weekendRework.some(r => r.word === 'oldword0') && !learn.text.includes('oldword'), '周末不混入工作日认读区；加练只来自接口给的周末回炉词/短语')
  ok(dA.rows === 10 + 8 && dA.pw === 8 && /罚写区/.test(dA.text) && /加练第 1 遍/.test(dA.text) && /今日码：CD34/.test(dA.text), `A 卷：10 题 + 罚写区 8 行 + 加练第 1 遍 + CD34（rows=${dA.rows} pw=${dA.pw}）`)
  ok(dB2.rows === 10 + 8 && dB2.pw === 8 && /看中文写/.test(dB2.text) && /今日码：HJKL/.test(dB2.text) && dB2.text.includes('浴室'), 'B 卷：10 题带中文 + 罚写区 + HJKL')
  ok(!ALLW.some(w => new RegExp('\\b' + w + '\\b', 'i').test(dA.text)) && !ALLW.some(w => new RegExp('\\b' + w + '\\b', 'i').test(dB2.text)), 'A / B 卷纸上都不出现英文答案')
  ok([...weekendRework, ...weekendPhrases].every(r => !dA.text.includes(r.word) && !dB2.text.includes(r.word)), '周末加练的单词/短语不会出现在 A / B 正式卷上（正式听写仍是今日 10 词）')
  ok(sent && sent.items === 5, '周末句子填空 5 句')
  await page.evaluate(() => { document.body.className = 'print-all' })
  await page.pdf({ path: OUT + '/_shots/daily-print-all.pdf', format: 'A4', printBackground: false })
  await page.evaluate(() => { document.body.className = '' })
  const pdf = fs.readFileSync(OUT + '/_shots/daily-print-all.pdf')
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  ok(pages === 4, `全部打印 4 页（练习 + A + B + 句子；实到 ${pages}）`)
  /* 点打印前也重拉词包：家长页开着时服务器又变了（换码），打印内容和按钮跟着变 */
  await page.evaluate(() => { window.print = () => {} })
  attempts[1].code = 'ZZ99'
  await page.evaluate(() => { document.querySelectorAll('#pBtns button')[1].click() })
  await wait(1000)
  ok(await page.evaluate(() => /今日码：ZZ99/.test(document.querySelector('#printArea [data-pkind="dictA"]').innerText)
    && /ZZ99/.test(document.querySelectorAll('#pBtns button')[1].textContent)), '点打印前重拉词包：变码后打印内容和按钮跟着变')
  await page.screenshot({ path: OUT + '/_shots/daily-parent.png' })
  await page.close()

  /* ── 工作日 5 词：认读区 + 铺满 + 3 页 ── */
  MODE = 'weekday'
  setupPack()
  const p2 = await makePage()
  await p2.goto(BASE + '/paper/daily.html', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await wait(600)
  const wd0 = await p2.evaluate(() => ({
    cards: document.querySelectorAll('.wordCard').length,
    title: document.getElementById('pgTitle').textContent,
  }))
  ok(wd0.cards === 5 && /平日 5 词/.test(wd0.title), `工作日：5 个词卡 / ${wd0.title}`)
  // 直接开家长面板（不用走完整流程）：点家长入口输码
  await p2.click('#parentEntry'); await wait(250)
  await p2.type('#pinInput', PIN); await p2.click('#pinOk'); await wait(800)
  const wd = await p2.evaluate(() => ({
    btns: [...document.querySelectorAll('#pBtns button')].map(b => b.textContent),
    sheets: [...document.querySelectorAll('#printArea .psheet')].map(s => ({
      kind: s.dataset.pkind,
      plines: s.querySelectorAll('.pline').length,
      prev: s.querySelectorAll('.prevRow').length,
      prow: s.querySelectorAll('.prow').length,
      pw: s.querySelectorAll('.prow.pw').length,
      rows: s.querySelectorAll('.pg4').length,
      rw: s.querySelectorAll('.pxrw').length,
      ph: s.querySelectorAll('.pxph').length,
      text: s.innerText,
    })),
    pWords: document.getElementById('pWords').innerText,
  }))
  ok(wd.btns.length === 3 && /练习纸/.test(wd.btns[0]) && /认读区/.test(wd.btns[0]) && /A 卷/.test(wd.btns[1]) && /B 卷/.test(wd.btns[2]), `工作日打印按钮 3 个（${wd.btns.join(' | ')}）`)
  ok(wd.sheets.length === 3, `工作日 3 张纸：练习 + A + B（${wd.sheets.map(s => s.kind).join(',')}）`)
  const wLearn = wd.sheets.find(s => s.kind === 'learn'), wA = wd.sheets.find(s => s.kind === 'dictA'), wB = wd.sheets.find(s => s.kind === 'dictB')
  ok(wLearn.plines === 25 && wLearn.prev === 8 && /今日不考/.test(wLearn.text) && /不加入本次听写/.test(wLearn.text), `工作日练习页：5 词×5 行=25 + 认读区 8 行整页铺满（prev=${wLearn.prev}）`)
  ok(review8.every(r => wLearn.text.includes(r.word)) && review8.every(r => wLearn.text.includes(r.cn)), '认读区 8 词（旧单元/错词库）都印在练习页上')
  ok(ALLW.slice(0, 5).every(w => wLearn.text.includes(w)) && /旧词/.test(wLearn.text), '练习页含今日 5 词 + 认读区旧词')
  ok(wLearn.rw === 0 && wLearn.ph === 0 && !/周末加练区|周末回炉词/.test(wLearn.text + wd.pWords) && wd.btns.every(b => !/回炉|短语/.test(b)), '工作日不出现周末回炉/短语加练区，打印按钮也不变')
  ok(wA.rows === 5 + 10 && wA.pw === 10 && /第 1 遍/.test(wA.text) && wA.text.includes('罚写区'), `工作日 A 卷：5 题（放大）+ 罚写区 10 行铺满（rows=${wA.rows}）`)
  ok(wB.rows === 5 + 10 && wB.pw === 10 && wB.text.includes('浴室'), '工作日 B 卷：5 题带中文（放大）+ 罚写区 10 行')
  ok(/今日不考·认读区/.test(wd.pWords), '家长面板词表也标出认读区')
  await p2.evaluate(() => { document.body.className = 'print-all' })
  await p2.pdf({ path: OUT + '/_shots/daily-print-weekday.pdf', format: 'A4', printBackground: false })
  await p2.evaluate(() => { document.body.className = '' })
  const pdf2 = fs.readFileSync(OUT + '/_shots/daily-print-weekday.pdf')
  const pages2 = (pdf2.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  ok(pages2 === 3, `工作日全部打印 3 页（练习 1 + A 1 + B 1；实到 ${pages2}）`)
  await p2.close()
} catch (e) {
  console.log('  [脚本中断]', String(e && e.stack || e).slice(0, 900))
  fails.push('脚本中断：' + String(e).slice(0, 240))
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
