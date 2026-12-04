import { expect, it, vi } from 'vitest'
import { accountsList, json } from '@/features/sources/transport'
import { activeServerSegment, loadServerSegments, parseServerSegments } from '@/features/player/serverSegments'
import { nativeCall } from '@/platform/native'

vi.mock('@/platform/native', async original => ({
  ...await original<typeof import('@/platform/native')>(), nativeCall: vi.fn(),
}))

vi.mock('@/features/sources/transport', async original => ({
  ...await original<typeof import('@/features/sources/transport')>(),
  accountsList: vi.fn(),
  json: vi.fn(),
}))

it('converts valid intro, outro and recap timings and uses a half-open interval', () => {
  const segments = parseServerSegments({ Items: [
    { Type: 'Outro', StartTicks: 600_000_000, EndTicks: 620_000_000 },
    { Type: 'Intro', StartTicks: 40_000_000, EndTicks: 90_000_000 },
    { Type: 'Intro', StartTicks: -1, EndTicks: 10 },
    { Type: 'Outro', StartTicks: 90_000_000, EndTicks: 90_000_000 },
    { Type: 'Recap', StartTicks: 10_000_000, EndTicks: 20_000_000 },
    { Type: 'Preview', StartTicks: 20_000_000, EndTicks: 40_000_000 },
  ] })
  expect(segments).toEqual([{ kind: 'recap', start: 1, end: 2 }, { kind: 'intro', start: 4, end: 9 }, { kind: 'outro', start: 60, end: 62 }])
  expect(activeServerSegment(segments, 1.5, 70)?.kind).toBe('recap')
  expect(activeServerSegment(segments, 2, 70)).toBeUndefined()
  expect(activeServerSegment(segments, 4, 70)?.end).toBe(9)
  expect(activeServerSegment(segments, 9, 70)).toBeUndefined()
  expect(activeServerSegment(segments, 61, 61)).toBeUndefined()
  expect(activeServerSegment(segments, 61, 65)?.end).toBe(62)
})

it('uses the owning Jellyfin account and selected version for the segment request', async () => {
  const owner = { id: 'owner', providerId: 'jellyfin' as const, name: 'Server', baseUrl: 'https://example.test/jellyfin', authOrigins: ['https://example.test'] }
  vi.mocked(accountsList).mockResolvedValue([{ ...owner, id: 'other' }, owner])
  vi.mocked(json).mockResolvedValue({ Items: [] })
  const signal = new AbortController().signal
  const item = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const version = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  await expect(loadServerSegments(owner.id, item, version, signal)).resolves.toEqual([])
  expect(json).toHaveBeenCalledWith(owner, 'GET', `https://example.test/jellyfin/MediaSegments/${version}`, undefined, JSON.parse, {}, signal)
})

it('requests Plex markers for the selected item and preserves scenes between credits', async () => {
  const account = { id: 'owner', providerId: 'plex' as const, name: 'Server', baseUrl: 'https://example.test/plex', authOrigins: ['https://example.test'] }
  vi.mocked(accountsList).mockResolvedValue([account])
  const media = { id: 11, Part: [{ key: '/library/parts/5/file.mkv' }] }
  const entry = { ratingKey: '42', Media: [media], Marker: [
    { type: 'credits', startTimeOffset: 60_000, endTimeOffset: 64_000 },
    { type: 'credits', startTimeOffset: 72_000, endTimeOffset: 80_000, final: true },
    { type: 'intro', startTimeOffset: 9_000, endTimeOffset: 4_000 },
  ] }
  vi.mocked(json).mockResolvedValue({ MediaContainer: { Metadata: [entry] } })
  const signal = new AbortController().signal
  const segments = await loadServerSegments(account.id, '42', '11', signal)
  expect(json).toHaveBeenCalledWith(account, 'GET', 'https://example.test/plex/library/metadata/42?includeMarkers=1', undefined, JSON.parse, { Accept: 'application/json' }, signal)
  expect(activeServerSegment(segments, 62, 80)?.end).toBe(64)
  expect(activeServerSegment(segments, 67, 80)).toBeUndefined()
  await expect(loadServerSegments(account.id, '42', '12', signal)).resolves.toEqual([])
  vi.mocked(json).mockResolvedValue({ MediaContainer: { Metadata: [{ ...entry, Media: [media, { ...media, id: 12 }] }] } })
  await expect(loadServerSegments(account.id, '42', '11', signal)).resolves.toEqual([])
})

it('uses paired Emby markers for the selected version and ignores credits with no end marker', async () => {
  const owner = { id: 'owner', providerId: 'emby' as const, userId: 'user', name: 'Server', baseUrl: 'https://example.test/emby', authOrigins: ['https://example.test'] }
  const chapters = [
    { MarkerType: 'IntroStart', StartPositionTicks: 30_000_000 },
    { MarkerType: 'IntroEnd', StartPositionTicks: 50_000_000 },
    { Name: 'Recap (TheIntroDB)', StartPositionTicks: 0 },
    { Name: 'Recap End (TheIntroDB)', StartPositionTicks: 25_000_000 },
    { MarkerType: 'CreditsStart', StartPositionTicks: 600_000_000 },
  ]
  vi.mocked(accountsList).mockResolvedValue([owner])
  const result = { Id: '42', Chapters: chapters, MediaSources: [{ Id: 'first' }, { Id: 'second', Chapters: chapters }] }
  vi.mocked(json).mockResolvedValue(result)
  const signal = new AbortController().signal
  await expect(loadServerSegments(owner.id, '42', 'second', signal)).resolves.toEqual([
    { kind: 'recap', start: 0, end: 2.5 }, { kind: 'intro', start: 3, end: 5 },
  ])
  await expect(loadServerSegments(owner.id, '42', 'first', signal)).resolves.toEqual([])
  expect(json).toHaveBeenCalledWith(owner, 'GET', 'https://example.test/emby/Users/user/Items/42?Fields=Chapters,MediaSources', undefined, JSON.parse, {}, signal)
  vi.mocked(json).mockResolvedValue({ ...result, MediaSources: [{ Id: 'first' }] })
  await expect(loadServerSegments(owner.id, '42', 'first', signal)).resolves.toHaveLength(2)
})

it('only looks up community segments for an opted-in, identified episode and selected cut', async () => {
  vi.mocked(nativeCall).mockReset().mockResolvedValue([{ kind: 'intro', start: 0, end: 12 }])
  const owner = { id: 'owner', providerId: 'jellyfin' as const, userId: 'user', name: 'Server', baseUrl: 'https://example.test/jellyfin', authOrigins: ['https://example.test'] }
  const item = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const version = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const signal = new AbortController().signal
  const detail = {
    Id: item, Type: 'Episode', SeriesId: 'series', ParentIndexNumber: 1, IndexNumber: 2,
    MediaSources: [{ Id: 'other', RunTimeTicks: 890_000_000 }, { Id: version, RunTimeTicks: 34_719_300_000 }],
    ProviderIds: { Tvdb: '123456' },
  }
  const series = { Id: 'series', Type: 'Series', DisplayOrder: 'DVD order', ProviderIds: { Tvdb: '4242' } }
  vi.mocked(accountsList).mockResolvedValue([owner])
  vi.mocked(json).mockResolvedValue({ Items: [] })
  await expect(loadServerSegments(owner.id, item, version, signal)).resolves.toEqual([])
  expect(nativeCall).not.toHaveBeenCalled()

  vi.mocked(json).mockResolvedValueOnce({ Items: [{ Type: 'Intro', StartTicks: 0, EndTicks: 90_000_000 }] })
  await expect(loadServerSegments(owner.id, item, version, signal, true)).resolves.toHaveLength(1)
  expect(nativeCall).not.toHaveBeenCalled()

  vi.mocked(json).mockRejectedValueOnce(new Error('Old server')).mockResolvedValueOnce(detail).mockResolvedValueOnce(series)
  await expect(loadServerSegments(owner.id, item, version, signal, true)).resolves.toEqual([{ kind: 'intro', start: 0, end: 12 }])
  expect(nativeCall).toHaveBeenCalledExactlyOnceWith('community_segment_lookup', {
    lookup: { tvdbId: 4242, durationMs: 3_471_930, season: 1, episode: 2, episodeId: 123456, mapping: 'dvd' },
  })

  vi.mocked(json).mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({ ...detail, IndexNumberEnd: 3 })
  await expect(loadServerSegments(owner.id, item, version, signal, true)).resolves.toEqual([])
  expect(nativeCall).toHaveBeenCalledTimes(1)
})
