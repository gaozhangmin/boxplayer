import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { link, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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

async function wdReq(method, path, body) {
  const res = await fetch(`${WD_URL}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json?.value?.error) {
    throw new Error(`WebDriver ${method} ${path} failed (${res.status}): ${JSON.stringify(json)}`)
  }
  return json.value
}

async function wdInvoke(sessionId, cmd, payload = {}) {
  const result = await wdReq('POST', `/session/${sessionId}/execute/async`, {
    script: `
      const done = arguments[arguments.length - 1];
      window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])
        .then(data => done({ ok: true, data }))
        .catch(err => done({ ok: false, error: String((err && err.message) || err) }));
    `,
    args: [cmd, payload],
  })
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
      document.querySelector('.soia-container').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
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

async function runNativeWebdriver(bin, dataDir, platform) {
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
      const fixture = join(outDir, 'l2-video.mp4')
      if (checkPlayback) {
        const ffmpeg = spawnSync(process.env.BOXPLAYER_FFMPEG || 'ffmpeg', [
          '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24',
          '-t', '8', '-c:v', 'mpeg4', '-an', fixture,
        ], { encoding: 'utf8' })
        if (ffmpeg.status !== 0) throw new Error(`Could not generate playback fixture: ${ffmpeg.stderr || ffmpeg.error}`)
        await wdInvoke(sid, 'player_open_file', { path: fixture })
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
    await wdReq('DELETE', `/session/${sid}`).catch(() => {})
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
  } finally {
    await wdReq('DELETE', `/session/${sid}`).catch(() => {})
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

  let result
  try {
    await waitForHttp(`${BASE_URL}/index.html`, 30000)
    if (mode === 'windows-webdriver') result = await runNativeWebdriver(bin, dataDir, 'windows')
    else if (mode === 'linux-webdriver') result = await runNativeWebdriver(bin, dataDir, 'linux')
    else if (mode === 'macos-native') result = await runMacosNative(bin, dataDir)
    else throw new Error(`Unknown mode: ${mode}`)

    await writeFile(join(outDir, 'l2-summary.json'), JSON.stringify(result, null, 2), 'utf-8')
    console.log(`Tauri L2 native test (${mode}) passed -> ${outDir}`)
  } catch (err) {
    console.error(`Tauri L2 native test (${mode}) failed:`, err)
    process.exitCode = 1
  } finally {
    await killProcess(server)
    if (!process.env.BOXPLAYER_DEV_DATA_DIR) {
      await rm(dataDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

main()
