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

it('reports once per media item without sending paths or identifiers', async () => {
  const { trackQuality } = await import('../src/platform/usage')
  vi.mocked(nativeCall).mockClear()
  const track = trackQuality()
  const send = (state: string, itemId = 'private') => track({
    state, itemId, position: 1, speed: 2, displayPath: '/private',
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
