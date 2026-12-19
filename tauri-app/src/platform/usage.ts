import { isNative, nativeCall } from './native'

export async function usage(action: 'open' | 'enable' | 'disable' | 'status' | 'wall' | 'limit' | 'tap' | 'progress', params: { ms?: number; view?: string } = {}) {
  if (!isNative()) return ''
  try {
    return await nativeCall<string>('usage_event', { action, ...params })
  } catch {
    return ''
  }
}

export function trackForeground() {
  const open = () => { if (!document.hidden) void usage('open') }
  open()
  document.addEventListener('visibilitychange', open)
  window.addEventListener('focus', open)
}

export function playbackSampler() {
  let last: { at: number; position: number } | undefined
  let pending = 0
  return (position: number, playing: boolean, speed: number) => {
    const at = performance.now()
    const elapsed = last ? at - last.at : 0
    const delta = last ? position - last.position : 0
    if (playing && delta > 0 && elapsed <= 2000 && delta <= elapsed * Math.max(1, speed) / 1000 + 0.35) {
      pending += elapsed
      if (pending >= 500) {
        void usage('progress', { ms: Math.round(Math.min(pending, 2000)) })
        pending = 0
      }
    } else if (last) {
      pending = 0
      void usage('progress', { ms: 0 })
    }
    last = playing ? { at, position } : undefined
  }
}
