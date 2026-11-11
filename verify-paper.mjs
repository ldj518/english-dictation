/**
 * 本地验收：纸笔段改成硬闸门（2026-11-02）。
 *
 * 要验的四件事：
 *  1. 拍照页已经没有「这次不拍，直接判」这个一键后门
 *  2. 有「从相册里选一张」第二条路（安卓/微信里 capture 不一定弹相机）
 *  3. 点「今天不做了」→ 二次确认 → 整段跳过，不会卡在纸笔屏
 *  4. 结算页说清「纸笔没做，今天不算完成」，并且给「现在补做纸笔」
 *
 * 全程只连本地 vite preview，所有 /api 请求全拦截，一个字节都不写线上。
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = process.env.BASE || 'http://localhost:4173'
const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const snap = JSON.parse(fs.readFileSync(OUT + '/_webdata/p1_snapshot.json', 'utf8'))
const wait = ms => new Promise(r => setTimeout(r, ms))

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--proxy-server=direct://', '--proxy-bypass-list=*'],
})

const writes = []
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 430, height: 1000, deviceScaleFactor: 2 })

  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = r.url()
    if (!u.includes('/api/')) { r.continue(); return }
    const isGet = r.method() === 'GET'
    if (!isGet) writes.push(r.method() + ' ' + u.replace(BASE, ''))
    if (u.includes('/health')) {
      r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'ok' }) })
      return
    }
    if (u.includes('/progress') && isGet) {
      r.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          ok: true, data: snap,
          lastActiveDay: '2026-11-01',
          recentPace: { sec: 838, q: 30, days: 7 },
        }),
      })
      return
    }
    // 照片上传：给一个假 key，让「拍完进判分」这条链路能走通
    if (u.includes('/photo') || u.includes('/upload')) {
      r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, key: 'mock/shot.jpg' }) })
      return
    }
    r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, shotId: 'mock-shot' }) })
  })

  await page.evaluateOnNewDocument(snapStr => {
    localStorage.setItem('eng-dict-device-owner', 'dev')
    localStorage.setItem('eng-dict-active-profile', 'dev')
    localStorage.setItem('eng-dict-v1:dev', snapStr)
    // 只在第一次进来时清断点。evaluateOnNewDocument 每次导航都会跑，
    // 不加这个开关的话刷新会把刚写好的断点删掉，永远落在计划页
    if (!sessionStorage.getItem('vp-init')) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('eng-dict-resume:')) localStorage.removeItem(k)
      }
      sessionStorage.setItem('vp-init', '1')
    }
  }, JSON.stringify(snap))

  await page.goto(BASE + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await wait(3500)

  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('开始'))
    b?.click()
  })
  await wait(2000)

  // 走掉几张预习卡，让断点存档写出来（qi>0 才存）
  for (let i = 0; i < 10; i++) {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.v4q .btn')].find(x => (x.textContent || '').includes('记住了'))
      if (!b) return false
      b.click(); return true
    })
    if (!ok) break
    await wait(300)
  }
  await wait(900)

  // 把断点的光标直接挪到纸笔段第一步的「拍照」
  const moved = await page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('eng-dict-resume:'))
    if (!k) return { err: '没有断点存档' }
    const r = JSON.parse(localStorage.getItem(k))
    const idx = r.bank.qs.findIndex(q => q.kind === 'paper')
    if (idx < 0) return { err: '题库里没有纸笔题' }
    const seg = r.bank.qs[idx].seg
    r.qi = idx
    r.paper = { seg, phase: 'photo', shotId: '', photoKey: '', marks: {} }
    /*
     * 造一份真实的账：前面所有必做题都做了（答对）。
     * 不这么做的话，结算页显示「必做 0/24、再做 24 题就收工」，
     * 验不到真正要验的那一句——「必做满了，但纸笔没做，今天不算完成」。
     */
    r.recs = r.bank.qs
      .filter(q => q.must && q.kind !== 'paper')
      .map(q => ({
        qid: q.id, word: q.word, kind: q.kind, correct: true, peek: false,
        fast: false, hinted: false, ms: 5000, input: '', seg: q.seg, must: true,
      }))
    localStorage.setItem(k, JSON.stringify(r))
    return {
      idx, seg,
      n: r.bank.qs.filter(q => q.kind === 'paper').length,
      total: r.bank.qs.length,
      recs: r.recs.length,
    }
  })
  console.log('纸笔段位置:', JSON.stringify(moved))

  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(2600)

  // 刷新后先落在计划页，要点「▶ 继续」才恢复到断点那一题
  const resumed = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('继续'))
    if (!b) return { ok: false, txt: (document.body.innerText || '').slice(0, 80).replace(/\n+/g, ' | ') }
    const label = (b.textContent || '').trim()
    b.click()
    return { ok: true, label }
  })
  console.log('点继续:', JSON.stringify(resumed))
  await wait(2200)

  const photo = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      txt: t.replace(/\n+/g, ' | ').slice(0, 200),
      isPhoto: t.includes('把本子摊平'),
      backdoor: t.includes('这次不拍'),
      albumBtn: t.includes('从相册里选一张'),
      skipBtn: t.includes('今天不做了'),
      btns: [...document.querySelectorAll('.v4q button, .v4q label')].map(b => (b.textContent || '').trim()).filter(Boolean),
    }
  })
  console.log('\n=== 拍照页 ===')
  console.log('首屏:', photo.txt)
  console.log('是拍照页:', photo.isPhoto)
  console.log('旧后门「这次不拍，直接判」还在:', photo.backdoor, '（必须是 false）')
  console.log('有「从相册里选一张」:', photo.albumBtn)
  console.log('有「今天不做了」出口:', photo.skipBtn)
  console.log('按钮:', photo.btns.join(' / '))
  await page.screenshot({ path: OUT + '/shot-paper-photo.png' })

  // 点「今天不做了」→ 应该出现二次确认
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('今天不做了'))
    b?.click()
  })
  await wait(500)
  const ask = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      warn: t.includes('今天白写'),
      confirm: t.includes('确定今天不做'),
      back: t.includes('还是拍一下'),
      txt: (t.match(/不拍的话[^\n]*/) || [''])[0],
    }
  })
  console.log('\n=== 二次确认 ===')
  console.log('说清了代价:', ask.warn, '|', ask.txt)
  console.log('有「确定今天不做」:', ask.confirm, '| 有「还是拍一下」:', ask.back)
  await page.screenshot({ path: OUT + '/shot-paper-ask.png' })

  // 真的跳过
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('确定今天不做'))
    b?.click()
  })
  await wait(1200)
  const afterSkip = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      stillPaper: t.includes('把本子摊平') || t.includes('对着本子看'),
      head: t.slice(0, 110).replace(/\n+/g, ' | '),
      progress: (t.match(/(\d+)\s*\/\s*(\d+)/) || []).slice(0, 3).join('/'),
    }
  })
  console.log('\n=== 跳过之后 ===')
  console.log('还停在纸笔屏:', afterSkip.stillPaper, '（必须是 false）')
  console.log('当前屏:', afterSkip.head)
  console.log('进度:', afterSkip.progress)
  await page.screenshot({ path: OUT + '/shot-paper-skipped.png' })

  // 直接结算
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.iconbtn')].find(x => (x.getAttribute('aria-label') || '').includes('结束'))
    b?.click()
  })
  await wait(2200)
  const wrap = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      txt: t.replace(/\n+/g, ' | ').slice(0, 260),
      undone: t.includes('未完成'),
      saysPaper: t.includes('纸笔'),
      redo: t.includes('现在补做纸笔'),
      note: (t.match(/纸笔没做[^\n]*/) || [''])[0],
      mustText: (t.match(/必做\s*\d+\s*\/\s*\d+/) || [''])[0],
    }
  })
  console.log('\n=== 结算页 ===')
  console.log('显示未完成:', wrap.undone)
  console.log('红字:', wrap.note)
  console.log('提到纸笔:', wrap.saysPaper, '| 有「现在补做纸笔」:', wrap.redo)
  console.log('必做:', wrap.mustText)
  console.log('全文:', wrap.txt)
  await page.screenshot({ path: OUT + '/shot-paper-wrap.png' })

  /* ══════ 拍照 → 判分页：照片钉在顶上，点开放大 ══════ */
  await page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('eng-dict-resume:'))
    if (!k) return
    const r = JSON.parse(localStorage.getItem(k))
    const idx = r.bank.qs.findIndex(q => q.kind === 'paper')
    r.qi = idx
    r.paper = { seg: r.bank.qs[idx].seg, phase: 'photo', shotId: '', photoKey: '', marks: {} }
    r.skip = false
    localStorage.setItem(k, JSON.stringify(r))
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(2400)
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('继续'))
    b?.click()
  })
  await wait(2000)

  const inputs = await page.$$('input[type=file]')
  console.log('\n=== 拍照链路 ===')
  console.log('文件输入数量:', inputs.length)
  if (inputs[0]) {
    await inputs[0].uploadFile(OUT + '/shot-preview-flash.png')
    await wait(3000)
  }

  const judge = await page.evaluate(() => {
    const t = document.body.innerText || ''
    return {
      isJudge: t.includes('对着本子看'),
      pin: !!document.querySelector('.v4shotbar'),
      warnNoPhoto: t.includes('这次没拍照'),
      txt: t.slice(0, 180).replace(/\n+/g, ' | '),
      head: (t.match(/对着本子看[^\n]*/) || [''])[0],
    }
  })
  console.log('进判分页:', judge.isJudge, '| 顶上钉了照片:', judge.pin)
  console.log('还提示「这次没拍照」:', judge.warnNoPhoto, '（必须是 false）')
  console.log('判分屏:', judge.txt)
  await page.screenshot({ path: OUT + '/shot-paper-judge.png' })

  if (judge.pin) {
    await page.click('.v4shotbar')
    await wait(500)
    const big = await page.evaluate(() => ({
      open: !!document.querySelector('.shotbig'),
      tip: (document.querySelector('.shotbigtip')?.textContent || ''),
    }))
    console.log('点缩略图能放大:', big.open, '|', big.tip)
    await page.screenshot({ path: OUT + '/shot-paper-big.png' })
    if (big.open) { await page.click('.shotbig'); await wait(300) }
  }

  console.log('\n本次拦截到的写请求:', writes.length ? writes : '（无）')
} finally {
  await browser.close()
}
