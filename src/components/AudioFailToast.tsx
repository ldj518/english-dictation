import { useEffect, useRef, useState } from 'react'

/**
 * 音频播放失败的全局提示条。
 *
 * 此前播放失败被静默吞掉（用户感知就是「没声音」却查不到原因）。
 * 现在 player.ts 在三处失败点广播 eng-dict-audio-fail 事件：
 *   - load-failed      音频文件加载失败（网络/域名不通）
 *   - autoplay-blocked 自动播放被浏览器拦截（没点过「开始」）
 *   - tts-only         这个词没有真人音频，只能走系统朗读
 *
 * 第三条是 2026-11-21 加的：微信 X5/XWeb 没有英文 TTS 语音包，
 * speechSynthesis 会静默失败（不抛错、不发事件），家长听到的就是「没声音」，
 * 却没有任何线索。这一条提示把「没声音」翻译成「这个词没有真人发音」，
 * 并且给出那条真正管用的出路：在浏览器中打开。
 * 每场只弹一次——它是诊断信息，不是每道题都要提醒的噪音。
 */
export default function AudioFailToast() {
  const [msg, setMsg] = useState<string | null>(null)
  /** tts-only / stalled 只提示一次：一场课里漏一个词和漏十个词，结论是一样的 */
  const ttsShown = useRef(false)
  const stalledShown = useRef(false)

  useEffect(() => {
    let timer: number | undefined
    const onFail = (e: Event) => {
      const kind = (e as CustomEvent<string>).detail
      const wx = /MicroMessenger/i.test(navigator.userAgent)
      let text: string
      if (kind === 'tts-only') {
        if (ttsShown.current) return
        ttsShown.current = true
        text = wx
          ? '⚠️ 这条词没有真人发音，微信读不出来——点右上角「在浏览器中打开」'
          : '⚠️ 这条词只有系统朗读，音色会和别的词不一样'
      } else if (kind === 'stalled') {
        /*
         * 微信 X5 拦自动播放时 play() 既不 resolve 也不 reject，
         * 屏幕上什么提示都没有——孩子就一直干等。这条提示把「没声音」
         * 变成一句可执行的话：点喇叭（真实手势一定能播）。
         */
        if (stalledShown.current) return
        stalledShown.current = true
        text = wx
          ? '⚠️ 没听到声音？点一下屏幕上的 🔊 重听；一直没声音就点右上角用浏览器打开'
          : '⚠️ 没听到声音？点一下屏幕上的 🔊 再听一次'
      } else if (kind === 'load-failed') {
        text = '⚠️ 音频加载失败，请检查网络后重试'
      } else {
        text = '⚠️ 声音被浏览器拦住了，先点一下屏幕再试'
      }
      setMsg(text)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setMsg(null),
        kind === 'tts-only' || kind === 'stalled' ? 6000 : 3500)
    }
    window.addEventListener('eng-dict-audio-fail', onFail)
    return () => {
      window.removeEventListener('eng-dict-audio-fail', onFail)
      window.clearTimeout(timer)
    }
  }, [])

  if (!msg) return null
  return (
    <div
      style={{
        position: 'fixed',
        left: '50%',
        bottom: 78,
        transform: 'translateX(-50%)',
        zIndex: 999,
        background: 'var(--ink)',
        color: '#fff',
        fontSize: 13,
        fontWeight: 600,
        lineHeight: 1.5,
        padding: '10px 16px',
        borderRadius: 12,
        boxShadow: '0 6px 20px rgba(0,0,0,.25)',
        maxWidth: '86vw',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
      role="alert"
    >
      {msg}
    </div>
  )
}
