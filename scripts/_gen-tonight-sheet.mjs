import fs from 'node:fs'
import path from 'node:path'

const ROOT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const words = JSON.parse(fs.readFileSync(path.join(ROOT, 'english-dictation/src/data/words.json'), 'utf8'))
const ws = JSON.parse(fs.readFileSync(path.join(ROOT, 'english-dictation/_tmp/ws2.json'), 'utf8'))
const mid = fs.readFileSync(path.join(ROOT, 'english-dictation/src/data/midterm.ts'), 'utf8')

const st = new Map(ws.map(x => [x.word, x]))
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/* ── 一、U3+U4 里最该看的 48 个 ── */
const scope = words.filter(w => ['unit03', 'unit04'].includes(w.unit))
const pick = scope
  .map(w => {
    const x = st.get(w.word)
    return { ...w, S: x?.s ?? 0, lapses: x?.lapses ?? 0, seen: !!x }
  })
  .filter(w => w.S < 4)
  .sort((a, b) => (b.lapses - a.lapses) || (a.S - b.S) || (b.word.length - a.word.length))
  .slice(0, 48)

/* ── 二、不规则动词过去式 ── */
const past = [...mid.matchAll(/\{ base: "([^"]+)", past: "([^"]+)"(?:, alt: "([^"]+)")?, cn: "([^"]+)", rule: "(\w+)" \}/g)]
  .map(m => ({ base: m[1], past: m[2], alt: m[3] || '', cn: m[4], rule: m[5] }))
  .filter(v => v.rule === 'irr')

const wRow = (w, i) => `<li><b>${i + 1}</b><span class="cn">${esc(w.cn)}</span><span class="en${w.lapses >= 3 ? ' hot' : ''}">${esc(w.word)}</span></li>`
const pRow = v => `<li><span class="b">${esc(v.base)}</span><span class="arrow">→</span><span class="p">${esc(v.past)}${v.alt ? ' / ' + esc(v.alt) : ''}</span></li>`

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>考前最后一晚 · U3–U4</title>
<style>
  @page { size: A4; margin: 14mm 13mm; }
  * { box-sizing: border-box; }
  body { margin: 0 auto; width: 184mm; font: 12.5px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #1a1a1a; background: #fff; }
  @media print { body { width: auto; } }
  h1 { font-size: 20px; margin: 0 0 2px; letter-spacing: .3px; }
  .sub { color: #666; font-size: 12px; margin-bottom: 10px; }
  .howto { border: 1px solid #d9d9d9; border-left: 4px solid #c0392b; background: #fdf7f6; padding: 9px 12px; border-radius: 4px; font-size: 12.5px; margin-bottom: 14px; }
  .howto b { color: #c0392b; }
  h2 { font-size: 14.5px; margin: 16px 0 7px; padding-bottom: 4px; border-bottom: 1px solid #e6e6e6; display: flex; justify-content: space-between; align-items: baseline; }
  h2 span { font-size: 11.5px; color: #888; font-weight: 400; }
  h2.pb { break-before: page; page-break-before: always; margin-top: 0; }
  ul { list-style: none; margin: 0; padding: 0; }
  .words { columns: 2; column-gap: 14px; }
  .words li { display: flex; align-items: baseline; gap: 5px; padding: 2.2px 0; border-bottom: 1px dotted #ececec; break-inside: avoid; font-size: 12px; }
  .words li b { width: 16px; text-align: right; color: #bbb; font-weight: 400; font-size: 10px; flex: none; }
  .words .cn { flex: 1 1 auto; min-width: 0; color: #333; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .words .en { flex: 0 0 auto; max-width: 55%; font-family: ui-monospace, Consolas, monospace; font-weight: 600; color: #111; letter-spacing: .2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .words .en.hot { color: #c0392b; }
  .verbs { columns: 4; column-gap: 12px; }
  .verbs li { display: flex; align-items: baseline; gap: 3px; padding: 2.2px 0; border-bottom: 1px dotted #ececec; break-inside: avoid; font-size: 11.5px; }
  .verbs li span { white-space: nowrap; }
  .verbs .b { font-family: ui-monospace, Consolas, monospace; color: #444; }
  .verbs .arrow { color: #bbb; }
  .verbs .p { font-family: ui-monospace, Consolas, monospace; font-weight: 600; color: #111; }

  .tip { font-size: 11.5px; color: #777; margin: -2px 0 8px; }
  .sents { border: 1px solid #e6e6e6; border-radius: 4px; padding: 10px 13px; font-size: 12.5px; }
  .sents p { margin: 0 0 6px; }
  .sents p:last-child { margin-bottom: 0; }
  .sents em { font-style: normal; color: #999; font-size: 11.5px; }
  .sents code { font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; color: #111; }
  .foot { margin-top: 14px; color: #999; font-size: 11px; text-align: center; }
</style></head><body>

<h1>考前最后一晚 · 第 3–4 单元</h1>
<div class="sub">11 月 17 日晚 · 明天上午考试 · 范围 U1–U4，这份只收 U3、U4 里还没写出来的词</div>

<div class="howto">
  <b>怎么用（今晚 20 分钟 + 明早 10 分钟）</b><br>
  今晚：盖住右半边英文，看中文能不能想出词，想不出就翻过来看，<b>只读不写</b>，一个词 5 秒，48 个过两遍。<br>
  明早：进考场前只看「易错」那 12 个和下面的过去式，别再看新词。
</div>

<h2>一、还没写出来的词（按错得多少排）<span>${pick.length} 个 · 盖住右边自测</span></h2>
<ul class="words">${pick.map(wRow).join('')}</ul>

<h2 class="pb">二、不规则动词过去式<span>${past.length} 个 · 语法填空和写句子都要用</span></h2>
<div class="tip">看左边原形，读右边过去式；<b>read / put / cut</b> 这类原形过去式同形，别改。</div>
<ul class="verbs">${past.map(pRow).join('')}</ul>

<h2>三、明天可能用到的句子<span>写完检查这三句的时态</span></h2>
<div class="sents">
  <p><code>Last weekend, I went to the park with my friends.</code><br><em>上周末我和朋友去了公园。（一般过去时，开头最稳的一句）</em></p>
  <p><code>We took some photos and had a good time.</code><br><em>我们拍了照片，玩得很开心。（并列两个过去式，避开 to do 错误）</em></p>
  <p><code>It was a sunny day. I felt very happy.</code><br><em>那是晴天，我感到很开心。（看图写话万能开头 + 感受）</em></p>
  <p><code>In my opinion, ... / I think ... because ...</code><br><em>写作里表达观点，because 后面一定要有主语和动词。</em></p>
</div>

<div class="foot">睡前把这页放在桌上 · 明早出门前再看一眼「易错」那 12 个</div>
</body></html>`

fs.writeFileSync(path.join(ROOT, '考前最后一晚-11-17.html'), html)
console.log('词', pick.length, '易错', pick.filter(w => w.lapses >= 3).length, '动词', past.length)
