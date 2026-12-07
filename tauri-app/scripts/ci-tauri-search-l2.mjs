import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'

export async function startSearchFixture() {
  const pages = new Map()
  const accountName = 'QA Paginated Jellyfin'

  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    const term = url.searchParams.get('SearchTerm')
    if (url.pathname !== '/Users/qa/Items' || !['QaPaging', 'QaRetired', 'QaCurrent'].includes(term)) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ Items: [], TotalRecordCount: 0 }))
      return
    }
    const start = Number(url.searchParams.get('StartIndex'))
    const total = term === 'QaCurrent' ? 1 : 101
    const send = () => {
      if (response.destroyed) return
      const items = Array.from({ length: Math.min(100, Math.max(0, total - start)) }, (_, index) => ({
        Id: `${term}-${start + index}`,
        Name: `${term} Film ${start + index}`,
        Type: 'Movie',
      }))
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify({ Items: items, TotalRecordCount: total }))
    }
    const requests = pages.get(term) ?? new Map()
    requests.set(start, { at: performance.now(), send })
    pages.set(term, requests)
    if (start === 0) send()
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    accountName,
    async waitForPage(term, start) {
      const deadline = performance.now() + 8000
      while (!pages.get(term)?.has(start)) {
        if (performance.now() >= deadline) throw new Error(`Missing Jellyfin request ${term} at ${start}`)
        await wait(20)
      }
    },
    release(term) {
      const requests = pages.get(term)
      requests.get(100).send()
      return { firstToSecondRequestMs: requests.get(100).at - requests.get(0).at }
    },
    close() {
      return new Promise(resolve => {
        server.close(resolve)
        server.closeAllConnections()
      })
    },
  }
}

// Serialized into a native WebView via the existing WebDriver session.
export async function measureSearchPage({ term, count, newQuery = false }) {
  const started = performance.now()
  const visible = node => Boolean(node?.getClientRects().length)
  if (document.visibilityState !== 'visible') throw new Error('The native search window is hidden')
  if (newQuery) {
    const input = document.querySelector('.gs-page-header input') ?? document.querySelector('.sidebar form[role="search"] input')
    if (!visible(input)) throw new Error('The native search input is missing')
    input.focus()
    input.value = term
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const deadline = started + 8000
  while (performance.now() < deadline) {
    const titles = Array.from(document.querySelectorAll('.gs-ms-title')).filter(visible)
    const cards = titles.map(node => node.textContent.trim())
    const published = Number(document.querySelector('.gs-section-count')?.textContent)
    const first = titles.find(node => node.textContent.trim() === `${term} Film 0`)
    const bounds = first?.getBoundingClientRect()
    if (published === count && bounds && bounds.top < window.innerHeight && bounds.bottom > 0 &&
      cards.every(title => title.startsWith(`${term} Film `))) {
      const domMs = performance.now() - started
      let frameId
      const frameMs = await new Promise(resolve => {
        const timeout = setTimeout(() => { cancelAnimationFrame(frameId); resolve(null) }, 700)
        frameId = requestAnimationFrame(() => { clearTimeout(timeout); resolve(performance.now() - started) })
      })
      if (frameMs === null || document.visibilityState !== 'visible') throw new Error('No visible search frame')
      return {
        count, domMs, frameMs, firstTitleTop: first.getBoundingClientRect().top,
        mountedCards: cards.length, visibility: document.visibilityState,
      }
    }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`Missing ${count} visible results for ${term}`)
}
