import type { Account } from '@/features/sources/contracts'
import { endpoint, json } from '@/features/sources/transport'
import { nativeCall } from '@/platform/native'
import type { ServerSegment } from './serverSegments'

type Lookup = {
  tvdbId: number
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

function plexTvdbId(item: PlexItem) {
  if (!Array.isArray(item.Guid)) return
  return uniqueId(item.Guid.map(guid => positiveId(guid?.id?.match(/^tvdb:\/\/(\d+)$/)?.[1])))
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

async function jellyfinLookup(account: Account, itemId: string, versionId: string, signal: AbortSignal): Promise<Lookup | undefined> {
  if (!account.userId) return
  async function item(id: string) {
    if (signal.aborted || !/^[a-zA-Z0-9_-]{1,256}$/.test(id)) return
    const path = `Users/${encodeURIComponent(account.userId!)}/Items/${encodeURIComponent(id)}?Fields=ProviderIds,MediaSources`
    const result = await json<JellyfinItem>(account, 'GET', endpoint(account, path), undefined, JSON.parse, {}, signal)
    return result?.Id === id ? result : undefined
  }
  const detail = await item(itemId)
  if (!detail || (detail.Type !== 'Movie' && detail.Type !== 'Episode') || !Array.isArray(detail.MediaSources)) return
  const versions = detail.MediaSources.filter(version => version?.Id === versionId)
  const ticks = versions.length === 1 ? versions[0]?.RunTimeTicks : undefined
  if (ticks === undefined || !Number.isSafeInteger(ticks) || ticks <= 0) return
  const durationMs = Math.floor(ticks / 10_000)
  const id = jellyfinTvdbId(detail)
  if (detail.Type === 'Movie') return id ? { tvdbId: id, durationMs } : undefined
  const { SeriesId, ParentIndexNumber: season, IndexNumber: episode, IndexNumberEnd: end } = detail
  if (!SeriesId || !episodeNumber(season) || !episodeNumber(episode) || (end ?? episode) !== episode) return
  const series = await item(SeriesId)
  if (series?.Type !== 'Series') return
  const tvdbId = jellyfinTvdbId(series)
  const mapping = episodeOrder(series.DisplayOrder)
  if (tvdbId && mapping) return { tvdbId, durationMs, season, episode, episodeId: id, mapping }
}

async function plexLookup(account: Account, itemId: string, versionId: string, signal: AbortSignal): Promise<Lookup | undefined> {
  async function item(id: string) {
    if (signal.aborted || !/^\d{1,19}$/.test(id)) return
    const result = await json<{ MediaContainer?: { Metadata?: PlexItem[] } }>(
      account, 'GET', endpoint(account, `library/metadata/${id}?includeGuids=1`), undefined, JSON.parse, { Accept: 'application/json' }, signal,
    )
    const rows = result?.MediaContainer?.Metadata
    if (Array.isArray(rows) && rows.length === 1 && String(rows[0]?.ratingKey) === id) return rows[0]
  }
  const detail = await item(itemId)
  if (!detail || !Array.isArray(detail.Media)) return
  const versions = detail.Media.filter(media => Array.isArray(media?.Part) && media.Part.length === 1 && media.Part[0]?.key
    && String(media.id ?? media.Part[0].key) === versionId)
  const durationMs = versions.length === 1 ? versions[0]?.Part?.[0]?.duration ?? versions[0]?.duration : undefined
  const id = plexTvdbId(detail)
  if (!id || durationMs === undefined || !Number.isSafeInteger(durationMs) || durationMs <= 0) return
  if (detail.type === 'movie') return { tvdbId: id, durationMs }
  const { index: episode, parentIndex: season, grandparentRatingKey: showKey } = detail
  if (detail.type !== 'episode' || !episodeNumber(season) || !episodeNumber(episode) || !showKey) return
  const show = await item(String(showKey))
  const tvdbId = show?.type === 'show' ? plexTvdbId(show) : undefined
  if (tvdbId) return { tvdbId, durationMs, season, episode, episodeId: id, mapping: 'default' }
}

export async function loadCommunitySegments(account: Account, itemId: string, versionId: string, signal: AbortSignal) {
  const lookup = account.providerId === 'plex'
    ? await plexLookup(account, itemId, versionId, signal)
    : await jellyfinLookup(account, itemId, versionId, signal)
  if (!lookup || signal.aborted) return []
  return nativeCall<ServerSegment[]>('community_segment_lookup', { lookup })
}
