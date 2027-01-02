import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { link, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { measureDirectoryArtwork, startDirectoryFixture } from './ci-tauri-directory-l2.mjs'
import { measureSearchPage, startSearchFixture } from './ci-tauri-search-l2.mjs'
import { diagnoseFailedTimeline, preserveTimelineFailure } from './ci-tauri-timeline-color-diagnostic.mjs'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const tauriAppRoot = resolve(scriptDir, '..')
const outDir = resolve(
  process.env.BOXPLAYER_L2_OUT_DIR || join(tauriAppRoot, '.local', 'ci-native-l2'),
)
const require = createRequire(import.meta.url)
const viteBin = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js')

const PORT = 1428
const BASE_URL = `http://127.0.0.1:${PORT}`
const WD_URL = process.env.TAURI_WEBDRIVER_URL || 'http://127.0.0.1:4444'

function parseMode() {
  const idx = process.argv.indexOf('--mode')
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]
  if (process.platform === 'win32') return 'windows-webdriver'
  if (process.platform === 'linux') return 'linux-webdriver'
  if (process.platform === 'darwin') return 'macos-native'
  throw new Error(`Unsupported platform: ${process.platform}`)
}

function binaryPath() {
  const name = process.platform === 'win32' ? 'boxplayer.exe' : 'boxplayer'
  return process.env.BOXPLAYER_L2_BINARY || join(tauriAppRoot, 'src-tauri', 'target', 'debug', name)
}

async function waitForHttp(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return res
    } catch {
      // Still booting.
    }
    await new Promise(r => setTimeout(r, 300))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function killProcess(proc) {
  if (!proc || proc.exitCode !== null) return
  await new Promise(resolveExit => {
    const timer = setTimeout(() => {
      if (process.platform === 'win32' && proc.pid) {
        spawnSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore' })
      } else {
        proc.kill('SIGKILL')
      }
      resolveExit()
    }, 5000)
    proc.once('exit', () => {
      clearTimeout(timer)
      resolveExit()
    })
    if (process.platform === 'win32' && proc.pid) {
      spawnSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore' })
    } else {
      proc.kill('SIGTERM')
    }
  })
}

async function listDirTree(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const out = []
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) {
      out.push(...(await listDirTree(join(dir, e.name), rel)))
    } else {
      out.push(rel)
    }
  }
  return out
}

async function wdReq(method, path, body, signal) {
  const res = await fetch(`${WD_URL}${path}`, {
    method,
    signal,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json?.value?.error) {
    throw new Error(`WebDriver ${method} ${path} failed (${res.status}): ${JSON.stringify(json)}`)
  }
  return json.value
}

async function wdInvoke(sessionId, cmd, payload = {}, signal) {
  const result = await wdReq('POST', `/session/${sessionId}/execute/async`, {
    script: `
      const done = arguments[arguments.length - 1];
      window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])
        .then(data => done({ ok: true, data }))
        .catch(err => done({ ok: false, error: String((err && err.message) || err) }));
    `,
    args: [cmd, payload],
  }, signal)
  if (!result || result.ok !== true) {
    throw new Error(`Tauri IPC ${cmd} failed: ${JSON.stringify(result)}`)
  }
  return result.data
}

async function wdScreenshot(sessionId, filename) {
  const b64 = await wdReq('GET', `/session/${sessionId}/screenshot`)
  await writeFile(join(outDir, filename), Buffer.from(b64, 'base64'))
}

async function verifyPlayerWindowDrag(sessionId, platform) {
  const label = { label: 'player' }
  // Give the OS gesture room to move even on small CI desktops.
  await wdInvoke(sessionId, 'plugin:window|set_position', { ...label, value: { Physical: { x: 40, y: 40 } } })
  const point = await wdReq('POST', `/session/${sessionId}/execute/async`, {
    script: `
      const done = arguments[arguments.length - 1]
      document.querySelector('.bp-video-container').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
      requestAnimationFrame(() => {
        const rect = document.querySelector('.top-bar__input').getBoundingClientRect()
        done(rect.width ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null)
      })
    `,
    args: [],
  })
  if (!point) throw new Error('Player title is not visible')
  const scale = platform === 'windows' ? await wdInvoke(sessionId, 'plugin:window|scale_factor', label) : 1
  const x = String(Math.round(point.x * scale))
  const y = String(Math.round(point.y * scale))
  const before = await wdInvoke(sessionId, 'plugin:window|outer_position', label)
  if (platform === 'windows') {
    const gesture = spawnSync('pwsh', ['-NoProfile', '-File', join(scriptDir, 'ci-player-drag-windows.ps1'), '-X', x, '-Y', y], { encoding: 'utf8' })
    if (gesture.status !== 0) throw new Error(gesture.stderr || gesture.error)
  } else {
    const search = spawnSync('xdotool', ['search', '--onlyvisible', '--name', '^BoxPlayer · Player$'], { encoding: 'utf8' })
    const window = search.stdout?.trim().split('\n').at(-1)
    if (!window) throw new Error('Missing X11 player window')
    const gesture = spawnSync('xdotool', [
      'windowactivate', '--sync', window, 'mousemove', '--window', window, x, y,
      'sleep', '0.18', 'mousedown', '1', 'sleep', '0.18', 'mousemove_relative', '42', '30',
      'sleep', '0.18', 'mousemove_relative', '42', '30', 'sleep', '0.2', 'mouseup', '1',
    ], { encoding: 'utf8' })
    if (gesture.status !== 0) throw new Error(gesture.stderr || gesture.error)
  }
  const after = await wdInvoke(sessionId, 'plugin:window|outer_position', label)
  if (after.x - before.x < 40 || after.y - before.y < 25) {
    throw new Error(`Dragging the player header did not move the native window: ${JSON.stringify({ before, after })}`)
  }
  return { before, after }
}

async function waitForPlayback(sessionId, description, predicate) {
  const deadline = performance.now() + 10000
  let snapshot
  do {
    snapshot = await wdInvoke(sessionId, 'player_state')
    if (snapshot.error) throw new Error(`Native player failed: ${snapshot.error}`)
    if (predicate(snapshot)) return snapshot
    await new Promise(resolve => setTimeout(resolve, 80))
  } while (performance.now() < deadline)
  throw new Error(`${description}: ${JSON.stringify(snapshot)}`)
}

function screenColors(platform) {
  const input = platform === 'windows'
    ? ['-f', 'gdigrab', '-draw_mouse', '0', '-i', 'desktop']
    : ['-f', 'x11grab', '-draw_mouse', '0', '-i', process.env.DISPLAY]
  const capture = spawnSync(process.env.BOXPLAYER_FFMPEG || 'ffmpeg', [
    '-v', 'error', ...input, '-frames:v', '1', '-vf', 'scale=160:100',
    '-pix_fmt', 'rgb24', '-c:v', 'rawvideo', '-threads', '1', '-f', 'rawvideo', 'pipe:1',
  ], { timeout: 6000 })
  if (capture.status !== 0 || capture.stdout?.length !== 160 * 100 * 3) {
    throw new Error(`Native screen capture failed: ${capture.stderr || capture.error}`)
  }
  let magenta = 0
  let green = 0
  for (let offset = 0; offset < capture.stdout.length; offset += 3) {
    const r = capture.stdout[offset]
    const g = capture.stdout[offset + 1]
    const b = capture.stdout[offset + 2]
    if (r > 150 && g < 90 && b > 150) magenta++
    if (r < 95 && g > 150 && b < 110) green++
  }
  return { magenta, green }
}

async function waitForFrameColor(platform, color, other) {
  const deadline = performance.now() + 6000
  let sample
  do {
    sample = screenColors(platform)
    if (sample[color] > 500 && sample[color] > 3 * sample[other]) return sample
    await new Promise(resolve => setTimeout(resolve, 80))
  } while (performance.now() < deadline)
  throw new Error(`The native window did not display a ${color} frame: ${JSON.stringify(sample)}`)
}

async function verifyPlayerTimeline(sessionId, platform) {
  const label = { label: 'player' }
  await wdInvoke(sessionId, 'plugin:window|set_position', { ...label, value: { Physical: { x: 40, y: 40 } } })
  const control = (snapshot, action, value) => wdInvoke(sessionId, 'player_control', {
    control: { sessionId: snapshot.sessionId, action, value },
  })
  // Pause before selecting the first entry so a replacement stays at its start.
  const state = await wdInvoke(sessionId, 'player_state')
  await control(state, 'pause', 1)
  if (state.queueIndex !== 0) await control(state, 'queue', 0)
  const first = await waitForPlayback(sessionId, 'The first timeline episode did not load',
    s => s.queueIndex === 0 && s.videoReady && (state.queueIndex === 0 || s.sessionId !== state.sessionId))
  await control(first, 'pause', 1)
  const burstCases = [
    { start: 1, actions: ['seekForward', 'seekForward', 'seekForward'], target: 16 },
    { start: 1, actions: ['seekBackward', 'seekBackward', 'seekForward'], target: 5 },
    { start: first.duration - 1, actions: ['seekForward', 'seekForward', 'seekBackward'], target: first.duration - 5 },
  ]
  const seekBursts = []
  for (const { start, actions, target } of burstCases) {
    const sentAt = performance.now()
    const result = await wdReq('POST', `/session/${sessionId}/execute/async`, {
      script: `
        const [sessionId, start, actions, done] = arguments
        const send = (action, value) => window.__TAURI_INTERNALS__.invoke('player_control', {
          control: { sessionId, action, value },
        })
        ;(async () => {
          await send('seek', start)
          for (const action of actions) await send(action)
        })().then(() => done({ ok: true }), error => done({ error: String(error?.message || error) }))
      `,
      args: [first.sessionId, start, actions],
    })
    if (!result?.ok) throw new Error(`Could not send the seek burst: ${JSON.stringify(result)}`)
    const seeked = await waitForPlayback(sessionId, `The seek burst did not reach ${target}s`,
      s => s.sessionId === first.sessionId && s.state === 'paused' && Math.abs(s.position - target) < 0.2)
    seekBursts.push({ start, actions, target, position: seeked.position, toPositionMs: Math.round(performance.now() - sentAt) })
  }
  await waitForFrameColor(platform, 'green', 'magenta')
  await control(first, 'seek', 0.5)
  const paused = await waitForPlayback(sessionId, 'The first video did not pause near the start',
    s => s.sessionId === first.sessionId && s.queueIndex === 0 && s.state === 'paused'
      && s.videoReady && Math.abs(s.position - 0.5) < 0.3)
  const beforeColor = await waitForFrameColor(platform, 'magenta', 'green')
  const getSlider = () => wdReq('POST', `/session/${sessionId}/execute/sync`, {
    script: `
      const slider = document.querySelector('.electron-playback-progress input[type="range"]')
      const rect = slider?.getBoundingClientRect()
      if (!rect?.width || !rect.height || slider.disabled) return null
      return { x: rect.left, y: rect.top + rect.height / 2, width: rect.width,
        fraction: Number(slider.value) / Number(slider.max) }
    `,
    args: [],
  })
  const move = ({ x, y, width }, fraction, duration = 0) => ({
    type: 'pointerMove', origin: 'viewport', duration,
    x: Math.round(x + 8 + (width - 16) * fraction), y: Math.round(y),
  })
  const send = (...actions) => wdReq('POST', `/session/${sessionId}/actions`, {
    actions: [{ type: 'pointer', id: 'timeline-mouse', parameters: { pointerType: 'mouse' }, actions }],
  })
  const down = { type: 'pointerDown', button: 0 }
  const up = { type: 'pointerUp', button: 0 }
  const slider = await getSlider()
  if (!slider) throw new Error('The paused native timeline was not visible')

  try {
    await send(move(slider, slider.fraction), down, move(slider, 0.78, 280))
    const beforeRelease = await wdInvoke(sessionId, 'player_state')
    if (Math.abs(beforeRelease.position - paused.position) > 0.3) {
      throw new Error('Moving the slider committed the seek before releasing the pointer')
    }
    const releasedAt = performance.now()
    await send(up)
    const seeked = await waitForPlayback(sessionId, 'The mouse seek did not reach its target',
      s => s.sessionId === paused.sessionId && s.queueIndex === 0
        && s.state === 'paused' && Math.abs(s.position - 0.78 * paused.duration) < 0.9)
    const releaseToPositionMs = Math.round(performance.now() - releasedAt)
    const afterColor = await waitForFrameColor(platform, 'green', 'magenta')
    const releaseToColorMs = Math.round(performance.now() - releasedAt)

    const afterSeek = await getSlider()
    if (!afterSeek) throw new Error('The native timeline disappeared after seeking')
    await send(move(afterSeek, afterSeek.fraction), down, move(afterSeek, 0.90, 220))
    const preview = await getSlider()
    if (!preview || preview.fraction < 0.85) throw new Error('The second drag did not change the visible preview')
    await control(seeked, 'next')
    const next = await waitForPlayback(sessionId, 'The next episode did not load during the drag',
      s => s.queueIndex === 1 && s.videoReady && s.itemId !== seeked.itemId)
    await control(next, 'pause', 1)
    const nextPaused = await waitForPlayback(sessionId, 'The next episode did not pause',
      s => s.queueIndex === 1 && s.state === 'paused')
    const focused = await wdReq('POST', `/session/${sessionId}/execute/sync`, {
      script: `
        const slider = document.querySelector('.electron-playback-progress input[type="range"]')
        slider?.focus({ preventScroll: true })
        return slider && document.activeElement === slider
      `,
      args: [],
    })
    if (!focused) throw new Error('The timeline did not take keyboard focus in the replacement episode')
    await wdReq('POST', `/session/${sessionId}/actions`, {
      actions: [{ type: 'key', id: 'timeline-keyboard', actions: [
        { type: 'keyDown', value: '\uE008' }, { type: 'keyUp', value: '\uE008' },
      ] }],
    })
    await send(move(afterSeek, 0.86, 120), up)
    await new Promise(resolve => setTimeout(resolve, 500))
    const afterRelease = await wdInvoke(sessionId, 'player_state')
    if (nextPaused.position >= 3 || afterRelease.queueIndex !== 1 || afterRelease.state !== 'paused'
      || Math.abs(afterRelease.position - nextPaused.position) > 0.3) {
      throw new Error(`The previous drag changed the new episode: ${JSON.stringify({ nextPaused, afterRelease })}`)
    }
    let nextColor
    try {
      nextColor = await waitForFrameColor(platform, 'magenta', 'green')
    } catch (error) {
      if (platform !== 'linux' || process.env.BOXPLAYER_SYNTHETIC_L2_DIAGNOSTIC !== '1') throw error
      await preserveTimelineFailure(error, () => diagnoseFailedTimeline({
        originalError: error,
        expected: nextPaused,
        state: () => wdInvoke(sessionId, 'player_state', {}, AbortSignal.timeout(5000)),
        capture: () => wdInvoke(sessionId, 'video_notes_capture_frame', {}, AbortSignal.timeout(5000)),
        screen: () => screenColors(platform),
      }))
    }
    return {
      before: paused.position, target: seeked.position, releaseToPositionMs, releaseToColorMs,
      seekBursts,
      beforeColor, afterColor, nextColor, newEpisodeBeforeRelease: nextPaused.position,
      newEpisodeAfterRelease: afterRelease.position,
    }
  } finally {
    await wdReq('DELETE', `/session/${sessionId}/actions`).catch(() => {})
  }
}

async function verifyPlayerQueue(sessionId, mainHandle, video) {
  const directory = await mkdtemp(join(dirname(video), 'queue-'))
  const count = 500
  try {
    const filenames = Array.from({ length: count }, (_, index) => `Episode ${index + 1}.mp4`)
    await Promise.all(filenames.map(name => link(video, join(directory, name))))
    const manifest = join(directory, 'queue.m3u')
    await writeFile(manifest, '#EXTM3U\n' + filenames.join('\n') + '\n')
    await wdInvoke(sessionId, 'player_open_file', { path: manifest })
    const result = await wdReq('POST', `/session/${sessionId}/execute/async`, {
      script: `
        const count = arguments[0]
        const done = arguments[arguments.length - 1]
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
        const toggle = () => document.querySelector('.electron-queue-toggle')
        const key = (list, key, code = key) => list.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }))
        async function verify() {
          for (let pass = 0; !toggle() && pass < 120; pass++) await frame()
          toggle().click()
          await frame()
          const list = document.querySelector('.electron-queue-scroll')
          const rows = list.querySelectorAll('[role="option"]').length
          if (rows === 0 || rows >= 20) throw Error('Unexpected number of rendered rows: ' + rows)
          list.scrollTop = list.scrollHeight - list.clientHeight
          await frame()
          await frame()
          const last = list.querySelector('[aria-posinset="' + count + '"]')
          if (!last || last.getBoundingClientRect().bottom > list.getBoundingClientRect().bottom + 1) {
            throw Error('The end of the queue is not visible after scrolling')
          }
          list.focus()
          key(list, 'Home')
          await frame()
          const active = () => document.getElementById(list.getAttribute('aria-activedescendant'))
          if (active()?.getAttribute('aria-posinset') !== '1') throw Error('Home did not focus the first row')
          key(list, 'End')
          await frame()
          if (active()?.getAttribute('aria-posinset') !== String(count)) throw Error('End did not focus the last row')
          key(list, ' ', 'Space')
          for (let pass = 0; active()?.getAttribute('aria-current') !== 'true' && pass < 120; pass++) await frame()
          if (active()?.getAttribute('aria-current') !== 'true') throw Error('The last episode did not become current')
          key(list, 'Escape')
          await frame()
          if (document.activeElement !== toggle()) throw Error('Escape did not return focus to the queue button')
          return { rows, count }
        }
        verify().then(done, error => done({error: String(error)}))
      `,
      args: [count],
    })
    if (result?.error || result?.count !== count) throw new Error(`Native playback queue failed: ${JSON.stringify(result)}`)
    const snapshot = await wdInvoke(sessionId, 'player_state')
    if (snapshot.queueIndex !== count - 1 || snapshot.queueLength !== count) {
      throw new Error('Native player did not select the last queue entry')
    }
    return result
  } finally {
    await wdReq('POST', `/session/${sessionId}/window`, { handle: mainHandle })
    try {
      await wdInvoke(sessionId, 'player_close')
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

async function verifyPaginatedSearch(sessionId, fixture) {
  const measure = async (term, count, newQuery = false) => {
    const result = await wdReq('POST', `/session/${sessionId}/execute/async`, {
      script: `
        const [args, done] = arguments;
        (${measureSearchPage.toString()})(args).then(done, error => done({ error: String(error) }));
      `,
      args: [{ term, count, newQuery }],
    })
    if (result?.error || result?.count !== count) throw new Error(`Native search fixture failed: ${JSON.stringify(result)}`)
    return result
  }

  const firstPage = await measure('QaPaging', 100, true)
  await fixture.waitForPage('QaPaging', 100)
  await wdScreenshot(sessionId, 'l2-native-search-first-page.png')
  const requests = fixture.release('QaPaging')
  const finalPage = await measure('QaPaging', 101)
  const titleShift = finalPage.firstTitleTop - firstPage.firstTitleTop
  if (Math.abs(titleShift) > 1) {
    throw new Error(`The first search result moved ${titleShift}px after pagination completed`)
  }

  await measure('QaRetired', 100, true)
  await fixture.waitForPage('QaRetired', 100)
  const newQuery = await measure('QaCurrent', 1, true)
  fixture.release('QaRetired')
  await new Promise(resolve => setTimeout(resolve, 250))
  await measure('QaCurrent', 1)
  return { firstPage, finalPage, newQuery, titleShift, ...requests }
}


// The real media_window_open IPC wrapper (not window_open) used to create
// WebView2 from the UI thread. Exercise it before native video playback.
async function verifyWindowsFilePreviews(sid, mainHandle, dataDir) {
  const sourceId = 'qa-directory-list'
  const dir = join(dataDir, sourceId, 'zz-Child')
  const imageName = 'Preview QA.png'
  const documentName = 'Preview QA.json'
  const marker = 'BoxPlayer BP183 preview fixture'
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABgCAIAAAAip+O/AAAApklEQVR4nO3PUQkAIBTAwNfFjBYxsSH8OITBAtxm7fN1wwUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY8dgEgEvGWiuTa+AAAAABJRU5ErkJggg==', 'base64')
  await writeFile(join(dir, imageName), image, { flag: 'wx' })
  const handlesPath = `/session/${sid}/window/handles`
  const windowPath = `/session/${sid}/window`
  const scriptPath = `/session/${sid}/execute/sync`
  const bounded = () => AbortSignal.timeout(20000)
  const select = handle => wdReq('POST', windowPath, { handle }, bounded())
  const switchMain = () => select(mainHandle)
  const call = (command, payload) => wdInvoke(sid, command, payload, bounded())
  const until = async (read, description) => {
    const deadline = Date.now() + 15000
    do {
      const result = await read()
      if (result) return result
      await new Promise(resolve => setTimeout(resolve, 150))
    } while (Date.now() < deadline)
    throw new Error(`Timed out waiting for ${description}`)
  }
  const evaluate = script => wdReq('POST', scriptPath, { script, args: [] }, bounded())
  const request = (view, name, size) => ({
    kind: 'preview', payload: { view, file: {sourceId, fileId: 'zz-Child/' + name, name, size} },
  })
  const open = (view, name, size) => call('media_window_open', request(view, name, size))
  const openConcurrent = async (view, name, size) => {
    const result = await wdReq('POST', `/session/${sid}/execute/async`, {
      script: `
        const done = arguments[arguments.length - 1];
        const send = () => window.__TAURI_INTERNALS__.invoke('media_window_open', arguments[0]);
        Promise.all([send(), send()]).then(() => done({ok:true})).catch(e => done({ok:false,error:String(e.message || e)}));
      `,
      args: [request(view, name, size)],
    }, bounded())
    if (!result.ok) throw new Error('Concurrent preview open failed: ' + JSON.stringify(result))
  }
  const imageReady = () => evaluate(`
    return Array.from(document.querySelectorAll('.image-preview-page img'))
      .some(img => img.naturalWidth === 64 && img.naturalHeight === 96)
  `)
  const create = async (view, name, size) => {
    const before = await wdReq('GET', handlesPath, undefined, bounded())
    await open(view, name, size)
    console.log(`BP183 ${view}: media_window_open acknowledged; prior handle count=${before.length}`)
    let handle
    try {
      handle = await until(async () => (await wdReq('GET', handlesPath, undefined, bounded()))
        .find(h => !before.includes(h)), 'new native preview window')
    } catch (error) {
      // Distinguish a WebDriver enumeration issue from a nonresponsive app.
      const handles = await wdReq('GET', handlesPath, undefined, bounded()).catch(() => [])
      const responsive = await call('runtime_info').then(() => true, () => false)
      const native = spawnSync('pwsh', ['-NoProfile', '-Command', 'Get-Process -Name boxplayer -ErrorAction SilentlyContinue | Select-Object Responding,MainWindowTitle | ConvertTo-Json -Compress'], {encoding:'utf8', timeout:5000})
      console.error(`BP183 ${view}: observed handle count=${handles.length}; main IPC responsive=${responsive}; native process=${native.stdout?.trim() || "unavailable"}`)
      throw error
    }
    const after = await wdReq('GET', handlesPath, undefined, bounded())
    if (after.filter(h => !before.includes(h)).length !== 1) throw new Error('Duplicate preview windows')
    await select(handle)
    return handle
  }
  const close = async handle => {
    // Use the actual WindowBar close action, not WebDriver DELETE /window:
    // the previous native run lost its driver target after DELETE but could
    // not enumerate the next preview. Exercise the product's own close path.
    const requested = await evaluate(`
      const close = document.querySelector('.window-bar .window-controls > button:last-child');
      if (!(close instanceof HTMLButtonElement) || close.disabled) return false;
      setTimeout(() => close.click(), 50);
      return true;
    `)
    if (!requested) throw new Error('Native preview close control unavailable')
    await switchMain()
    await until(async () => !(await wdReq('GET', handlesPath, undefined, bounded())).includes(handle), 'preview close')
    // A hung IPC/event loop would prevent this post-close native command.
    await call('runtime_info')
  }
  // First prove creation without overlapping focus requests while the WebView mounts.
  const first = await create('image', imageName, image.length)
  await until(imageReady, 'decoded preview image')
  console.log('BP183 image decoded; testing concurrent reuse of mounted preview')
  await switchMain()
  const beforeReuse = await wdReq('GET', handlesPath, undefined, bounded())
  await openConcurrent('image', imageName, image.length)
  const afterReuse = await wdReq('GET', handlesPath, undefined, bounded())
  if (afterReuse.length !== beforeReuse.length || !afterReuse.includes(first) || !beforeReuse.every(h => afterReuse.includes(h))) {
    throw new Error('Concurrent reuse created or replaced a native preview window')
  }
  await select(first)
  await until(imageReady, 'decoded image after concurrent reuse')
  await close(first)
  const document = Buffer.from(JSON.stringify({ note: marker }), 'utf8')
  const second = await create('code', documentName, document.length)
  await until(() => evaluate("return Boolean(document.querySelector('.media-load-failure [role=alert]'))"), 'missing-file error')
  await writeFile(join(dir, documentName), document, { flag: 'wx' })
  await evaluate("document.querySelector('.media-load-failure button').click(); return true")
  await until(() => evaluate("return document.querySelector('.code-preview-page .fullwidthcode')?.textContent.includes('BoxPlayer BP183 preview fixture')"), 'document after retry')
  await switchMain()
  await open('image', imageName, image.length)
  await select(second)
  await until(imageReady, 'image after replacing an open document preview')
  await close(second)
  return { imageDecoded: true, documentRendered: true, errorAndRetry: true, reuseAndClose: true, concurrentSingleWindow: true }
}

async function runNativeWebdriver(bin, dataDir, platform, directoryFixture, searchFixture) {
  const summary = { mode: `${platform}-webdriver`, dataDir, windows: [], screenshots: [] }
  await waitForHttp(`${WD_URL}/status`, 30000)

  const createSession = async () => {
    const val = await wdReq('POST', '/session', {
      capabilities: {
        alwaysMatch: {
          'tauri:options': { application: bin },
        },
      },
    })
    return val.sessionId
  }

  const waitForMounted = async sid => {
    const deadline = Date.now() + 45000
    while (Date.now() < deadline) {
      try {
        const ready = await wdReq('POST', `/session/${sid}/execute/sync`, {
          script: `
            const root = document.querySelector('#app');
            return Boolean(root && root.children.length > 0 && window.__TAURI_INTERNALS__);
          `,
          args: [],
        })
        if (ready) return
      } catch {
        // Still initializing.
      }
      await new Promise(r => setTimeout(r, 300))
    }
    throw new Error(`Timed out waiting for #app + __TAURI_INTERNALS__ in ${platform} WebDriver`)
  }

  let sid = await createSession()
  let searchAccount
  try {
    await waitForMounted(sid)
    await new Promise(r => setTimeout(r, 500))

    const runtimeInfo = await wdInvoke(sid, 'runtime_info')
    if (runtimeInfo.platform !== platform) {
      throw new Error(`Expected platform ${platform}, got ${runtimeInfo.platform}`)
    }
    summary.runtimeInfo = runtimeInfo

    await wdScreenshot(sid, 'l2-native-main-initial.png')
    summary.screenshots.push('l2-native-main-initial.png')

    const initialSettings = await wdInvoke(sid, 'settings_get')
    const updatedSettings = await wdInvoke(sid, 'settings_update', {
      expectedRevision: initialSettings.revision,
      patch: { theme: 'dark', sidebarCollapsed: true },
    })
    if (
      updatedSettings.revision !== initialSettings.revision + 1 ||
      updatedSettings.theme !== 'dark' ||
      updatedSettings.sidebarCollapsed !== true
    ) {
      throw new Error(`Unexpected updated settings: ${JSON.stringify(updatedSettings)}`)
    }

    const darkApplied = await wdReq('POST', `/session/${sid}/execute/sync`, {
      script: "return document.documentElement.classList.contains('dark');",
      args: [],
    })
    if (!darkApplied) {
      throw new Error('Expected <html class="dark"> after dark theme update')
    }
    searchAccount = await wdInvoke(sid, 'account_save', {
      account: { id: '', providerId: 'jellyfin', name: searchFixture.accountName,
        baseUrl: searchFixture.origin, userId: 'qa', authOrigins: [searchFixture.origin] },
      credentials: { headers: { 'X-Emby-Token': 'fixture-only' } },
    })
    await new Promise(r => setTimeout(r, 300))
    await wdScreenshot(sid, 'l2-native-main-dark.png')
    summary.screenshots.push('l2-native-main-dark.png')

    const mainHandle = await wdReq('GET', `/session/${sid}/window`)
    let knownHandles = new Set(await wdReq('GET', `/session/${sid}/window/handles`))

    for (const win of [
      { kind: 'settings', view: 'general', file: 'l2-native-settings.png' },
      { kind: 'player', view: undefined, file: 'l2-native-player.png' },
    ]) {
      const checkPlayback = win.kind === 'player'
      if (checkPlayback && platform === 'windows') {
        summary.filePreviews = await verifyWindowsFilePreviews(sid, mainHandle, dataDir)
        console.log('BP183 native preview sequence passed; continuing native video regression')
        knownHandles = new Set(await wdReq('GET', `/session/${sid}/window/handles`))
      }
      const fixture = join(outDir, 'l2-video.mp4')
      if (checkPlayback) {
        const ffmpeg = spawnSync(process.env.BOXPLAYER_FFMPEG || 'ffmpeg', [
          '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xD024D8:s=320x180:r=24:d=4',
          '-f', 'lavfi', '-i', 'color=c=0x2FC43C:s=320x180:r=24:d=20',
          '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'mpeg4', '-an', fixture,
        ], { encoding: 'utf8' })
        if (ffmpeg.status !== 0) throw new Error(`Could not generate playback fixture: ${ffmpeg.stderr || ffmpeg.error}`)
        const timelineQueue = await mkdtemp(join(outDir, 'timeline-'))
        await link(fixture, join(timelineQueue, 'First.mp4'))
        await link(fixture, join(timelineQueue, 'Second.mp4'))
        const manifest = join(timelineQueue, 'timeline.m3u')
        await writeFile(manifest, '#EXTM3U\nFirst.mp4\nSecond.mp4\n')
        await wdInvoke(sid, 'player_open_file', { path: manifest })
      } else {
        await wdInvoke(sid, 'window_open', { kind: win.kind, view: win.view })
      }
      if (platform === 'linux') await new Promise(r => setTimeout(r, 1000))
      const deadline = Date.now() + (platform === 'windows' || checkPlayback ? 15000 : 0)
      let newHandle
      do {
        const handles = await wdReq('GET', `/session/${sid}/window/handles`)
        newHandle = handles.find(h => !knownHandles.has(h))
        if (newHandle) {
          knownHandles = new Set(handles)
          break
        }
        if (platform === 'windows' || checkPlayback) await new Promise(r => setTimeout(r, 300))
      } while (Date.now() < deadline)
      if ((platform === 'windows' || checkPlayback) && !newHandle) throw new Error(`Native WebDriver did not open ${win.kind}`)
      if (newHandle) {
        await wdReq('POST', `/session/${sid}/window`, { handle: newHandle })
        if (platform === 'windows') await waitForMounted(sid)
        else await new Promise(r => setTimeout(r, 600))
        if (checkPlayback) {
          const playbackDeadline = Date.now() + 15000
          let snapshot
          do {
            snapshot = await wdInvoke(sid, 'player_state')
            if (snapshot.error) throw new Error(`Native player failed: ${snapshot.error}`)
            if (snapshot.embedded && snapshot.position > 0 && snapshot.videoWidth === 320 && snapshot.videoHeight === 180) {
              summary.nativePlayback = { width: snapshot.videoWidth, height: snapshot.videoHeight, position: snapshot.position }
              break
            }
            await new Promise(r => setTimeout(r, 200))
          } while (Date.now() < playbackDeadline)
          if (!summary.nativePlayback) throw new Error(`Native player did not decode and advance: ${JSON.stringify(snapshot)}`)
          summary.playerTimeline = await verifyPlayerTimeline(sid, platform)
          summary.playerWindowDrag = await verifyPlayerWindowDrag(sid, platform)
        }
        await wdScreenshot(sid, win.file)
        summary.windows.push(win.kind)
        summary.screenshots.push(win.file)
        if (checkPlayback) summary.playerQueue = await verifyPlayerQueue(sid, mainHandle, fixture)
        else await wdReq('POST', `/session/${sid}/window`, { handle: mainHandle })
      }
    }
  } finally {
    await wdReq('DELETE', `/session/${sid}`, undefined, AbortSignal.timeout(20000)).catch(() => {})
  }

  await new Promise(r => setTimeout(r, 1200))
  sid = await createSession()
  try {
    await waitForMounted(sid)
    const persisted = await wdInvoke(sid, 'settings_get')
    if (persisted.theme !== 'dark' || persisted.sidebarCollapsed !== true) {
      throw new Error(`Settings did not persist across restart: ${JSON.stringify(persisted)}`)
    }
    summary.restartPersisted = true
    summary.persistedRevision = persisted.revision

    await wdInvoke(sid, 'settings_update', {
      expectedRevision: persisted.revision,
      patch: { sidebarCollapsed: false },
    })
    summary.directoryArtwork = []
    for (const fixtureCase of directoryFixture.cases) {
      const result = await wdReq('POST', `/session/${sid}/execute/async`, {
        script: `
          const [fixture, done] = arguments;
          (${measureDirectoryArtwork.toString()})(fixture)
            .then(done, error => done({ error: String(error) }));
        `,
        args: [fixtureCase],
      })
      console.log('Native directory artwork:', JSON.stringify({
        ...result, requestsAfterScroll: directoryFixture.requests[fixtureCase.layout],
      }))
      if (result?.error || result?.count !== fixtureCase.count || !result.tabCrossedWindow ||
          result.firstPosterCards >= fixtureCase.count / 4 || result.bottomCards >= fixtureCase.count / 4 ||
          result.initialArtwork >= fixtureCase.count / 4 ||
          result.completedPosters < 1 || result.completedPosters >= fixtureCase.count / 4 ||
          !result.initialPosterDetached || result.retainedArtwork < 1 || result.retainedArtwork >= fixtureCase.count / 4) {
        throw new Error(`Native directory artwork fixture failed: ${JSON.stringify(result)}`)
      }
      summary.directoryArtwork.push(result)
    }
    summary.paginatedSearch = await verifyPaginatedSearch(sid, searchFixture)
    summary.screenshots.push('l2-native-search-first-page.png')
  } finally {
    if (searchAccount) await wdInvoke(sid, 'account_remove', { accountId: searchAccount.id })
      .catch(error => console.warn('Could not remove the isolated QA account:', String(error)))
    await wdReq('DELETE', `/session/${sid}`, undefined, AbortSignal.timeout(20000)).catch(() => {})
  }

  return summary
}

async function runMacosNative(bin, dataDir) {
  const summary = {
    mode: 'macos-native',
    dataDir,
    screenshots: [],
    note: 'WKWebView has no official WebDriver; verifies real native binary startup, isolated Rust data dir initialization, and screen capture attempt.',
  }
  const proc = spawn(bin, [], {
    cwd: tauriAppRoot,
    env: { ...process.env, BOXPLAYER_DEV_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let logs = ''
  proc.stdout.on('data', d => {
    logs += d.toString()
  })
  proc.stderr.on('data', d => {
    logs += d.toString()
  })

  try {
    const deadline = Date.now() + 12000
    let initializedFiles = []
    while (Date.now() < deadline) {
      if (proc.exitCode !== null) {
        throw new Error(`macOS native binary exited early (${proc.exitCode}): ${logs}`)
      }
      initializedFiles = await listDirTree(dataDir)
      if (initializedFiles.length > 0) break
      await new Promise(r => setTimeout(r, 400))
    }
    if (proc.exitCode !== null) {
      throw new Error(`macOS native binary exited early (${proc.exitCode}): ${logs}`)
    }
    if (initializedFiles.length === 0) throw new Error(`macOS did not initialize its test data directory: ${logs}`)
    summary.initializedFiles = initializedFiles

    const screenFile = join(outDir, 'l2-native-macos-screen.png')
    const shot = spawnSync('screencapture', ['-x', screenFile], { encoding: 'utf-8' })
    if (shot.status === 0) {
      summary.screenshots.push('l2-native-macos-screen.png')
    } else {
      summary.screencaptureSkipped = (shot.stderr || `exit ${shot.status}`).trim()
    }
  } finally {
    await killProcess(proc)
  }
  return summary
}

async function main() {
  const mode = parseMode()
  const bin = binaryPath()
  await mkdir(outDir, { recursive: true })
  const dataDir = process.env.BOXPLAYER_DEV_DATA_DIR || (await mkdtemp(join(tmpdir(), 'bp-tauri-l2-')))
  await mkdir(dataDir, { recursive: true })

  const server = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    { cwd: tauriAppRoot, stdio: ['ignore', 'pipe', 'pipe'] },
  )

  let result, directoryFixture, searchFixture
  try {
    await waitForHttp(`${BASE_URL}/index.html`, 30000)
    if (mode === 'windows-webdriver' || mode === 'linux-webdriver') {
      directoryFixture = await startDirectoryFixture(dataDir)
      searchFixture = await startSearchFixture()
      result = await runNativeWebdriver(bin, dataDir, mode.split('-')[0], directoryFixture, searchFixture)
    }
    else if (mode === 'macos-native') result = await runMacosNative(bin, dataDir)
    else throw new Error(`Unknown mode: ${mode}`)

    await writeFile(join(outDir, 'l2-summary.json'), JSON.stringify(result, null, 2), 'utf-8')
    console.log(`Tauri L2 native test (${mode}) passed -> ${outDir}`)
  } catch (err) {
    console.error(`Tauri L2 native test (${mode}) failed:`, err)
    process.exitCode = 1
  } finally {
    await searchFixture?.close()
    await directoryFixture?.close()
    await killProcess(server)
    if (!process.env.BOXPLAYER_DEV_DATA_DIR) {
      await rm(dataDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

main()
