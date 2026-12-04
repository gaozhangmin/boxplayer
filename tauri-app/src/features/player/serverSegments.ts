import { accountsList, endpoint, json } from '@/features/sources/transport'

export type ServerSegment = { kind: 'intro' | 'outro' | 'recap'; start: number; end: number }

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

export async function loadServerSegments(accountId: string, itemId: string, mediaSourceId: string, signal: AbortSignal) {
  const jellyfin = isJellyfinID(itemId) && isJellyfinID(mediaSourceId)
  const plex = /^[0-9]+$/.test(itemId)
  if (!jellyfin && !plex) return []
  const account = (await accountsList()).find(account => account.id === accountId)
  if (!account || signal.aborted) return []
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
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return
  return segments.find(segment => position >= segment.start && position < segment.end && segment.end <= duration + 0.5)
}
