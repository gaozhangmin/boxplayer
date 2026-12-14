import type { Account } from '@/features/sources/contracts'
import { endpoint, json } from '@/features/sources/transport'
import { nativeCall } from '@/platform/native'
import type { ServerSegment } from './serverSegments'

type Lookup = {
  tvdbId?: number
  tmdbId?: number
  imdbId?: string
  durationMs: number
  season?: number
  episode?: number
  episodeId?: number
  mapping?: string
}

type JellyfinItem = {
  Id?: string
  Type?: string
  ProviderIds?: Record<string, string>
  DisplayOrder?: string
  SeriesId?: string
  ParentIndexNumber?: number
  IndexNumber?: number
  IndexNumberEnd?: number
  MediaSources?: { Id?: string; RunTimeTicks?: number }[]
}

type PlexItem = {
  ratingKey?: string | number
  type?: string
  index?: number
  parentIndex?: number
  grandparentRatingKey?: string | number
  Guid?: { id?: string }[]
  Media?: { id?: string | number; duration?: number; Part?: { key?: string; duration?: number }[] }[]
}

function positiveId(value?: string) {
  return value && /^\d{1,16}$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0
    ? Number(value) : undefined
}

function uniqueId(ids: (number | undefined)[]) {
  const valid = [...new Set(ids.filter((id): id is number => id !== undefined))]
  return valid.length === 1 ? valid[0] : undefined
}

function jellyfinTvdbId(item: JellyfinItem) {
  return uniqueId(Object.entries(item.ProviderIds ?? {}).filter(([name]) => name.toLowerCase() === 'tvdb')
    .map(([, value]) => positiveId(value)))
}

function jellyfinTmdbId(item: JellyfinItem) {
  return uniqueId(Object.entries(item.ProviderIds ?? {}).filter(([name]) => name.toLowerCase() === 'tmdb')
    .map(([, value]) => positiveId(value)))
}

function validImdbId(value?: string) {
  const trimmed = value?.trim().toLowerCase()
  return trimmed && /^tt\d{1,12}$/.test(trimmed) ? trimmed : undefined
}

function jellyfinImdbId(item: JellyfinItem) {
  const valid = [...new Set(Object.entries(item.ProviderIds ?? {}).filter(([name]) => name.toLowerCase() === 'imdb')
    .map(([, value]) => validImdbId(value)).filter((id): id is string => Boolean(id)))]
  return valid.length === 1 ? valid[0] : undefined
}

function plexTvdbId(item: PlexItem) {
  if (!Array.isArray(item.Guid)) return
  return uniqueId(item.Guid.map(guid => positiveId(guid?.id?.match(/^tvdb:\/\/(\d+)$/)?.[1])))
}

function plexTmdbId(item: PlexItem) {
  if (!Array.isArray(item.Guid)) return
  return uniqueId(item.Guid.map(guid => positiveId(guid?.id?.match(/^tmdb:\/\/(\d+)$/)?.[1])))
}

function plexImdbId(item: PlexItem) {
  if (!Array.isArray(item.Guid)) return
  const valid = [...new Set(item.Guid.map(guid => validImdbId(guid?.id?.match(/^imdb:\/\/(tt\d+)$/i)?.[1]))
    .filter((id): id is string => Boolean(id)))]
  return valid.length === 1 ? valid[0] : undefined
}

export function episodeOrder(value?: string) {
  switch (value?.toLowerCase().replace(/[\s_-]/g, '') ?? '') {
    case '': case 'default': case 'defaultorder': return 'default'
    case 'official': case 'officialorder': case 'aired': case 'airedorder': return 'official'
    case 'dvd': case 'altdvd': case 'dvdorder': return 'dvd'
    case 'absolute': case 'absoluteorder': case 'abso': return 'absolute'
    case 'alternate': case 'alternateorder': case 'alttwo': case 'streaming': case 'streamingorder': return 'alternate'
    case 'regional': case 'regionalorder': case 'production': case 'productionorder': return 'regional'
  }
}

function episodeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff
}

async function jellyfinLookup(account: Account, itemId: string, versionId: string, signal: AbortSignal): Promise<Lookup[]> {
  if (!account.userId) return []
  async function item(id: string) {
    if (signal.aborted || !/^[a-zA-Z0-9_-]{1,256}$/.test(id)) return
    const path = `Users/${encodeURIComponent(account.userId!)}/Items/${encodeURIComponent(id)}?Fields=ProviderIds,MediaSources`
    const result = await json<JellyfinItem>(account, 'GET', endpoint(account, path), undefined, JSON.parse, {}, signal)
    return result?.Id === id ? result : undefined
  }
  const detail = await item(itemId)
  if (!detail || (detail.Type !== 'Movie' && detail.Type !== 'Episode') || !Array.isArray(detail.MediaSources)) return []
  const versions = detail.MediaSources.filter(version => version?.Id === versionId)
  const ticks = versions.length === 1 ? versions[0]?.RunTimeTicks : undefined
  if (ticks === undefined || !Number.isSafeInteger(ticks) || ticks <= 0) return []
  const durationMs = Math.floor(ticks / 10_000)
  const id = jellyfinTvdbId(detail)
  if (detail.Type === 'Movie') {
    if (id) return [{ tvdbId: id, durationMs }]
    const movieLookups: Lookup[] = []
    const tmdbId = jellyfinTmdbId(detail)
    if (tmdbId) movieLookups.push({ tmdbId, durationMs })
    const imdbId = jellyfinImdbId(detail)
    if (imdbId) movieLookups.push({ imdbId, durationMs })
    return movieLookups
  }
  const { SeriesId, ParentIndexNumber: season, IndexNumber: episode, IndexNumberEnd: end } = detail
  if (!SeriesId || !episodeNumber(season) || !episodeNumber(episode) || (end ?? episode) !== episode) return []
  const series = await item(SeriesId)
  if (series?.Type !== 'Series') return []
  const mapping = episodeOrder(series.DisplayOrder)
  if (!mapping) return []
  const lookups: Lookup[] = []
  const tvdbId = jellyfinTvdbId(series)
  if (tvdbId) lookups.push({ tvdbId, durationMs, season, episode, episodeId: id, mapping })
  const tmdbId = jellyfinTmdbId(series)
  if (tmdbId) lookups.push({ tmdbId, durationMs, season, episode, mapping })
  const imdbId = jellyfinImdbId(series)
  if (imdbId) lookups.push({ imdbId, durationMs, season, episode, mapping })
  return lookups
}

async function plexLookup(account: Account, itemId: string, versionId: string, signal: AbortSignal): Promise<Lookup[]> {
  async function item(id: string) {
    if (signal.aborted || !/^\d{1,19}$/.test(id)) return
    const result = await json<{ MediaContainer?: { Metadata?: PlexItem[] } }>(
      account, 'GET', endpoint(account, `library/metadata/${id}?includeGuids=1`), undefined, JSON.parse, { Accept: 'application/json' }, signal,
    )
    const rows = result?.MediaContainer?.Metadata
    if (Array.isArray(rows) && rows.length === 1 && String(rows[0]?.ratingKey) === id) return rows[0]
  }
  const detail = await item(itemId)
  if (!detail || !Array.isArray(detail.Media)) return []
  const versions = detail.Media.filter(media => Array.isArray(media?.Part) && media.Part.length === 1 && media.Part[0]?.key
    && String(media.id ?? media.Part[0].key) === versionId)
  const durationMs = versions.length === 1 ? versions[0]?.Part?.[0]?.duration ?? versions[0]?.duration : undefined
  if (durationMs === undefined || !Number.isSafeInteger(durationMs) || durationMs <= 0) return []
  const id = plexTvdbId(detail)
  if (detail.type === 'movie') {
    if (id) return [{ tvdbId: id, durationMs }]
    const movieLookups: Lookup[] = []
    const tmdbId = plexTmdbId(detail)
    if (tmdbId) movieLookups.push({ tmdbId, durationMs })
    const imdbId = plexImdbId(detail)
    if (imdbId) movieLookups.push({ imdbId, durationMs })
    return movieLookups
  }
  const { index: episode, parentIndex: season, grandparentRatingKey: showKey } = detail
  if (detail.type !== 'episode' || !episodeNumber(season) || !episodeNumber(episode) || !showKey) return []
  const show = await item(String(showKey))
  if (show?.type !== 'show') return []
  const lookups: Lookup[] = []
  const tvdbId = plexTvdbId(show)
  if (tvdbId) lookups.push({ tvdbId, durationMs, season, episode, episodeId: id, mapping: 'default' })
  const tmdbId = plexTmdbId(show)
  if (tmdbId) lookups.push({ tmdbId, durationMs, season, episode, mapping: 'default' })
  const imdbId = plexImdbId(show)
  if (imdbId) lookups.push({ imdbId, durationMs, season, episode, mapping: 'default' })
  return lookups
}

export async function loadCommunitySegments(account: Account, itemId: string, versionId: string, signal: AbortSignal) {
  const lookups = account.providerId === 'plex'
    ? await plexLookup(account, itemId, versionId, signal)
    : await jellyfinLookup(account, itemId, versionId, signal)
  for (const lookup of lookups) {
    if (signal.aborted) return []
    const segments = await nativeCall<ServerSegment[]>('community_segment_lookup', { lookup })
    if (segments.length > 0) return segments
  }
  return []
}
