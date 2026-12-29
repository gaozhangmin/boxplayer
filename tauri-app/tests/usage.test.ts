import { afterEach, expect, it, vi } from 'vitest'
import { nativeCall } from '../src/platform/native'
import { playbackSampler } from '../src/platform/usage'

vi.mock('../src/platform/native', () => ({ isNative: () => true, nativeCall: vi.fn() }))
afterEach(() => vi.restoreAllMocks())

it('rejects seeks and pauses while measuring continuous playback', () => {
  const clock = vi.spyOn(performance, 'now')
  const sample = playbackSampler()
  clock.mockReturnValue(0)
  sample(0, true, 1)
  clock.mockReturnValue(550)
  sample(0.55, true, 1)
  clock.mockReturnValue(1050)
  sample(90, true, 1)
  clock.mockReturnValue(1150)
  sample(90, false, 1)
  expect(vi.mocked(nativeCall).mock.calls.map(([, args]) => args?.ms)).toEqual([550, 0, 0])
})

it('does not count a restored position as success before the engine starts', async () => {
  const { trackQuality } = await import('../src/platform/usage')
  vi.mocked(nativeCall).mockClear()
  const track = trackQuality()
  const item = { itemId: 'fixture', position: 85, speed: 1, playbackSource: 'web', videoReady: false }
  track({ ...item, state: 'playing' } as Parameters<typeof track>[0])
  track({ ...item, state: 'error' } as Parameters<typeof track>[0])
  expect(vi.mocked(nativeCall).mock.calls.map(([, args]) => args?.action)).toEqual(['player_failed'])
})

it('does not resend a native failure even after a player WebView remount', async () => {
  const { trackQuality } = await import('../src/platform/usage')
  vi.mocked(nativeCall).mockClear()
  const item = { itemId: 'fixture', state: 'error', nativeFailureHandled: true }
  for (const track of [trackQuality(), trackQuality()]) track(item as Parameters<typeof track>[0])
  expect(nativeCall).not.toHaveBeenCalled()
})

it('reports once per media item without sending paths or identifiers', async () => {
  const { trackQuality } = await import('../src/platform/usage')
  vi.mocked(nativeCall).mockClear()
  const track = trackQuality()
  const send = (state: string, itemId = 'private') => track({
    state, itemId, position: 1, speed: 2, displayPath: '/private', playbackSource: 'local',
  } as Parameters<typeof track>[0])
  send('loading')
  send('playing')
  send('playing')
  send('error', 'next')
  expect(vi.mocked(nativeCall).mock.calls.map(([, args]) => args)).toEqual([
    { action: 'success', source: 'local', ms: expect.any(Number) },
    { action: 'feature_used', source: 'playback_speed' },
    { action: 'player_failed', source: 'local', ms: undefined },
  ])
})

it.each(['media_server', 'nas', 'cloud', 'local', 'web', 'unknown'] as const)(
  'keeps %s source on a failed item before any URL or playback context is available', async (playbackSource) => {
    const { trackQuality } = await import('../src/platform/usage')
    vi.mocked(nativeCall).mockClear()
    const track = trackQuality()
    const item = {
      sessionId: 'synthetic-session', itemId: 'synthetic-item', sourceId: 'synthetic-account',
      displayPath: 'Synthetic title', serverPlayback: null, cloudQuality: null,
      playbackSource, position: 0, speed: 1,
    }
    track({ ...item, state: 'loading' } as Parameters<typeof track>[0])
    track({ ...item, state: 'error' } as Parameters<typeof track>[0])
    track({ ...item, state: 'error' } as Parameters<typeof track>[0])
    expect(vi.mocked(nativeCall).mock.calls).toEqual([
      ['usage_event', { action: 'player_failed', source: playbackSource, ms: undefined }],
    ])
  },
)

it('keeps per-session source identity across retries and mixed-source queue items', async () => {
  const { trackQuality } = await import('../src/platform/usage')
  vi.mocked(nativeCall).mockClear()
  const track = trackQuality()
  const send = (sessionId: string, itemId: string, playbackSource: string, state: string, position = 0) => track({
    sessionId, itemId, playbackSource, state, position, speed: 1, displayPath: 'Synthetic title',
  } as Parameters<typeof track>[0])
  send('local-session', 'a', 'local', 'loading')
  send('local-session', 'a', 'local', 'playing', 1)
  send('server-session', 'b', 'media_server', 'loading')
  send('server-session', 'b', 'media_server', 'loading')
  send('server-session', 'b', 'media_server', 'error')
  send('cloud-session', 'c', 'cloud', 'loading')
  send('cloud-session', 'c', 'cloud', 'playing', 1)
  expect(vi.mocked(nativeCall).mock.calls.map(([, args]) => [args?.action, args?.source])).toEqual([
    ['success', 'local'], ['player_failed', 'media_server'], ['success', 'cloud'],
  ])
})

it('never labels legacy titles or quality strings as local or cloud, and rejects arbitrary category values', async () => {
  const { trackQuality } = await import('../src/platform/usage')
  vi.mocked(nativeCall).mockClear()
  const track = trackQuality()
  const common = { state: 'error', position: 0, speed: 1, displayPath: 'Synthetic private title' }
  track({ ...common, sessionId: 'legacy', itemId: 'a', cloudQuality: 'max' } as Parameters<typeof track>[0])
  track({ ...common, sessionId: 'legacy-server', itemId: 'b', serverPlayback: { mediaSourceId: 'private', playSessionId: 'private', playMethod: 'DirectPlay' } } as Parameters<typeof track>[0])
  track({ ...common, sessionId: 'invalid', itemId: 'c', playbackSource: 'private-value' } as unknown as Parameters<typeof track>[0])
  expect(vi.mocked(nativeCall).mock.calls.map(([, args]) => args)).toEqual([
    { action: 'player_failed', source: 'unknown', ms: undefined },
    { action: 'player_failed', source: 'media_server', ms: undefined },
    { action: 'player_failed', source: 'unknown', ms: undefined },
  ])
})

it('links quality to the native playback session once across identity remaps', async () => {
  const { trackQuality } = await import('../src/platform/usage')
  vi.mocked(nativeCall).mockClear()
  const track = trackQuality()
  const sessionId = 'b92a74b0-faab-4cf5-89f4-f755506ecdb1'
  for (const itemId of ['private', 'remapped']) {
    track({ sessionId, itemId, state: 'error', playbackSource: 'cloud' } as Parameters<typeof track>[0])
  }
  expect(vi.mocked(nativeCall).mock.calls).toEqual([
    ['usage_event', { action: 'player_failed', source: 'cloud', view: sessionId, ms: undefined }],
  ])
})
