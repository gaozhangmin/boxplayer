import { isNative, nativeCall } from './native'
import type { PlaybackSource, PlayerSnapshot } from './contracts'

export interface PlaybackDiagnosticSettings {
  enabled: boolean
  lastId: string | null
  recentFailures?: {
    diagnosticId: string
    playbackSessionId: string | null
    occurredAtMs: number
    failureStep: string
    httpStatus: number | null
    mpvError: number | null
  }[]
}

export async function usage(action: 'open' | 'enable' | 'disable' | 'status' | 'wall' | 'limit' | 'tap' | 'progress' | 'feature_used' | 'success' | 'player_failed', params: { ms?: number; view?: string; source?: string } = {}) {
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

function usagePlaybackSource(media: PlayerSnapshot): PlaybackSource {
  switch (media.playbackSource) {
    case 'media_server': case 'nas': case 'cloud': case 'local': case 'web': case 'unknown':
      return media.playbackSource
    default:
      // Older native snapshots can prove a negotiated media-server context,
      // but a display title or quality label alone is not a source category.
      return media.playbackSource === undefined && media.serverPlayback ? 'media_server' : 'unknown'
  }
}

export function trackQuality() {
  let session = ''
  let started: number | undefined
  let reported = false
  const used = new Set<string>()
  return (media: PlayerSnapshot) => {
    // IDs may be remapped after a source refresh. The native session survives retries.
    const key = media.sessionId || JSON.stringify([media.itemId])
    if (key !== session) {
      session = key
      started = media.state === 'loading' ? performance.now() : undefined
      reported = false
      used.clear()
    }
    const playing = media.state === 'playing' && !media.buffering && media.position > 0
    if (!reported && (playing || media.state === 'error')) {
      const source = usagePlaybackSource(media)
      const ms = playing && started !== undefined ? Math.round(performance.now() - started) : undefined
      const view = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(media.sessionId)
        ? media.sessionId : undefined
      void usage(playing ? 'success' : 'player_failed', { source, ms, ...(view && { view }) })
      reported = true
    }
    if (!playing) return
    const feature = (source: string) => {
      if (used.has(source)) return
      used.add(source)
      void usage('feature_used', { source })
    }
    if (media.speed > 0 && media.speed !== 1) feature('playback_speed')
    if (media.captions?.primary || media.captions?.secondary) feature('subtitles')
  }
}
