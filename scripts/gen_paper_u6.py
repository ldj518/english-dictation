# -*- coding: utf-8 -*-
"""
生成「Unit 6 周末听写练习」静态页 public/paper/u6.html。

家长 2026-12-18：学校讲到 U6、50 分卷考了 2 分，题目多是句子填空和写单词；
问系统要不要加「报语音 → 纸上写」「报中文 → 纸上写」「句子填空」，要一张能打印的纸。

这一页同时是：
  1. 打印纸（听写纸 1 页 + 句子填空 2 页 + 认词表 2 页 + 答案）
  2. 手机报听写（按序号播音频，屏幕只出题号，不露英文）
  3. 手机出中文（屏幕只出中文，让他写英文）
  4. 词表点读

数据源：src/data/words.json（unit06 的 54 个词）、src/data/sentbank/unit06.json（23 句）、
dist/audio/manifest.json（词 → mp3）。改词表或句子后重跑本脚本即可。
"""
import io, json, os, re, html

ROOT = os.path.join(os.path.dirname(__file__), '..')
OUT = os.path.join(ROOT, 'public', 'paper', 'u6.html')

words = json.load(io.open(os.path.join(ROOT, 'src/data/words.json'), encoding='utf-8'))
manifest = json.load(io.open(os.path.join(ROOT, 'dist/audio/manifest.json'), encoding='utf-8'))['words']
sent = json.load(io.open(os.path.join(ROOT, 'src/data/sentbank/unit06.json'), encoding='utf-8'))

u6 = [w for w in words if w['unit'] == 'unit06']
assert len(u6) == 54, len(u6)
for w in u6:
    assert w['word'] in manifest, '缺音频: ' + w['word']

items = [{'i': n, 'w': w['word'], 'cn': w['cn'], 'a': manifest[w['word']]}
         for n, w in enumerate(u6, 1)]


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


sents = []
for k, s in enumerate(sent['sents'], 1):
    en_html, hit = blank_sentence(s['en'], s['words'])
    sents.append({'i': k, 'id': s['id'], 'h': en_html, 'cn': s['cn'],
                  'full': s['en'], 'words': s['words'], 'hit': hit})

DATA = json.dumps({'items': items, 'sents': sents}, ensure_ascii=False).replace('</', '<\\/')

ROWS_COL = 27


def listen_rows(a, b):
    return '\n'.join(
        '      <div class="it"><span class="no">%d</span><span class="ln"></span></div>' % i
        for i in range(a, b + 1)
    )


def fill_block(rows):
    out = []
    for s in rows:
        out.append(
            '      <div class="fill"><div class="fen"><span class="no">%d</span> %s</div>'
            '<div class="fcn">%s</div></div>'
            % (s['i'], s['h'], html.escape(s['cn'], quote=False))
        )
    return '\n'.join(out)


def word_rows(rows):
    out = []
    for it in rows:
        out.append(
            '        <tr><td class="gno">%d</td><td class="gw">%s</td><td class="gc">%s</td><td class="gcp"></td></tr>'
            % (it['i'], html.escape(it['w'], quote=False), html.escape(it['cn'], quote=False))
        )
    return '\n'.join(out)


key_words = '\n'.join(
    '        <span class="kw"><b>%d</b> %s</span>' % (it['i'], html.escape(it['w'], quote=False))
    for it in items
)
key_sents = '\n'.join(
    '        <div class="ks"><b>%d.</b> %s<span class="ksw">（%s）</span></div>'
    % (s['i'], html.escape(s['full'], quote=False), ', '.join(s['hit']) or '—')
    for s in sents
)

REPL = {
    '__LISTEN_A__': listen_rows(1, ROWS_COL),
    '__LISTEN_B__': listen_rows(ROWS_COL + 1, 54),
    '__FILL_A__': fill_block(sents[:12]),
    '__FILL_B__': fill_block(sents[12:]),
    '__WORD_A__': word_rows(items[:ROWS_COL]),
    '__WORD_B__': word_rows(items[ROWS_COL:]),
    '__KEY_WORDS__': key_words,
    '__KEY_SENTS__': key_sents,
    '__DATA__': DATA,
}

tpl = io.open(os.path.join(os.path.dirname(__file__), 'paper_u6.tpl.html'), encoding='utf-8').read()
for k, v in REPL.items():
    tpl = tpl.replace(k, v)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
io.open(OUT, 'w', encoding='utf-8', newline='\n').write(tpl)
print('written', OUT, len(tpl))
