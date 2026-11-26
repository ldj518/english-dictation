import type { AudioItem } from '../types'
import { itemUrl, trackUrl } from './assets'

/**
 * 慢速播放的倍速。
 *
 * 设计决策：**固定值，不乘用户设置**。
 * 早期实现是 `settings.rate * 0.7`，当用户把设置调成 0.75× 时，
 * 慢速会变成 0.525× —— 慢到听不出单词边界，等于没用。
 * 固定 0.6× 才是「听得清但明显更慢」的可用档位。
 */
export const SLOW_RATE = 0.6

/**
 * 计算实际使用的播放倍速。
 * @param slow 是否点了「慢速」
 * @param userRate 用户在设置里的默认倍速
 */
export function resolveRate(slow: boolean, userRate: number): number {
  if (slow) return SLOW_RATE
  // 兜底：设置里出现非法值（0、负、NaN）时回落到 1×，避免播放静音
  if (!Number.isFinite(userRate) || userRate <= 0) return 1
  return Math.min(2, Math.max(0.25, userRate))
}

/** Web Speech API 兜底朗读（离线/网络差时用） */
export function speakWord(word: string, rate = 1) {
  /*
   * 走这条路的词 = 没有真人音频。
   *
   * 微信 X5/XWeb 内核没有英文 TTS 语音包，speechSynthesis.speak() 会
   * **静默失败**：不抛错、不触发 onerror、什么事件都不发，表现就是「没声音」。
   * 2026-11-21 家长报的「第一步有声音、第二步起没声音、Chrome 里是机械音」
   * 就是这条路：基础词段 234 个词当时一个音频文件都没有。
   *
   * 音频补齐之后不该再走到这里；一旦走了，至少让家长看见原因，
   * 而不是以为 App 坏了（每场只提示一次，见 AudioFailToast）。
   */
  try {
    window.dispatchEvent(new CustomEvent('eng-dict-audio-fail', { detail: 'tts-only' }))
  } catch { /* ignore */ }
  try {
    const u = new SpeechSynthesisUtterance(word)
    u.lang = 'en-GB'
    u.rate = rate
    const vs = speechSynthesis.getVoices().filter(v => v.lang.startsWith('en'))
    if (vs.length) u.voice = vs.find(v => /GB|UK/i.test(v.lang + v.name)) || vs[0]
    speechSynthesis.cancel()
    speechSynthesis.speak(u)
  } catch { /* 不支持则静默 */ }
}

export function speechSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

/* ── 音频解锁（微信/iOS 自动播放拦截的根治手段）────────────── */

/**
 * 微信内置浏览器（iOS WKWebView / 安卓 X5）会静默拦截「没有用户手势链条」的
 * audio.play() —— 表现为进入听写页后点了半天没声音，catch 里静默吞掉。
 *
 * 根治：在用户真实点按的处理函数里先调 unlockAudio()：
 * 1) AudioContext 造 1 个静音 sample 并 start（iOS 经典解锁手法）
 * 2) 播一个 44 字节的静音 wav data URI，解锁 <audio> 通道
 * 之后同页面后续的 play() 都在「激活态」里，微信/iOS 放行。
 *
 * ⚠️ 2026-11-21 修：**每次点按都要真的执行一次，不能只做一次**。
 *
 * 旧实现有个模块级 `_unlocked` 早退：第一次解锁成功后，后面所有调用直接 return。
 * 后果是闯关第 1 关（见词听音）有声音、从第 2 关（听音选义）起全程没声音——
 * 每关的「▶ 点我开始」都因为 `_unlocked === true` 什么都没干，
 * 而微信对**新页面里新建的 Audio 元素**是按最近一次手势窗口放行的。
 * 家长的原话：「第一步有声音，到第二步就没声音，后面的几步也没有」。
 *
 * 现在改成：每次调用都（在 250ms 节流内）真的播一次静音样本；
 * AudioContext 复用同一个实例、每次在手势栈里 resume（反复 new 会耗尽 iOS 的
 * AudioContext 上限，超过 4 个之后所有音频都哑）。
 */
const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'

/** 复用同一个 AudioContext：iOS 对同时存在的 ctx 数量有硬上限 */
let _ctx: AudioContext | null = null
/** 节流：同一次点击可能触发多个 unlock（按钮 + 冒泡），250ms 内只做一次 */
let _lastUnlock = 0

export function unlockAudio() {
  const now = Date.now()
  if (now - _lastUnlock < 250) return
  _lastUnlock = now
  try {
    // ① AudioContext 静音样本解锁（每次手势里 resume，别关闭——关闭后要新建）
    const AC: typeof AudioContext | undefined =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (AC) {
      if (!_ctx || _ctx.state === 'closed') _ctx = new AC()
      const ctx = _ctx
      try {
        void ctx.resume?.().catch?.(() => { /* ignore */ })
        const buf = ctx.createBuffer(1, 1, 22050)
        const src = ctx.createBufferSource()
        src.buffer = buf
        src.connect(ctx.destination)
        src.start(0)
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  try {
    // ② <audio> 元素解锁（44 字节静音 wav）——每次都播，刷新手势窗口
    const a = new Audio(SILENT_WAV)
    a.preload = 'auto'
    void a.play().catch(() => { /* ignore */ })
  } catch { /* ignore */ }
}

/** 预加载缓存 */
const cache = new Map<string, HTMLAudioElement>()

/** 缓存上限，防止长会话内存膨胀（每条约 40KB，200 条约 8MB） */
const CACHE_MAX = 220

function getAudio(src: string): HTMLAudioElement {
  let a = cache.get(src)
  if (!a) {
    a = new Audio(src)
    a.preload = 'auto'
    // LRU：超限时淘汰最早的一条
    if (cache.size >= CACHE_MAX) {
      const first = cache.keys().next().value
      if (first) {
        const old = cache.get(first)
        try { old?.pause() } catch { /* ignore */ }
        cache.delete(first)
      }
    }
    cache.set(src, a)
  }
  return a
}

/** 预取一个词（不播放），用于提前缓冲下一题 */
export function prefetch(item: AudioItem) {
  const url = itemUrl(item)
  if (url) {
    const a = getAudio(url)
    try { a.load() } catch { /* ignore */ }
  }
}

/** 批量预取某任务接下来的 N 个词 */
export function prefetchAhead(items: AudioItem[], from: number, n = 3) {
  for (let i = from + 1; i <= Math.min(items.length - 1, from + n); i++) {
    prefetch(items[i])
  }
}

export function preload(src: string) {
  const a = getAudio(src)
  try { a.load() } catch { /* ignore */ }
}

/**
 * 播放一个词的音频。
 *
 * 关键：**每次播放都用独立的 Audio 元素**，不复用缓存里的同一个元素。
 * 原因（真实踩坑）：缓存复用元素时，如果上一个 play() 还没结束就再次调用
 * play()，浏览器会抛 AbortError 并忽略这次播放；而「慢速」按钮恰恰是在
 * 自动播报还没结束时被点到的 —— 于是表现为「点了没反应」。
 *
 * 代价：每词新建一个 Audio 对象，但音频文件本身走 HTTP 缓存（R2 已设
 * Cache-Control），不会重复下载，开销可忽略。
 *
 * @param item 词条（file 为 null 时回退到 Web Speech）
 * @param rate 播放倍速
 */
export function playWord(item: AudioItem, rate = 1): Promise<void> {
  return new Promise(resolve => {
    const url = itemUrl(item)
    if (!url) {
      speakWord(item.word, rate)
      resolve()
      return
    }
    // 先把正在播放的都停掉，避免声音叠在一起
    pauseAll()
    const a = new Audio(url)
    a.preload = 'auto'
    // 倍速必须在 play() 之前设好，否则部分浏览器会忽略
    a.playbackRate = rate
    a.defaultPlaybackRate = rate
    live.add(a)
    let settled = false
    /** 静音检测：微信里 play() 被拦时既不 resolve 也不 reject，只能靠「有没有真的走」判断 */
    let hangTimer: ReturnType<typeof setTimeout> | undefined
    const done = () => {
      if (settled) return
      settled = true
      if (hangTimer) clearTimeout(hangTimer)
      live.delete(a)
      a.onended = null
      a.onerror = null
      resolve()
    }
    a.onended = done
    a.onerror = () => {
      live.delete(a)
      if (hangTimer) clearTimeout(hangTimer)
      // 音频加载失败：记录原因 + 广播给 UI（toast 提示），再 Web Speech 兜底
      lastError = 'load-failed'
      try { window.dispatchEvent(new CustomEvent('eng-dict-audio-fail', { detail: 'load-failed' })) } catch { /* ignore */ }
      if (!settled) { settled = true; speakWord(item.word, rate); resolve() }
    }
    a.play().catch(() => {
      // 自动播放被拦：抛错也要 resolve，否则调用方会一直等待
      if (!settled) {
        // 记录一次失败 + 广播，交给上层提示
        lastError = 'autoplay-blocked'
        try { window.dispatchEvent(new CustomEvent('eng-dict-audio-fail', { detail: 'autoplay-blocked' })) } catch { /* ignore */ }
        settled = true
        live.delete(a)
        resolve()
      }
    })
    /*
     * 微信 X5 的静默拦截：play() 返回的 Promise **永远 pending**，
     * 既不 resolve 也不 reject —— 没有异常、没有 onerror、也没有声音。
     * 家长看到的就是「点了没反应 / 没声音」，而我们这边一条日志都没有。
     *
     * 所以 1.2 秒后自己看一眼：currentTime 还是 0 说明这一声根本没响
     * （正常单词音频 1 秒内必有声，网络慢到 1.2 秒没起来的也该提示重试）。
     * 广播 stalled，由 AudioFailToast 提示孩子点一下 🔊 重听——
     * 点喇叭是真实手势，一定能播出来，这条提示本身就是自愈入口。
     */
    hangTimer = setTimeout(() => {
      if (settled) return
      if (a.currentTime > 0) return
      /*
       * readyState < 2 = 元数据都还没到，那是网络慢，不是「被拦住」。
       * 这时候弹「没听到声音」是误报，孩子跟着点喇叭也还是空的。
       * 只有「数据已经能播了、时间轴却没走」才是真的没响。
       */
      if (a.readyState < 2) return
      lastError = 'stalled'
      try { window.dispatchEvent(new CustomEvent('eng-dict-audio-fail', { detail: 'stalled' })) } catch { /* ignore */ }
    }, 1200)
    // 兜底：极端情况下 onended 不触发（流中断），按音频时长兜底收尾
    a.onloadedmetadata = () => {
      const dur = isFinite(a.duration) && a.duration > 0 ? a.duration : 2
      const ms = Math.max(300, (dur / Math.max(0.25, rate)) * 1000 + 400)
      setTimeout(done, ms)
    }
  })
}

/** 正在播放的元素集合 */
const live = new Set<HTMLAudioElement>()

/** 最近一次播放失败原因（供 UI 判断是否需要提示用户） */
let lastError: string | null = null
export function takeLastError(): string | null {
  const e = lastError
  lastError = null
  return e
}

/** 只暂停正在播放的元素（不影响预取缓存） */
export function pauseAll() {
  live.forEach(a => {
    try { a.pause(); a.currentTime = 0 } catch { /* ignore */ }
  })
  live.clear()
}

export function stopAll() {
  try { speechSynthesis.cancel() } catch { /* ignore */ }
  pauseAll()
  cache.forEach(a => { try { a.pause(); a.currentTime = 0 } catch { /* ignore */ } })
}

/** 整轨播放器：包一层，用于「连续播放」模式 */
export class TrackPlayer {
  audio: HTMLAudioElement
  private _onTime?: (t: number) => void

  constructor(trackFile: string) {
    this.audio = new Audio(trackUrl(trackFile))
    this.audio.preload = 'auto'
    this.audio.ontimeupdate = () => this._onTime?.(this.audio.currentTime)
  }

  onTime(cb: (t: number) => void) { this._onTime = cb }

  async play() {
    try { await this.audio.play() } catch { /* 需手势 */ }
  }
  pause() { this.audio.pause() }
  seek(sec: number) { try { this.audio.currentTime = sec } catch { /* ignore */ } }
  setRate(r: number) { this.audio.playbackRate = r }
  get current() { return this.audio.currentTime }
  get duration() { return this.audio.duration || 0 }

  destroy() {
    try { this.audio.pause() } catch { /* ignore */ }
    this.audio.ontimeupdate = null
  }
}
