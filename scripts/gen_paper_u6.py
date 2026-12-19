# -*- coding: utf-8 -*-
"""
生成「Unit 6 周末听写练习」静态页 public/paper/u6.html。

家长 2026-12-18：学校讲到 U6、50 分卷考了 2 分，题目多是句子填空和写单词；
问系统要不要加「报语音 → 纸上写」「报中文 → 纸上写」「句子填空」，要一张能打印的纸。

2026-12-19 家长反馈五件事，全部落到这一版：
  1. 首页看不到入口 → SPA Home/Hall 加入口（不在本脚本里）
  2. 答案直接摆着会抄 → 答案、拍照判题都要家长解锁（/api/parent-pin），
     答案 base64 存 JS，解锁后才写进 DOM；打印答案也要解锁
  3. 要先抄再听、不能照着抄写听写 → 拆成
       · 抄写练习纸（带英文+中文，每个词：英文抄 3 遍、中文抄 2 遍，4 张）
       · 听写纸（只出题号 + 四线格，1 张）
       · 看中文写词纸（只出中文 + 四线格，2 张）
       · 句子填空（2 张）
     打印按钮分开，绝不把词表跟听写纸一起打出来
  4. 有规律顺序不好 → 54 个词 + 23 个句子生成时整体乱序；
     抄写纸、听写纸、手机听音、看中文、答案共用同一套题号
  5. 拍照判题 → 「拍照判题」页签调 /api/paper-grade（视觉大模型先原样转写
     再在服务端比对，不按正确单词纠正），出错词/看不清/潦草都给罚写遍数，
     可打印罚写清单

数据源：src/data/words.json（unit06 的 54 个词）、src/data/sentbank/unit06.json（23 句）、
dist/audio/manifest.json（词 → mp3）。改词表或句子后重跑本脚本即可（会重新乱序）。
"""
import io, json, os, re, html, random, base64

ROOT = os.path.join(os.path.dirname(__file__), '..')
OUT = os.path.join(ROOT, 'public', 'paper', 'u6.html')

words = json.load(io.open(os.path.join(ROOT, 'src/data/words.json'), encoding='utf-8'))
manifest = json.load(io.open(os.path.join(ROOT, 'dist/audio/manifest.json'), encoding='utf-8'))['words']
sent = json.load(io.open(os.path.join(ROOT, 'src/data/sentbank/unit06.json'), encoding='utf-8'))

u6 = [w for w in words if w['unit'] == 'unit06']
assert len(u6) == 54, len(u6)
for w in u6:
    assert w['word'] in manifest, '缺音频: ' + w['word']

# 乱序：每次重新生成都换一套顺序；抄写纸 / 听写纸 / 手机听音 / 看中文 / 答案共用
rng = random.SystemRandom()
order = list(range(len(u6)))
rng.shuffle(order)
items = []
for n, idx in enumerate(order, 1):
    w = u6[idx]
    items.append({'i': n, 'w': w['word'], 'cn': w['cn'], 'a': manifest[w['word']]})


def esc(s):
    return html.escape(s, quote=False)


def blank_sentence(en, targets):
    """把 targets 里的词在句子里挖空；返回带 <i class=bl></i> 的 HTML 和实际挖掉的词"""
    out = html.escape(en, quote=False)
    hit = []
    for t in targets:
        # 允许词尾变化（nod/nodded、joke/jokes）：按词首匹配整词
        pat = re.compile(r'\b' + re.escape(html.escape(t, quote=False)) + r'(s|ed|ing|d)?\b', re.I)
        m = pat.search(out)
        if m:
            out = out[:m.start()] + '<i class="bl"></i>' + out[m.end():]
            hit.append(m.group(0))
    return out, hit


sents_raw = list(sent['sents'])
rng.shuffle(sents_raw)
sents = []
for k, s in enumerate(sents_raw, 1):
    en_html, hit = blank_sentence(s['en'], s['words'])
    sents.append({'i': k, 'id': s['id'], 'h': en_html, 'cn': s['cn'],
                  'full': s['en'], 'words': s['words'], 'hit': hit})

DATA = json.dumps({'items': items, 'sents': sents}, ensure_ascii=False).replace('</', '<\\/')


# ── 抄写纸：每页 14 个词（末页 12）、两栏各 7/6 个；每个词英文抄 3 遍 + 中文抄 2 遍 ──
def copy_block(it):
    return (
        '      <div class="cp">'
        '<div class="cph"><span class="cno">%d</span><b>%s</b><span class="ccn">%s</span></div>'
        '<div class="cpl"><em>英×3</em><span></span><span></span><span></span></div>'
        '<div class="cpl"><em>中×2</em><span></span><span></span></div>'
        '</div>' % (it['i'], esc(it['w']), esc(it['cn']))
    )


COPY_PAGES = [(1, 14), (15, 28), (29, 42), (43, 54)]
copy_sheets = []
for a, b in COPY_PAGES:
    rows = items[a - 1:b]
    half = len(rows) // 2
    left = '\n'.join(copy_block(x) for x in rows[:half])
    right = '\n'.join(copy_block(x) for x in rows[half:])
    copy_sheets.append(f'''<div class="sheet" data-sheet="copy">
      <div class="shead"><span class="stitle">Unit 6 抄写练习（{a}–{b}）</span><span class="smeta">日期 ______　姓名 ______</span></div>
      <div class="snote">先在手机上「词表点读」听一遍、跟读一遍，再照抄：每个英文抄 <b>3</b> 遍、中文抄 <b>2</b> 遍。抄完收起来，再拿听写纸。</div>
      <div class="rule"><b>✍ 书写要求：</b>字写进格子里，不出格、不连笔、不涂改；写错划一道横线重写，不涂黑。写得不工整，听写时整卷会加罚。</div>
      <div class="cols">
        <div class="col">
{left}
        </div>
        <div class="col">
{right}
        </div>
      </div>
    </div>''')
COPY_SHEETS = '\n\n    '.join(copy_sheets)

# ── 听写纸：只听（只有题号 + 四线格，没有中英文）──
RULE = ('<div class="rule"><b>✍ 书写要求（不按要求写，按错算 + 重罚）</b><br>'
        '① 字母写进四线格：不出格、不连笔、不涂改；写错划一道横线重写，不涂黑。'
        '② 写错<b>罚写 5 遍</b>，看不清/涂改认不出<b>罚写 6 遍</b>。'
        '③ 整卷工整分 &lt; 78：错词/看不清每题<b>再加罚 2 遍</b>；&lt; 60 <b>加罚 3 遍</b>。'
        '④ 拍照认不出按错算。</div>')


def listen_rows(a, b):
    return '\n'.join(
        '        <div class="it"><span class="no">%d</span><div class="g4"></div></div>' % i
        for i in range(a, b + 1)
    )


LISTEN_SHEET = (
    '<div class="sheet" data-sheet="listen">\n'
    '      <div class="shead"><span class="stitle">Unit 6 听写纸 · 只听（54 题）</span>'
    '<span class="smeta">日期 ______　对 ____ / 54</span></div>\n'
    '      ' + RULE + '\n'
    '      <div class="cols">\n        <div class="col">\n' + listen_rows(1, 27) + '\n        </div>\n'
    '        <div class="col">\n' + listen_rows(28, 54) + '\n        </div>\n      </div>\n'
    '    </div>'
)


# ── 看中文写词纸：题号 + 中文 + 四线格，两页各 27 题 ──
def zh_rows(rows):
    return '\n'.join(
        '        <div class="zi"><span class="no">%d</span><span class="zc">%s</span><div class="g4"></div></div>'
        % (it['i'], esc(it['cn']))
        for it in rows
    )


zh_sheets = []
for a, b in [(1, 27), (28, 54)]:
    zh_sheets.append(f'''<div class="sheet" data-sheet="zh">
      <div class="shead"><span class="stitle">Unit 6 看中文写词（{a}–{b}）</span><span class="smeta">日期 ______　对 ____ / 27</span></div>
      {RULE}
{zh_rows(items[a - 1:b])}
    </div>''')
ZH_SHEETS = '\n\n    '.join(zh_sheets)


# ── 句子填空（按乱序后的编号）──
def fill_block(rows):
    out = []
    for s in rows:
        out.append(
            '      <div class="fill"><div class="fen"><span class="no">%d</span> %s</div>'
            '<div class="fcn">%s</div></div>'
            % (s['i'], s['h'], esc(s['cn']))
        )
    return '\n'.join(out)


FILL_SHEETS = (
    '<div class="sheet" data-sheet="fill">\n'
    '      <div class="shead"><span class="stitle">Unit 6 句子填空（1–12）</span><span class="smeta">对 ____ / 12</span></div>\n'
    '      <div class="snote">把横线换成正确的单词（<b>词形要变的一起写对</b>）。句子就是课文里的原句。</div>\n'
    + fill_block(sents[:12]) + '\n    </div>\n\n    '
    '<div class="sheet" data-sheet="fill">\n'
    '      <div class="shead"><span class="stitle">Unit 6 句子填空（13–23）</span><span class="smeta">对 ____ / 11</span></div>\n'
    + fill_block(sents[12:]) + '\n    </div>'
)


# ── 答案（家长解锁后才渲染；base64 存在 JS 里，初始 DOM 里没有）──
key_words = '\n        '.join(
    '<span class="kw"><b>%d</b> %s</span>' % (it['i'], esc(it['w'])) for it in items
)
key_sents = '\n        '.join(
    '<div class="ks"><b>%d.</b> %s<span class="ksw">（%s）</span></div>'
    % (s['i'], esc(s['full']), ', '.join(s['hit']) or '—')
    for s in sents
)
key_html = (
    '<div class="card">\n'
    '      <div class="shead"><span class="stitle">答案 · 听写 54 词</span><span class="smeta">家长核对用 · 题号与听写纸一致</span></div>\n'
    '      <div class="keywrap">\n        ' + key_words + '\n      </div>\n'
    '      <div style="height:12px"></div>\n'
    '      <div class="shead"><span class="stitle">答案 · 句子填空</span><span class="smeta">括号里是挖掉的词</span></div>\n'
    '      ' + key_sents + '\n    </div>'
)
KEY_B64 = base64.b64encode(key_html.encode('utf-8')).decode('ascii')

REPL = {
    '__COPY_SHEETS__': COPY_SHEETS,
    '__FILL_SHEETS__': FILL_SHEETS,
    '__LISTEN_SHEET__': LISTEN_SHEET,
    '__ZH_SHEETS__': ZH_SHEETS,
    '__KEY_B64__': KEY_B64,
    '__DATA__': DATA,
}

tpl = io.open(os.path.join(os.path.dirname(__file__), 'paper_u6.tpl.html'), encoding='utf-8').read()
for k, v in REPL.items():
    assert k in tpl, '模板缺少占位符 ' + k
    tpl = tpl.replace(k, v)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
io.open(OUT, 'w', encoding='utf-8', newline='\n').write(tpl)
print('written', OUT, len(tpl))
print('shuffle order:', ' '.join(it['w'] for it in items[:8]), '...')
