import { accountsList, endpoint, json } from '@/features/sources/transport'

export type ServerSegment = { kind: 'intro' | 'outro'; start: number; end: number }

export function parseServerSegments(response: unknown): ServerSegment[] {
  if (!response || typeof response !== 'object' || !('Items' in response) || !Array.isArray(response.Items)) return []
  const segments: ServerSegment[] = []
  for (const row of response.Items) {
    if (!row || (row.Type !== 'Intro' && row.Type !== 'Outro')) continue
    const { StartTicks: start, EndTicks: end } = row
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) continue
    segments.push({ kind: row.Type === 'Intro' ? 'intro' : 'outro', start: start / 10_000_000, end: end / 10_000_000 })
  }
  return segments.sort((left, right) => left.start - right.start || right.end - left.end)
}

export function isJellyfinID(value: string): boolean {
  return /^[a-f0-9]{32}$/i.test(value.replaceAll('-', ''))
}

export async function loadServerSegments(accountId: string, itemId: string, mediaSourceId: string, signal: AbortSignal) {
  if (!isJellyfinID(itemId) || !isJellyfinID(mediaSourceId)) return []
  const account = (await accountsList()).find(account => account.id === accountId && account.providerId === 'jellyfin')
  if (!account || signal.aborted) return []
  // Jellyfin segments are keyed by the video item's ID, including alternate versions.
  const response = await json<unknown>(account, 'GET', endpoint(account, `MediaSegments/${encodeURIComponent(mediaSourceId)}`), undefined, JSON.parse, {}, signal)
  return parseServerSegments(response)
}

export function activeServerSegment(segments: ServerSegment[], position: number, duration: number): ServerSegment | undefined {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return
  return segments.find(segment => position >= segment.start && position < segment.end && segment.end <= duration + 0.5)
}
