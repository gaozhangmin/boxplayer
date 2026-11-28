/** Detach abandoned WebKit requests before handing the same source to another engine. */
export function releaseWebAudio(audio: HTMLAudioElement | undefined) {
  if (!audio) return
  audio.onloadedmetadata = null
  audio.onerror = null
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
}

export function prepareWebAudio(audio: HTMLAudioElement, url: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      audio.onloadedmetadata = null
      audio.onerror = null
      if (error) reject(error)
      else resolve()
    }
    const abort = () => finish(new Error('音乐会话已变化'))
    const timer = setTimeout(() => finish(new Error('WebView 音频解码超时')), 2000)
    signal.addEventListener('abort', abort, {once: true})
    if (signal.aborted) { abort(); return }
    audio.onloadedmetadata = () => finish()
    audio.onerror = () => finish(new Error('WebView 不支持此音频格式'))
    try {
      audio.preload = 'auto'
      audio.crossOrigin = 'anonymous'
      audio.src = url
    } catch (error) { finish(error instanceof Error ? error : new Error('WebView 音频加载失败')) }
  })
}
