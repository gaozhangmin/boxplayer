import {nativeFetch as fetch} from '@/features/media/nativeHttp'
import {musicPlaybackSource} from '@/features/music/playbackSource'
import type { IPageMusicTrack } from '../../store/appstore'
import { getCachedBeatMap, setCachedBeatMap, type CachedBeatMap } from './BeatMapCache'
import { analyzeBeatInWorker } from './beatAnalysisWorker'

export interface BeatAnalysisResult extends CachedBeatMap {
  cacheHit: boolean
}

function abortError() {
  const err = new Error('节奏分析已停止')
  err.name = 'AbortError'
  return err
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError()
}

function requireCompleteAudio(response: Response, size: number) {
  if (!size) throw new Error('音频内容为空')
  const range = response.headers.get('Content-Range')
  if (response.status !== 206 && !range) return
  const match = range?.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i)
  const start = Number(match?.[1]), end = Number(match?.[2]), total = Number(match?.[3])
  if (!match || ![start,end,total].every(Number.isSafeInteger) || start !== 0 || total <= 0 || end !== total - 1 || size !== total) {
    throw new Error('未取得完整音频，请稍后重试分析')
  }
}

async function decodeAudioDataWithAbort(ctx: AudioContext, buf: ArrayBuffer, signal?: AbortSignal) {
  throwIfAborted(signal)
  if (!signal) return ctx.decodeAudioData(buf.slice(0))
  let onAbort: (() => void) | null = null
  const aborted = new Promise<AudioBuffer>((_, reject) => {
    onAbort = () => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([ctx.decodeAudioData(buf.slice(0)), aborted])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

export async function analyzeAudioElementBeat(audioEl: HTMLAudioElement, track: IPageMusicTrack | undefined | null, mode: 'mr' | 'dj', duration = 0, signal?: AbortSignal): Promise<BeatAnalysisResult> {
  return analyzeAudioSourceBeat({url:audioEl.src},track,mode,duration,signal)
}

export async function analyzeAudioSourceBeat(source:{url:string;headers?:Record<string,string>}, track:IPageMusicTrack|undefined|null, mode:'mr'|'dj', duration=0, signal?:AbortSignal):Promise<BeatAnalysisResult>{
  if(!track||!musicPlaybackSource(track))throw new Error('当前歌曲不是可分析的自有音频')
  throwIfAborted(signal)
  const cached = await getCachedBeatMap(track, mode, duration)
  throwIfAborted(signal)
  if (cached) return { ...cached, cacheHit: true }
  if (!source.url) throw new Error('当前音频没有可分析地址')
  throwIfAborted(signal)
  const res = await fetch(source.url, { signal,headers:source.headers })
  if(!res.ok)throw new Error(`音频读取失败 (${res.status})`)
  const buf = await res.arrayBuffer()
  throwIfAborted(signal)
  requireCompleteAudio(res, buf.byteLength)
  const ctx = new AudioContext()
  try {
    const audio = await decodeAudioDataWithAbort(ctx, buf, signal)
    throwIfAborted(signal)
    const result = await analyzeBeatInWorker(audio, mode, signal)
    throwIfAborted(signal)
    await setCachedBeatMap(track, mode, audio.duration || duration, result)
    return { ...result, mode, duration: audio.duration || duration, updatedAt: Date.now(), cacheHit: false }
  } finally {
    await ctx.close().catch(() => {})
  }
}
