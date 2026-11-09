/**
 * 生成考前默写清单（HTML，可直接打印）。
 *
 * 数据来源：
 *   · src/data/midterm.ts 的 MID_WORDS —— 老师发的 4 份默写卷，U3+U4 共 108 词
 *   · D1 answers 里 11-05 起所有首答错的词（_tmp/wrong5.json）
 *
 * 只留「错过的」和「错得多的」，按错次排序。考前不可能全背，
 * 77 个错词只挑 U3+U4 范围内、错 ≥2 次的。
 *
 * 打印纪律：练习页只给中文、首字母、字母数，英文答案单独放最后一页。
 */
import fs from 'node:fs'

const OUT = 'C:/Users/51183/WorkBuddy/2026-10-01-15-56-41'
const src = fs.readFileSync(OUT + '/english-dictation/src/data/midterm.ts', 'utf8')
const wrong = JSON.parse(fs.readFileSync(OUT + '/english-dictation/_tmp/wrong5.json', 'utf8'))

const WORDS = [...src.matchAll(/\{ unit: "U(3|4)", no: (\d+), pos: "([^"]*)", cn: "([^"]*)", word: "([^"]*)"(?:, typeAs: "([^"]*)")?/g)]
  .map(m => ({ unit: 'U' + m[1], no: Number(m[2]), pos: m[3], cn: m[4], word: m[5], typeAs: m[6] || '' }))

const byWord = new Map(WORDS.map(w => [w.word.toLowerCase(), w]))
const wrongMap = new Map(wrong.map(w => [String(w.word).toLowerCase(), w]))

/* U3+U4 范围内、错过的词 */
const hit = WORDS
  .map(w => {
    const r = wrongMap.get(w.word.toLowerCase())
    return r ? { ...w, times: r.n, days: String(r.days || '').split(',').length } : null
  })
  .filter(Boolean)
  .sort((a, b) => b.times - a.times || a.no - b.no)

const hot = hit.filter(w => w.times >= 2)          // 反复错：优先
const once = hit.filter(w => w.times === 1)        // 只错一次：有余力再看
/* 只错一次、且是今天新碰的词（之前没练过），单独标出来 */
const today = new Set(['somewhere', 'ready', 'silk', 'steamed chicken soup', 'shine', 'stay in', 'remove',
  'gun', 'silly', 'net', 'only if', 'search', 'decide', 'once upon a time', 'neighbour',
  'afraid', 'at first', 'set ...free', 'lie'])

const letters = w => w.replace(/[^a-zA-Z]/g, '')
const tip = w => {
  const L = letters(w)
  const first = w.trim().slice(0, 1)
  const words = w.trim().split(/\s+/).length
  return { first, len: L.length, words }
}

/** 词性单独一列了，别再让它出现在中文释义里（数据里两头都有写） */
const POS = 'n|v|adj|adv|pron|conj|prep|num|int|art|phr'
const cleanCn = (s) => String(s)
  .replace(new RegExp(`^(${POS})\\.(&(?:${POS})\\.)?\\s*`, 'i'), '')
  .replace(new RegExp(`\\s*(${POS})\\.$`, 'i'), '')
  .trim()

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const row = (w, i) => {
  const t = tip(w.typeAs || w.word)
  const mark = w.times >= 3 ? '🔥' : w.times === 2 ? '·' : ''
  return `<tr>
  <td class="no">${i + 1}</td>
  <td class="cn">${esc(cleanCn(w.cn))}<span class="pos">${esc(w.pos)}</span></td>
  <td class="tip">${esc(t.first)}···${t.len}${t.words > 1 ? `<span class="w">${t.words}词</span>` : ''}</td>
  <td class="line"></td>
  <td class="cnt">${mark}${w.times}</td>
</tr>`
}

const answerRow = (w, i) => `<tr>
  <td class="no">${i + 1}</td>
  <td class="cn">${esc(cleanCn(w.cn))}</td>
  <td class="ans">${esc(w.typeAs || w.word)}</td>
  <td class="cnt">${w.times}</td>
</tr>`

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>考前默写清单 · 11-10</title>
<style>
  @page { size: A4; margin: 12mm 10mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Microsoft YaHei", sans-serif; color: #111; margin: 0; padding: 10mm; }
  h1 { font-size: 19px; margin: 0 0 2px; }
  .sub { font-size: 12px; color: #555; margin-bottom: 10px; }
  h2 { font-size: 14px; margin: 16px 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid #111; }
  .note { font-size: 11.5px; color: #444; line-height: 1.6; margin: 6px 0 10px; background: #f5f5f5; padding: 8px 10px; border-left: 3px solid #999; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th { text-align: left; font-size: 11px; color: #666; font-weight: 600; border-bottom: 1px solid #ccc; padding: 3px 4px; }
  td { padding: 7px 4px; border-bottom: 1px solid #e2e2e2; vertical-align: bottom; }
  .no { width: 26px; color: #888; font-size: 11px; }
  .cn { width: 40%; }
  .pos { color: #999; font-size: 10.5px; margin-left: 3px; }
  .tip { width: 88px; color: #666; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; letter-spacing: .5px; white-space: nowrap; }
  .w { font-family: inherit; color: #aaa; font-size: 10px; margin-left: 4px; }
  .line { border-bottom: 1px solid #bbb; }
  .cnt { width: 34px; text-align: right; color: #888; font-size: 11px; }
  .ans { font-family: ui-monospace, Consolas, monospace; font-weight: 600; letter-spacing: .3px; }
  .pagebreak { page-break-before: always; }
  @media print { body { padding: 0; } }
</style></head><body>

<h1>考前默写清单</h1>
<div class="sub">期中范围 U3–U4 · 依据 11-05 到 11-09 这五天他真正答错的词 · 共 ${hit.length} 词</div>

<div class="note">
<b>怎么用：</b>遮住右边那行答案（答案在最后一页），看中文在横线上默写。
写完对照，错的在题号上打个圈，当天再默一遍。首字母和字母数是提示，不是答案。<br>
<b>🔥 = 错了 3 次以上，最该先解决（${hot.filter(w => w.times >= 3).length} 个）；· = 错了 2 次。</b>
最右列是这五天里错的总次数。
</div>

<h2>一、反复错的（错 ≥2 次）· ${hot.length} 个</h2>
<table>
<thead><tr><th>#</th><th>中文</th><th>提示</th><th>默写</th><th>错</th></tr></thead>
<tbody>${hot.map(row).join('')}</tbody>
</table>

<h2>二、只错过一次 · ${once.length} 个</h2>
<table>
<thead><tr><th>#</th><th>中文</th><th>提示</th><th>默写</th><th>错</th></tr></thead>
<tbody>${once.map(row).join('')}</tbody>
</table>

<div class="pagebreak"></div>
<h1>答案</h1>
<div class="sub">这一页沿虚线对折或裁掉，默写时别放在同一张桌上。</div>

<h2>一、反复错的 · ${hot.length} 个</h2>
<table>
<thead><tr><th>#</th><th>中文</th><th>英文</th><th>错</th></tr></thead>
<tbody>${hot.map(answerRow).join('')}</tbody>
</table>

<h2>二、只错过一次 · ${once.length} 个</h2>
<table>
<thead><tr><th>#</th><th>中文</th><th>英文</th><th>错</th></tr></thead>
<tbody>${once.map(answerRow).join('')}</tbody>
</table>
</body></html>`

fs.writeFileSync(OUT + '/考前默写清单-11-10.html', html)
console.log('U3+U4 范围内错过的词：', hit.length)
console.log('  错 ≥3 次：', hit.filter(w => w.times >= 3).length)
console.log('  错 2 次：', hot.filter(w => w.times === 2).length)
console.log('  错 1 次：', once.length)
console.log('名单外的错词（U1/U2 或句子）：', wrong.length - hit.length)
console.log('→', OUT + '/考前默写清单-11-10.html')
