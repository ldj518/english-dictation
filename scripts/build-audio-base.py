# -*- coding: utf-8 -*-
"""给「小学基础词」补音频（v12.1）。

背景（2026-11-21 家长报告）：
  微信里「开始学习」第一步有声音，第二步起没声音；同一写在 Chrome 里第二步
  有声音但是**机械音**，和第一步明显不同。

  判据就在「机械音」这三个字上：
    第一步（预习卡，教材词）→ manifest 里有 mp3 → 真人音（en-GB-RyanNeural）
    第二步（基础词段，v12 新增的 234 个小学词）→ manifest 里**一条都没有**
      → playWord 走 speakWord → Web Speech 系统 TTS
  而微信 X5/XWeb 内核没有英文 TTS 语音包，speechSynthesis.speak() 静默失败
  不抛错、不触发任何事件——所以微信里是「没声音」，Chrome 里是「机械音」。

修法：把这 234 个词按 w9 同一套流程生成真人音频（edge-tts → 帧级裁掉首尾静音
→ 原始 mp3 帧直拼，不解码重编码，避免滋滋声），追加进 manifest 的 words 映射
与一条 id='base' 的 track（wordFileMap 只扫 track items，不读 words，两个都要写）。

用法：
  py -3 scripts/build-audio-base.py            # 全量（已有音频的跳过）
  py -3 scripts/build-audio-base.py --limit 3  # 只做前 3 个词，验证链路
  py -3 scripts/build-audio-base.py --dry      # 只报告缺多少个，不合成
"""
import hashlib
import io
import json
import os
import sys

import numpy as np
import av

sys.stdout.reconfigure(encoding="utf-8")

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(BASE, "public", "audio")
DATA = os.path.join(BASE, "src", "data")

sys.path.insert(0, r"C:/Users/51183/WorkBuddy/2026-09-26-13-55-46/word-dictation")
import audiogen  # noqa: E402

RATE = 24000
SAMPLES_PER_FRAME = 576          # MPEG-2 LSF Layer III
TRIM_THRESH = 0.006
TRIM_PAD_MS = 60
DUR_MIN, DUR_MAX = 0.30, 3.20
BR_TABLE = {2: 8, 3: 16, 4: 24, 5: 32, 6: 40, 7: 56, 8: 64, 9: 80,
            10: 96, 11: 112, 12: 128, 13: 144, 14: 160}


def key_of(word: str) -> str:
    """必须与 w9 同一算法：同一个词在教材段与基础段拿到同一个文件名"""
    return hashlib.md5(("w9:" + word).encode("utf-8")).hexdigest()[:12]


def mp3_frames(b: bytes):
    frames, i, n = [], 0, len(b)
    while i < n - 4:
        if b[i] == 0xFF and (b[i + 1] & 0xE0) == 0xE0:
            layer = (b[i + 1] >> 1) & 3
            br_i = (b[i + 2] >> 4) & 0xF
            sr_i = (b[i + 2] >> 2) & 3
            pad = (b[i + 2] >> 1) & 1
            if layer == 1 and br_i not in (0, 15) and sr_i != 3:
                br = BR_TABLE.get(br_i)
                if br is not None:
                    flen = 72 * br * 1000 // RATE + pad
                    if i + flen > n:
                        break
                    frames.append((i, i + flen))
                    i += flen
                    continue
        i += 1
    return frames


def voice_bounds(mp3_bytes: bytes):
    chunks = []
    with av.open(io.BytesIO(mp3_bytes)) as c:
        for fr in c.decode(c.streams.audio[0]):
            chunks.append(fr.to_ndarray()[0].copy())
    if not chunks:
        return None
    x = np.concatenate(chunks).astype(np.float32)
    x = x - float(x.mean())
    idx = np.flatnonzero(np.abs(x) > TRIM_THRESH)
    if idx.size == 0:
        return None
    return int(idx[0]), int(idx[-1]), int(x.size)


def trim_mp3(src: bytes, frames, f0: int, f1: int) -> bytes:
    f0 = max(0, f0)
    f1 = min(len(frames) - 1, f1)
    return b"".join(src[a:b] for a, b in frames[f0:f1 + 1])


def mp3_duration(b: bytes) -> float:
    with av.open(io.BytesIO(b)) as c:
        st = c.streams.audio[0]
        return float(st.duration * st.time_base) if st.duration else 0.0


def main():
    limit = 0
    dry = "--dry" in sys.argv
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])

    base = json.load(open(os.path.join(DATA, "basewords.json"), encoding="utf-8"))
    words = [x["word"] for x in base]
    cnof = {x["word"]: x["cn"] for x in base}

    mpath = os.path.join(PUB, "manifest.json")
    manifest = json.load(open(mpath, encoding="utf-8"))
    have = manifest.get("words", {})

    todo = [w for w in words if w not in have]
    print(f"基础词 {len(words)} 个，manifest 已有 {len(words) - len(todo)} 个，待补 {len(todo)}")
    if dry:
        print("样例:", todo[:10])
        return
    if limit:
        todo = todo[:limit]
    if not todo:
        print("无需补音频")
        return

    # ① 原始 TTS（走 audiogen 的本地缓存；缺的才联网）
    src, missing = {}, []
    for w in todo:
        ck = hashlib.md5(("%s|%s|%s|%s" % (audiogen.SRC_FORMAT, audiogen.VOICE_EN,
                                           audiogen.RATE_EN, w)).encode("utf-8")).hexdigest()
        p = os.path.join(audiogen.CACHE, ck + ".mp3")
        if os.path.exists(p) and os.path.getsize(p) > 500:
            src[w] = open(p, "rb").read()
        else:
            missing.append(w)
    print(f"缓存命中 {len(src)}，需联网合成 {len(missing)}")
    if missing:
        got = audiogen.synth(missing, [])
        for w in missing:
            mp3 = got.get((w, "en"))
            if mp3:
                src[w] = mp3
            else:
                print(f"  [缺源] {w}")

    # ② 帧级裁剪 → words/<hash>.mp3
    os.makedirs(os.path.join(PUB, "words"), exist_ok=True)
    ok, bad, total = {}, [], 0
    for w in todo:
        if w not in src:
            bad.append(w)
            continue
        raw = src[w]
        frames = mp3_frames(raw)
        vb = voice_bounds(raw)
        if not frames or vb is None:
            bad.append(w)
            continue
        i0, i1, _ = vb
        pad = RATE * TRIM_PAD_MS // 1000
        f0 = max(0, (i0 - pad) // SAMPLES_PER_FRAME)
        f1 = (i1 + pad) // SAMPLES_PER_FRAME + 1
        out = trim_mp3(raw, frames, f0, f1)
        dur = mp3_duration(out)
        if len(frames) < 10 or not (DUR_MIN <= dur <= DUR_MAX):
            print(f"  [坏] {w}: 帧={len(frames)} 时长={dur:.2f}s")
            bad.append(w)
            continue
        fn = key_of(w) + ".mp3"
        with open(os.path.join(PUB, "words", fn), "wb") as f:
            f.write(out)
        ok[w] = f"words/{fn}"
        total += len(out)
    print(f"生成 {len(ok)} 个，失败 {len(bad)}，共 {total/1024:.0f} KB "
          f"(平均 {total/max(1,len(ok))/1024:.1f} KB/词)")
    if bad:
        print("失败样例:", bad[:10])

    # ③ 写回 manifest：words 映射 + 一条 base track
    manifest.setdefault("words", {}).update(ok)
    tracks = manifest.setdefault("tracks", [])
    bt = next((t for t in tracks if t.get("id") == "base"), None)
    existing = {}
    if bt:
        for it in bt["items"]:
            if it.get("file"):
                existing[it["word"]] = it["file"]
    existing.update(ok)
    items = []
    for i, w in enumerate(words):
        items.append({"no": i + 1, "word": w, "cn": cnof[w], "file": existing.get(w)})
    entry = {
        "id": "base", "kind": "base", "group": "base", "order": 99,
        "label": "小学基础词", "file": None, "seconds": 0,
        "wordCount": len(items), "sections": [], "items": items,
    }
    if bt:
        tracks[tracks.index(bt)] = entry
    else:
        tracks.append(entry)
    json.dump(manifest, open(mpath, "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    n_ok = sum(1 for it in items if it["file"])
    print(f"manifest 已更新：words 共 {len(manifest['words'])} 条，base track {n_ok}/{len(items)} 个词有音频")


if __name__ == "__main__":
    main()
