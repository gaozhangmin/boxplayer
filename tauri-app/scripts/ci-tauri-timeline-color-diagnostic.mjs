import { spawnSync } from 'node:child_process'

// Only called after the original Linux synthetic timeline assertion has failed.
function color(counts) {
  if (!counts) return 'unavailable'
  if (counts.magenta > 500 && counts.magenta > 3 * counts.green) return 'magenta'
  if (counts.green > 500 && counts.green > 3 * counts.magenta) return 'green'
  return 'mixed'
}

export function countDecoderPixels(imageDataUrl, ffmpeg = process.env.BOXPLAYER_FFMPEG || 'ffmpeg') {
  const prefix = 'data:image/png;base64,'
  if (typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith(prefix)
      || imageDataUrl.length > 12_000_000) return null
  const input = Buffer.from(imageDataUrl.slice(prefix.length), 'base64')
  if (!input.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return null
  const decoded = spawnSync(ffmpeg, [
    '-v', 'error', '-f', 'image2pipe', '-c:v', 'png', '-i', 'pipe:0', '-frames:v', '1',
    '-vf', 'scale=160:100', '-pix_fmt', 'rgb24', '-c:v', 'rawvideo', '-threads', '1', '-f', 'rawvideo', 'pipe:1',
  ], { input, timeout: 6000, maxBuffer: 1024 * 1024 })
  if (decoded.status !== 0 || decoded.stdout?.length !== 160 * 100 * 3) return null
  let magenta = 0
  let green = 0
  for (let offset = 0; offset < decoded.stdout.length; offset += 3) {
    const r = decoded.stdout[offset], g = decoded.stdout[offset + 1], b = decoded.stdout[offset + 2]
    if (r > 150 && g < 90 && b > 150) magenta++
    if (r < 95 && g > 150 && b < 110) green++
  }
  return { magenta, green }
}

function sameEpisode(actual, expected) {
  return actual && expected && typeof expected.sessionId === 'string' && expected.sessionId.length > 0
    && typeof expected.itemId === 'string' && expected.itemId.length > 0
    && typeof expected.sourceId === 'string'
    && actual.sessionId === expected.sessionId && actual.itemId === expected.itemId
    && actual.sourceId === expected.sourceId && actual.queueIndex === 1
    && actual.videoReady === true && actual.state === 'paused'
    && Number.isFinite(actual.position) && actual.position >= 0 && actual.position < 3
    && Number.isFinite(expected.position) && Math.abs(actual.position - expected.position) <= 0.3
}

function countsOnly(value) {
  if (!value || !['magenta', 'green'].every(key => Number.isInteger(value[key])
        && value[key] >= 0 && value[key] <= 16000)) return null
  if (value.magenta + value.green > 16000) return null
  return { magenta: value.magenta, green: value.green }
}

export async function diagnoseFailedTimeline({ originalError, expected, state, capture, screen, decode = countDecoderPixels }) {
  const old = /^The native window did not display a magenta frame: \{"magenta":(\d+),"green":(\d+)\}$/
    .exec(originalError?.message || '')
  const initialScreen = old ? countsOnly({ magenta: Number(old[1]), green: Number(old[2]) }) : null
  const result = { classification: 'unavailable', initialScreen, screen: null, decoder: null, stableEpisode: false }
  if (!initialScreen) { result.classification = 'non-color-failure'; return result }
  try {
    const before = await state()
    if (!sameEpisode(before, expected)) { result.classification = 'episode-changed'; return result }
    const note = await capture()
    result.screen = countsOnly(await screen())
    const after = await state()
    if (!sameEpisode(after, expected) || !sameEpisode(after, before)
        || note?.itemId !== expected.itemId || note?.sourceId !== expected.sourceId
        || !Number.isFinite(note?.positionSeconds)
        || Math.abs(note.positionSeconds - before.position) > 0.3) {
      result.classification = 'episode-changed'; return result
    }
    result.stableEpisode = true
    result.decoder = countsOnly(await decode(note.imageDataUrl))
    if (color(initialScreen) !== 'green' || color(result.screen) !== 'green') result.classification = 'screen-changed-or-inconclusive'
    else if (color(result.decoder) === 'magenta') result.classification = 'presentation-mismatch'
    else if (color(result.decoder) === 'green') result.classification = 'decoder-or-replacement-mismatch'
    else result.classification = 'decoder-unavailable-or-inconclusive'
    return result
  } catch {
    // Never log provider details, URLs, media bytes, names or identifiers.
    return result
  }
}

export async function preserveTimelineFailure(originalError, diagnose, log = console.log) {
  try { log('QA_SYNTHETIC_L2_COLOR_DIAGNOSTIC ' + JSON.stringify(await diagnose())) }
  catch { /* Diagnostic failure cannot replace the original assertion. */ }
  throw originalError
}
