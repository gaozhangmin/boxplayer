import { accountsList, endpoint, json } from '@/features/sources/transport'
import type { Account } from '@/features/sources/contracts'
import { loadCommunitySegments } from './communitySegments'

import type { PlaybackSkipMode } from '@/platform/contracts'

export type ServerSegment = { kind: 'intro' | 'outro' | 'recap'; start: number; end: number; isToEnd?: boolean }

export type SkipPrompt = {
  id: string
  kind: 'intro' | 'outro' | 'recap'
  action: { type: 'seek'; target: number } | { type: 'nextItem' }
}

export type SegmentSkipEvaluation =
  | { type: 'none' }
  | { type: 'prompt'; prompt: SkipPrompt }
  | { type: 'auto'; prompt: SkipPrompt }

export function parseServerSegments(response: unknown): ServerSegment[] {
  if (!response || typeof response !== 'object' || !('Items' in response) || !Array.isArray(response.Items)) return []
  const segments: ServerSegment[] = []
  for (const row of response.Items) {
    if (!row || (row.Type !== 'Intro' && row.Type !== 'Outro' && row.Type !== 'Recap')) continue
    const { StartTicks: start, EndTicks: end } = row
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) continue
    const kind = row.Type === 'Intro' ? 'intro' : row.Type === 'Outro' ? 'outro' : 'recap'
    segments.push({ kind, start: start / 10_000_000, end: end / 10_000_000 })
  }
  return segments.sort((left, right) => left.start - right.start || right.end - left.end)
}

export function isJellyfinID(value: string): boolean {
  return /^[a-f0-9]{32}$/i.test(value.replaceAll('-', ''))
}

type PlexMarker = { type?: string; startTimeOffset?: number; endTimeOffset?: number }
type PlexMarkerItem = {
  ratingKey?: number | string
  Media?: { id?: number | string; Part?: { key?: string }[] }[]
  Marker?: PlexMarker[]
}

function plexSegments(item: PlexMarkerItem | undefined, itemId: string, mediaSourceId: string): ServerSegment[] {
  if (!item || String(item.ratingKey) !== itemId || !Array.isArray(item.Media) || item.Media.length !== 1) return []
  const media = item.Media[0]
  const parts = media?.Part
  if (!media || !Array.isArray(parts) || parts.length !== 1 || !parts[0]?.key ||
      String(media.id ?? parts[0].key) !== mediaSourceId || !Array.isArray(item.Marker)) return []
  const segments: ServerSegment[] = []
  for (const marker of item.Marker) {
    if (marker?.type !== 'intro' && marker?.type !== 'credits') continue
    const { startTimeOffset: start, endTimeOffset: end } = marker
    if (typeof start !== 'number' || typeof end !== 'number' ||
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) continue
    segments.push({ kind: marker.type === 'intro' ? 'intro' : 'outro', start: start / 1000, end: end / 1000 })
  }
  return segments.sort((left, right) => left.start - right.start || right.end - left.end)
}

type EmbyChapter = { MarkerType?: string; Name?: string; StartPositionTicks?: number }
type EmbyChapterItem = {
  Id?: string
  Chapters?: EmbyChapter[]
  MediaSources?: { Id?: string; Chapters?: EmbyChapter[] }[]
}

function embySegments(item: EmbyChapterItem, itemId: string, mediaSourceId: string): ServerSegment[] {
  if (item?.Id !== itemId || !Array.isArray(item.MediaSources)) return []
  const sources = item.MediaSources.filter(source => source?.Id === mediaSourceId)
  if (sources.length !== 1) return []
  const chapters = sources[0]?.Chapters ?? (item.MediaSources.length === 1 ? item.Chapters : undefined)
  if (!Array.isArray(chapters)) return []
  const position = (match: (chapter: EmbyChapter) => boolean) => {
    const markers = chapters.filter(chapter => chapter && match(chapter))
    const ticks = markers.length === 1 ? markers[0]?.StartPositionTicks : undefined
    return typeof ticks === 'number' && Number.isSafeInteger(ticks) && ticks >= 0 ? ticks : undefined
  }
  const segments: ServerSegment[] = []
  const introStart = position(chapter => chapter.MarkerType === 'IntroStart')
  const introEnd = position(chapter => chapter.MarkerType === 'IntroEnd')
  const recapStart = position(chapter => chapter.Name === 'Recap (TheIntroDB)')
  const recapEnd = position(chapter => chapter.Name === 'Recap End (TheIntroDB)')
  if (introStart !== undefined && introEnd !== undefined && introEnd > introStart) {
    segments.push({ kind: 'intro', start: introStart / 10_000_000, end: introEnd / 10_000_000 })
  }
  if (recapStart !== undefined && recapEnd !== undefined && recapEnd > recapStart) {
    segments.push({ kind: 'recap', start: recapStart / 10_000_000, end: recapEnd / 10_000_000 })
  }
  return segments.sort((left, right) => left.start - right.start)
}

export async function loadServerSegments(accountId: string, itemId: string, mediaSourceId: string, signal: AbortSignal, communityEnabled = false) {
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(itemId)) return []
  const account = (await accountsList()).find(account => account.id === accountId)
  if (!account || signal.aborted || !['emby', 'jellyfin', 'plex'].includes(account.providerId)) return []
  const native = await loadNativeSegments(account, itemId, mediaSourceId, signal).catch(error => {
    if (communityEnabled) return []
    throw error
  })
  if (native.length || !communityEnabled || signal.aborted) return native
  return loadCommunitySegments(account, itemId, mediaSourceId, signal)
}

async function loadNativeSegments(account: Account, itemId: string, mediaSourceId: string, signal: AbortSignal) {
  const jellyfin = isJellyfinID(itemId) && isJellyfinID(mediaSourceId)
  const plex = /^[0-9]+$/.test(itemId)
  if (account.providerId === 'emby' && account.userId) {
    const path = `Users/${encodeURIComponent(account.userId)}/Items/${encodeURIComponent(itemId)}?Fields=Chapters,MediaSources`
    const result = await json<EmbyChapterItem>(account, 'GET', endpoint(account, path), undefined, JSON.parse, {}, signal)
    return embySegments(result, itemId, mediaSourceId)
  }
  if (plex && account.providerId === 'plex') {
    const response = await json<{ MediaContainer?: { Metadata?: PlexMarkerItem[] } }>(account, 'GET',
      endpoint(account, `library/metadata/${itemId}?includeMarkers=1`), undefined, JSON.parse, { Accept: 'application/json' }, signal)
    const rows = response?.MediaContainer?.Metadata
    return Array.isArray(rows) && rows.length === 1 ? plexSegments(rows[0], itemId, mediaSourceId) : []
  }
  if (!jellyfin || account.providerId !== 'jellyfin') return []
  // Jellyfin segments are keyed by the video item's ID, including alternate versions.
  const response = await json<unknown>(account, 'GET', endpoint(account, `MediaSegments/${encodeURIComponent(mediaSourceId)}`), undefined, JSON.parse, {}, signal)
  return parseServerSegments(response)
}

export function activeServerSegment(segments: ServerSegment[], position: number, duration: number): ServerSegment | undefined {
  if (!Array.isArray(segments) || !Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return
  return segments.find(segment => position >= segment.start && position < segment.end && segment.end <= duration + 0.5)
}

export function evaluateSkipSegment(options: {
  segments: ServerSegment[]
  consumedIds: ReadonlySet<string>
  position: number
  duration: number
  introMode: PlaybackSkipMode
  recapMode: PlaybackSkipMode
  outroMode: PlaybackSkipMode
  defaultIntroSeconds: number
  defaultOutroSeconds: number
  loadingSegments: boolean
  allowFallbackIntro: boolean
}): SegmentSkipEvaluation {
  const {
    segments, consumedIds, position, duration,
    introMode, recapMode, outroMode,
    defaultIntroSeconds, defaultOutroSeconds,
    loadingSegments, allowFallbackIntro,
  } = options
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0 || position < 0 || position >= duration) {
    return { type: 'none' }
  }
  const modeFor = (kind: ServerSegment['kind']) =>
    kind === 'intro' ? introMode : kind === 'recap' ? recapMode : outroMode

  for (const segment of segments) {
    if (position < segment.start || position >= segment.end || segment.end > duration + 0.5) continue
    const id = `seg-${segment.kind}-${Math.round(segment.start * 1000)}-${Math.round(segment.end * 1000)}`
    if (consumedIds.has(id)) continue
    const mode = modeFor(segment.kind)
    if (mode === 'off') continue
    const target = Math.min(segment.end, duration)
    if (!segment.isToEnd && target - position < 1) continue
    const prompt: SkipPrompt = {
      id,
      kind: segment.kind,
      action: segment.kind === 'outro' && segment.isToEnd ? { type: 'nextItem' } : { type: 'seek', target },
    }
    return mode === 'auto' ? { type: 'auto', prompt } : { type: 'prompt', prompt }
  }

  if (loadingSegments) return { type: 'none' }

  const hasPreciseIntro = segments.some(s => (s.kind === 'intro' || s.kind === 'recap') && s.start < duration && s.end <= duration + 0.5)
  if (allowFallbackIntro && !hasPreciseIntro && defaultIntroSeconds > 0 && introMode !== 'off'
      && defaultIntroSeconds + 10 < duration && defaultIntroSeconds - position >= 1) {
    const id = `fallback-intro-${defaultIntroSeconds}`
    if (!consumedIds.has(id)) {
      const prompt: SkipPrompt = { id, kind: 'intro', action: { type: 'seek', target: defaultIntroSeconds } }
      return introMode === 'auto' ? { type: 'auto', prompt } : { type: 'prompt', prompt }
    }
  }

  const hasPreciseOutro = segments.some(s => s.kind === 'outro' && s.start < duration && s.end <= duration + 0.5)
  if (!hasPreciseOutro && defaultOutroSeconds > 0 && outroMode !== 'off'
      && duration > defaultOutroSeconds && duration - position <= defaultOutroSeconds) {
    const id = `fallback-outro-${defaultOutroSeconds}`
    if (!consumedIds.has(id)) {
      const prompt: SkipPrompt = { id, kind: 'outro', action: { type: 'nextItem' } }
      return outroMode === 'auto' ? { type: 'auto', prompt } : { type: 'prompt', prompt }
    }
  }

  return { type: 'none' }
}
