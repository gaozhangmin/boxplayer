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
    if (!area || area.querySelectorAll('.local-file-card').length !== count) return
    if ((layout === 'list') !== Boolean(area.querySelector('.folder-browser-list'))) return
    return area
  }, `${count} ${layout} entries`)
  const domMs = performance.now() - start
  const initialArtwork = container.querySelectorAll('.local-file-art :is(svg,img)').length
  const poster = await until(() => {
    const img = container.querySelector('.local-file-art img')
    return img?.naturalWidth ? img : undefined
  }, 'the first directory poster')
  if (!poster.currentSrc.startsWith(`${origin}/${layout}/`)) throw new Error(`Unexpected directory poster: ${poster.currentSrc}`)
  if (poster.decode) await poster.decode()
  const firstPosterMs = performance.now() - start
  const firstCard = poster.closest('.local-file-card')
  await wait(130)
  const completedPosters = performance.getEntriesByType('resource')
    .filter(entry => entry.name.startsWith(`${origin}/${layout}/`)).length

  const end = container.scrollHeight - container.clientHeight
  if (end <= 0) throw new Error('The directory fixture did not overflow')
  const frames = []
  const visibility = document.visibilityState
  if (visibility === 'visible') {
    const frame = () => new Promise(resolve => {
      const timeout = setTimeout(() => { cancelAnimationFrame(id); resolve(undefined) }, 500)
      const id = requestAnimationFrame(now => { clearTimeout(timeout); resolve(now) })
    })
    for (let step = 1; step <= 24; step++) {
      const before = await frame()
      container.scrollTop = end * (step / 24)
      const after = await frame()
      if (before === undefined || after === undefined) break
      frames.push(after - before)
      await wait(40)
    }
  }
  container.scrollTop = end
  await until(() => Math.abs(container.scrollTop - end) <= 1, 'the bottom of the directory')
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
  await until(() => firstCard?.querySelector('img')?.naturalWidth, 'the first poster after returning to the top')
  const returnPosterMs = performance.now() - returnStart
  container.scrollTop = end
  const childFolder = container.querySelector('.local-file-card[aria-label="zz-Child"]')
  if (!childFolder) throw new Error('The nested folder disappeared after scrolling')
  childFolder.focus()
  if (document.activeElement !== childFolder) throw new Error('Cannot focus the nested folder')
  childFolder.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await until(() => document.querySelector('.files-browser .local-file-card[aria-label="Child.txt"]'), 'the child folder contents')

  const ranked = [...frames].sort((a, b) => a - b)
  return {
    layout, count, domMs, initialArtwork, firstPosterMs, completedPosters, visibility,
    initialPosterDetached, retainedArtwork: retainedImages.length, retainedPixels, returnPosterMs,
    viewport: { width: container.clientWidth, height: container.clientHeight },
    userAgent: navigator.userAgent,
    scrollFrames: frames.length,
    p95ScrollMs: ranked[Math.ceil(ranked.length * .95) - 1] ?? null,
    slowScrollFrames: frames.filter(ms => ms > 34).length,
  }
}
