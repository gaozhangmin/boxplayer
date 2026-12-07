import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABgCAIAAAAip+O/AAAApklEQVR4nO3PUQkAIBTAwNfFjBYxsSH8OITBAtxm7fN1wwUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY8dgEgEvGWiuTa+AAAAABJRU5ErkJggg==', 'base64')
const seedPath = fileURLToPath(new URL('./ci-tauri-directory-fixture.py', import.meta.url))
const layouts = ['list', 'grid']
const fileCount = 1000

export async function startDirectoryFixture(dataDir) {
  const requests = { list: 0, grid: 0 }
  const server = createServer((request, response) => {
    const match = /^\/(list|grid)\/\d+\.png$/.exec(request.url ?? '')
    if (!match) return response.writeHead(404).end()
    requests[match[1]]++
    response.writeHead(200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=3600',
      'Timing-Allow-Origin': '*',
    })
    response.end(image)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const python = process.platform === 'win32' ? 'python' : 'python3'
    execFileSync(python, [seedPath, dataDir, origin, String(fileCount), ...layouts], { stdio: 'inherit' })
    return {
      cases: layouts.map(layout => ({ layout, count: fileCount + 1, origin, title: `QA Directory ${layout}` })),
      requests,
      close: () => new Promise(resolve => server.close(resolve)),
    }
  } catch (cause) {
    server.close()
    throw cause
  }
}

// Serialized into the WebDriver runtime of the packaged app. Keep it independent of Node.
export async function measureDirectoryArtwork({ layout, count, origin, title }) {
  const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms))
  async function until(read, description) {
    const deadline = performance.now() + 12000
    while (performance.now() < deadline) {
      const value = read()
      if (value) return value
      await wait(20)
    }
    throw new Error(`Timed out waiting for ${description}`)
  }

  const source = await until(() => Array.from(document.querySelectorAll('[data-testid="files-sidebar"] .nav-children button'))
    .find(button => button.textContent.trim() === title && button.getClientRects().length > 0), title)
  localStorage.setItem('MediaLibrary_BrowseMode', layout)
  window.dispatchEvent(new Event('boxplayer:browse-mode-changed'))
  performance.setResourceTimingBufferSize?.(2000)
  const start = performance.now()
  source.click()
  const container = await until(() => {
    const area = document.querySelector('.files-browser')
    const mounted = area?.querySelectorAll('.local-file-card').length ?? 0
    if (!area || !mounted || Number(area.querySelector('.folder-browser')?.dataset.directoryCount ?? mounted) !== count) return
    if ((layout === 'list') !== Boolean(area.querySelector('.folder-browser-list'))) return
    return area
  }, `${count} ${layout} entries`)
  const domMs = performance.now() - start
  const initialCards = container.querySelectorAll('.local-file-card').length
  const windowed = !!container.querySelector('.folder-browser-windowed')
  if (windowed && initialCards >= count) throw new Error('The directory mounted all file cards')
  const initialArtwork = container.querySelectorAll('.local-file-art :is(svg,img)').length
  const poster = await until(() => {
    const img = container.querySelector('.local-file-art img')
    return img?.naturalWidth ? img : undefined
  }, 'the first directory poster')
  if (!poster.currentSrc.startsWith(`${origin}/${layout}/`)) throw new Error(`Unexpected directory poster: ${poster.currentSrc}`)
  if (poster.decode) await poster.decode()
  const firstPosterMs = performance.now() - start
  const firstPosterCards = container.querySelectorAll('.local-file-card').length
  const firstName = poster.closest('.local-file-card')?.getAttribute('aria-label')
  await wait(130)
  const completedPosters = performance.getEntriesByType('resource')
    .filter(entry => entry.name.startsWith(`${origin}/${layout}/`)).length

  const bottom = () => container.scrollHeight - container.clientHeight
  if (bottom() <= 0) throw new Error('The directory fixture did not overflow')
  const visibility = document.visibilityState
  const grid = container.querySelector('.folder-browser')
  const frame = () => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cancelAnimationFrame(id); reject(new Error('Missing visible scroll frame')) }, 750)
    const id = requestAnimationFrame(now => { clearTimeout(timeout); resolve(now) })
  })
  async function sampleScroll(steps, target, settleMs) {
    const intervals = []
    let mounted = 0
    const measureMounts = records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.hasAttribute('data-directory-index')) mounted++
        }
      }
    }
    const observer = new MutationObserver(measureMounts)
    observer.observe(grid, { childList: true })
    try {
      let before = await frame()
      for (let step = 1; step <= steps; step++) {
        container.scrollTop = target(step)
        const after = await frame()
        intervals.push(after - before)
        if (settleMs) {
          await wait(settleMs)
          before = await frame()
        } else {
          before = after
        }
      }
      if (document.visibilityState !== 'visible') throw new Error('The directory window became hidden')
      measureMounts(observer.takeRecords())
    } finally {
      observer.disconnect()
    }
    const ranked = intervals.slice().sort((a, b) => a - b)
    return { intervals, mounted, p95: ranked[Math.ceil(ranked.length * .95) - 1], slowFrames: intervals.filter(ms => ms > 34).length }
  }
  let continuousScroll, jumpScroll
  if (visibility === 'visible') {
    if (layout === 'grid') {
      const stepDistance = Math.max(1, Math.round(container.clientHeight / 8))
      continuousScroll = await sampleScroll(48, step => Math.min(step, 48 - step) * stepDistance, 0)
      await wait(130)
      const area = container.getBoundingClientRect()
      if (!Array.from(grid.querySelectorAll('[data-directory-index]')).some(card => {
        const bounds = card.getBoundingClientRect()
        return bounds.top < area.bottom && bounds.bottom > area.top
      })) throw new Error('The grid is empty after continuous scrolling')
    }
    jumpScroll = await sampleScroll(24, step => bottom() * (step / 24), 40)
  }
  const lastFileName = `Fixture ${String(count - 2).padStart(4, '0')}.txt`
  const lastCard = () => container.querySelector(`.local-file-card[aria-label="${lastFileName}"]`)
  async function reachBottom() {
    try {
      return await until(() => {
        container.scrollTop = bottom()
        const last = lastCard()
        if (last && last.getBoundingClientRect().bottom <= container.getBoundingClientRect().bottom + 1) return last
      }, 'the last file at the bottom of the directory')
    } catch (error) {
      const grid = container.querySelector('.folder-browser')
      throw new Error(String(error) + JSON.stringify({
        layout, scrollTop: container.scrollTop, maxScroll: bottom(), container: container.getBoundingClientRect(),
        last: lastCard()?.getBoundingClientRect(), names: Array.from(grid?.querySelectorAll('.local-file-card') ?? []).slice(-8).map(card => card.getAttribute('aria-label')),
        grid: grid?.getBoundingClientRect(), children: Array.from(grid?.children ?? []).filter(child=>child.classList.contains('folder-browser-spacer')).map(child=>child.getBoundingClientRect().height),
      }))
    }
  }
  await reachBottom()
  const bottomCards = container.querySelectorAll('.local-file-card').length
  const bottomPoster = await until(() => {
    const area = container.getBoundingClientRect()
    return Array.from(container.querySelectorAll('.local-file-art img')).find(img => {
      const bounds = img.getBoundingClientRect()
      return img.naturalWidth && bounds.bottom > area.top && bounds.top < area.bottom
    })
  }, 'a decoded poster at the bottom of the directory')
  if (bottomPoster === poster) throw new Error('Scrolling did not reach a different poster')
  const initialPosterDetached = !poster.isConnected
  const retainedImages = Array.from(container.querySelectorAll('.local-file-art img'))
  const retainedPixels = retainedImages.reduce((total, img) => total + img.naturalWidth * img.naturalHeight, 0)
  const returnStart = performance.now()
  container.scrollTop = 0
  await until(() => Array.from(container.querySelectorAll('.local-file-card'))
    .find(card => card.getAttribute('aria-label') === firstName)?.querySelector('img')?.naturalWidth,
  'the first poster after returning to the top')
  const returnPosterMs = performance.now() - returnStart
  let tabCrossedWindow = false
  if (windowed) {
    const edge = Array.from(container.querySelectorAll('.local-file-card[data-directory-index]')).at(-1)
    const edgeIndex = Number(edge?.dataset.directoryIndex)
    const next = `.local-file-card[data-directory-index="${edgeIndex + 1}"]`
    if (!edge || container.querySelector(next)) throw new Error('No unmounted file after the first window')
    edge.focus({ preventScroll: true })
    edge.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    await until(() => document.activeElement?.matches(next), 'Tab focus across the mounted directory boundary')
    tabCrossedWindow = true

    const more = document.querySelector('.electron-files-toolbar .more-button')
    if (!more) throw new Error('The folder toolbar is missing')
    more.click()
    const select = await until(() => Array.from(document.querySelectorAll('[data-folder-option]'))
      .find(option => option.getClientRects().length > 0), 'the folder selection action')
    select.click()
    container.scrollTop = 0
    const first = await until(() => container.querySelector('.local-file-card[data-directory-index="0"] input'), 'the first selection control')
    first.closest('.local-file-card').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const last = await reachBottom()
    last.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    await until(() => container.querySelector('.poster-selection-bar span')?.textContent.includes(String(count)), 'range selection across the directory')
    if (!last.querySelector('input:checked')) throw new Error('Range selection missed the final file')
    container.querySelector('.poster-selection-bar button')?.click()

    if (layout === 'grid') {
      const previousWidth = container.clientWidth
      const previousStyle = container.style.width
      container.style.width = String(Math.round(previousWidth * 0.64)) + 'px'
      try {
        await until(() => container.clientWidth < previousWidth, 'the narrower grid viewport')
        await reachBottom()
      } finally {
        container.style.width = previousStyle
      }
    }
  }
  container.scrollTop = 0
  const childFolder = await until(() => container.querySelector('.local-file-card[aria-label="zz-Child"]'), 'the nested folder at the top')
  childFolder.focus()
  if (document.activeElement !== childFolder) throw new Error('Cannot focus the nested folder')
  childFolder.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await until(() => document.querySelector('.files-browser .local-file-card[aria-label="Child.txt"]'), 'the child folder contents')

  return {
    layout, count, domMs, initialCards, firstPosterCards, bottomCards, tabCrossedWindow, initialArtwork, firstPosterMs, completedPosters, visibility,
    initialPosterDetached, retainedArtwork: retainedImages.length, retainedPixels, returnPosterMs,
    viewport: { width: container.clientWidth, height: container.clientHeight },
    userAgent: navigator.userAgent,
    scrollFrames: jumpScroll?.intervals.length ?? 0,
    p95ScrollMs: jumpScroll?.p95 ?? null,
    slowScrollFrames: jumpScroll?.slowFrames ?? 0,
    continuousScroll, jumpScroll,
  }
}
