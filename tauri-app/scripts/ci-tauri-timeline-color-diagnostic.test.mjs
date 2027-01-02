import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { countDecoderPixels, diagnoseFailedTimeline, preserveTimelineFailure } from './ci-tauri-timeline-color-diagnostic.mjs'

const expected = { sessionId: 'fixture-session', itemId: 'fixture-item', sourceId: 'fixture-source',
  queueIndex: 1, videoReady: true, state: 'paused', position: 0.5 }
const green = { magenta: 0, green: 5226 }
const magenta = { magenta: 16000, green: 0 }
const originalError = new Error('The native window did not display a magenta frame: {"magenta":0,"green":5226}')
function input(overrides = {}) {
  return {
    originalError, expected, state: async () => ({ ...expected }),
    capture: async () => ({ itemId: expected.itemId, sourceId: expected.sourceId,
      positionSeconds: expected.position, imageDataUrl: 'fixture-only' }),
    screen: () => green, decode: () => magenta, ...overrides,
  }
}

test('decoder magenta and unchanged green screen isolate presentation mismatch', async () => {
  const result = await diagnoseFailedTimeline(input())
  assert.deepEqual(result, { classification: 'presentation-mismatch', initialScreen: green,
    screen: green, decoder: magenta, stableEpisode: true })
  assert.ok(!JSON.stringify(result).includes('fixture'))
})
test('decoder green with stable episode and green screen flags decoder-or-replacement mismatch', async () => {
  assert.equal((await diagnoseFailedTimeline(input({ decode: () => green }))).classification, 'decoder-or-replacement-mismatch')
})
test('late screen recovery is inconclusive, not proof that initial failure passed', async () => {
  assert.equal((await diagnoseFailedTimeline(input({ screen: () => magenta }))).classification, 'screen-changed-or-inconclusive')
})
test('stale session at either boundary never sampled as valid', async () => {
  for (const changedAt of [0, 1]) {
    let calls = 0, decoded = false
    const result = await diagnoseFailedTimeline(input({
      state: async () => ({ ...expected, sessionId: calls++ === changedAt ? 'different' : expected.sessionId }),
      decode: () => { decoded = true; return magenta },
    }))
    assert.equal(result.classification, 'episode-changed')
    assert.equal(decoded, false)
  }
})
test('changed position, source, item and capture position cannot classify', async () => {
  for (const changed of [{position: 3}, {position: 1}, {sourceId: 'other'}, {itemId: 'other'}, {state: 'playing'}]) {
    assert.equal((await diagnoseFailedTimeline(input({ state: async () => ({ ...expected, ...changed }) }))).classification, 'episode-changed')
  }
  assert.equal((await diagnoseFailedTimeline(input({ capture: async () => ({
    itemId: expected.itemId, sourceId: expected.sourceId, positionSeconds: 9,
  }) }))).classification, 'episode-changed')
})
test('missing/mixed decoder remains inconclusive', async () => {
  for (const decode of [() => null, () => ({ magenta: 500, green: 0 }), () => ({ magenta: 3000, green: 1000 })]) {
    assert.equal((await diagnoseFailedTimeline(input({ decode }))).classification, 'decoder-unavailable-or-inconclusive')
  }
})
test('unexpected failure does not call capture', async () => {
  let requested = false
  const result = await diagnoseFailedTimeline(input({ originalError: new Error('capture unavailable'), capture: () => { requested = true } }))
  assert.equal(result.classification, 'non-color-failure')
  assert.equal(requested, false)
})
test('diagnostic exceptions do not log raw data', async () => {
  const result = await diagnoseFailedTimeline(input({ capture: () => { throw new Error('private payload') } }))
  assert.equal(result.classification, 'unavailable')
  assert.ok(!JSON.stringify(result).includes('private'))
})
test('original error is preserved by identity even if diagnostic or logger throws', async () => {
  for (const [diagnose, log] of [[async () => { throw Error('probe') }, () => {}], [async () => ({}), () => { throw Error('log') }], [async () => ({ classification:'x' }), () => {}]]) {
    await assert.rejects(() => preserveTimelineFailure(originalError, diagnose, log), x => x === originalError)
  }
})
test('actual ffmpeg PNG decode returns numeric synthetic RGB counts', () => {
  for (const [hue, key] of [['0xD024D8','magenta'], ['0x2FC43C','green']]) {
    const result = spawnSync('ffmpeg', ['-v','error','-f','lavfi','-i', 'color=c=' + hue + ':s=160x100', '-frames:v','1','-c:v','png','-threads','1','-f','image2pipe','pipe:1'], { timeout:5000 })
    assert.equal(result.status, 0)
    const counts = countDecoderPixels('data:image/png;base64,' + result.stdout.toString('base64'), 'ffmpeg')
    assert.ok(counts[key] > 15000)
    assert.equal(counts[key === 'magenta' ? 'green' : 'magenta'], 0)
  }
  assert.equal(countDecoderPixels('data:image/png;base64,not-a-png'), null)
})
