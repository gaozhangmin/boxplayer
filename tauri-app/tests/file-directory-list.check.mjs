// From tauri-app with dependencies installed and Playwright Chromium available:
// PLAYWRIGHT_MODULE_PATH=/path/to/playwright CHROME_EXECUTABLE=/path/to/chrome node tests/file-directory-list.check.mjs
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, open, readdir, rm } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createViteServer } from 'vite'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright')
const count = 10_241
const pageSize = 200
const fileName = index => 'Fixture ' + String(index).padStart(5, '0') + '.txt'
const remoteFiles = [
  { id: '99', name: 'Child', type: 'folder' },
  ...Array.from({ length: count - 1 }, (_, index) => ({ id: String(20000 + index), name: fileName(index), type: 'file', size: 32 })),
]
const remoteRequests = []
const work = await mkdtemp(join(tmpdir(), 'boxplayer-directory-list-'))
const local = join(work, 'local')
let vite, server, browser

try {
  await mkdir(join(local, 'Child'), { recursive: true })
  await (await open(join(local, 'Child', 'Other.txt'), 'wx')).close()
  for (let start = 0; start < count - 1; start += 160) {
    await Promise.all(Array.from({ length: Math.min(160, count - 1 - start) }, async (_, offset) => {
      const file = await open(join(local, fileName(start + offset)), 'wx')
      await file.close()
    }))
  }

  vite = await createViteServer({ cacheDir: join(work, 'vite'), server: { middlewareMode: true, hmr: false } })
  server = createHttpServer(async (request, response) => {
    const url = new URL(request.url, 'http://fixture.local')
    if (url.pathname === '/') {
      const html = '<!doctype html><meta charset="utf-8"><div id="app"></div><script type="module" src="/tests/fixtures/file-directory-list.ts"></script>'
      return response.writeHead(200, { 'Content-Type': 'text/html' }).end(await vite.transformIndexHtml('/', html))
    }
    if (url.pathname === '/fixture/local') {
      const folder = url.searchParams.get('path') || ''
      if (!['', 'Child'].includes(folder)) return response.writeHead(404).end()
      const files = await readdir(join(local, folder), { withFileTypes: true })
      const entries = files.map(file => ({
        id: file.name, name: file.name, relativePath: folder ? folder + '/' + file.name : file.name,
        isDirectory: file.isDirectory(), size: 0, modified: 0, playable: false,
      }))
      return response.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ sourceId: 'local-fixture', relativePath: folder, parentPath: folder ? '' : null, entries }))
    }
    if (/^\/fixture\/2\.0\/folders\/(0|99)\/items$/.test(url.pathname)) {
      const offset = Number(url.searchParams.get('offset'))
      const limit = Number(url.searchParams.get('limit'))
      const child = url.pathname.includes('/99/')
      remoteRequests.push({ offset, child })
      if (!child && offset === pageSize && remoteRequests.length === 2) return response.writeHead(503).end('{}')
      const files = child ? [{ id: '109', name: 'Other.txt', type: 'file', size: 0 }] : remoteFiles
      return response.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ entries: files.slice(offset, offset + limit), total_count: files.length }))
    }
    return vite.middlewares(request, response)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_EXECUTABLE })
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
  const origin = 'http://127.0.0.1:' + server.address().port
  await page.goto(origin)
  const area = page.locator('.files-browser')
  const rows = area.locator('[data-directory-index]')
  const row = index => area.locator(`[data-directory-index="${index}"]`)
  const control = index => area.getByRole('button', { name: index === 0 ? 'Child' : fileName(index - 1), exact: true })
  const waitForCount = expected => page.waitForFunction(value =>
    document.querySelector('[data-directory-count]')?.getAttribute('data-directory-count') === String(value), expected)
  const waitForFocus = expected => page.waitForFunction(value =>
    document.activeElement?.closest('[data-directory-index]')?.getAttribute('data-directory-index') === String(value), expected)
  const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  async function jump(bottom) {
    await area.evaluate((element, end) => { element.scrollTop = end ? element.scrollHeight : 0 }, bottom)
    await frames()
  }
  async function selected(expected) {
    await page.waitForFunction(value =>
      document.querySelector('.poster-selection-bar span')?.textContent?.includes(' ' + value + ' '), expected)
  }
  async function toggleSelection() {
    await page.locator('.electron-files-toolbar .more-button').click()
    await page.locator('[data-folder-option]').click()
  }

  async function exerciseDirectory(label) {
    await jump(false)
    await control(0).focus()
    await page.keyboard.press('PageDown')
    await page.waitForFunction(() => document.querySelector('.files-browser').scrollTop > 300)
    await page.keyboard.press('PageUp')
    await page.waitForFunction(() => document.querySelector('.files-browser').scrollTop < 5)
    await page.mouse.move(500, 400)
    await page.mouse.wheel(0, 80000)
    await page.waitForFunction(() => document.querySelector('.files-browser').scrollTop > 10000)

    const scroll = await area.evaluate(async element => {
      let maxRows = 0, blank = 0
      const durations = []
      let previous = await new Promise(requestAnimationFrame)
      for (let step = 1; step <= 40; step++) {
        element.scrollTop = (element.scrollHeight - element.clientHeight) * step / 40
        await new Promise(requestAnimationFrame)
        const now = await new Promise(requestAnimationFrame)
        durations.push((now - previous) / 2)
        previous = now
        const viewport = element.getBoundingClientRect()
        const visible = [...element.querySelectorAll('[data-directory-index]')]
        maxRows = Math.max(maxRows, visible.length)
        if (!visible.some(node => {
          const bounds = node.getBoundingClientRect()
          return bounds.bottom > viewport.top && bounds.top < viewport.bottom
        })) blank++
      }
      return { maxRows, blank, p95FrameMs: durations.sort((a, b) => a - b)[37] }
    })
    assert.equal(scroll.blank, 0)
    assert(scroll.maxRows < 20)
    await control(count - 1).waitFor()

    await jump(false)
    const edge = Number(await rows.last().getAttribute('data-directory-index'))
    assert.equal(await row(edge + 1).count(), 0)
    await control(edge).evaluate(element => element.focus({ preventScroll: true }))
    await page.keyboard.press('Tab')
    await waitForFocus(edge + 1)
    await page.keyboard.press('Shift+Tab')
    await waitForFocus(edge)

    await jump(false)
    await toggleSelection()
    await control(0).focus()
    await page.keyboard.press('Space')
    await selected(1)
    await jump(true)
    await control(count - 1).click({ modifiers: ['Shift'], position: { x: 160, y: 65 } })
    await selected(count)
    assert(await row(count - 1).locator('input').isChecked())
    await jump(false)
    assert(await row(0).locator('input').isChecked())
    await area.locator('.poster-selection-bar button').click()

    await control(0).focus()
    await page.keyboard.press('Enter')
    await area.getByRole('button', { name: 'Other.txt' }).waitFor()
    const beforeBack = remoteRequests.length
    await page.locator('#back').click()
    await waitForCount(count)
    assert.equal(await area.evaluate(element => element.scrollTop), 0)
    assert.equal(remoteRequests.length, beforeBack)
    console.log(label, { count, ...scroll, crossedWindows: true, selected: count, back: true })
  }

  await waitForCount(count)
  await exerciseDirectory('local')
  await page.locator('#remote').click()
  await waitForCount(pageSize)
  await toggleSelection()
  await control(0).focus()
  await page.keyboard.press('Space')
  await selected(1)

  const load = area.locator('.directory-pagination button')
  for (let loaded = pageSize; loaded < count; loaded += pageSize) {
    await load.focus()
    await page.keyboard.press('Enter')
    if (loaded === pageSize) {
      await area.getByRole('alert').waitFor()
      await waitForCount(pageSize)
      await page.keyboard.press('Enter')
    }
    await waitForCount(Math.min(count, loaded + pageSize))
  }
  assert.equal(await load.count(), 0)
  assert.deepEqual(remoteRequests.map(request => request.offset), [
    0, pageSize, ...Array.from({ length: Math.ceil(count / pageSize) - 1 }, (_, index) => pageSize * (index + 1)),
  ])
  assert(remoteRequests.every(request => !request.child))
  await selected(1)
  await jump(false)
  assert(await row(0).locator('input').isChecked())
  await area.locator('.poster-selection-bar button').click()
  console.log('remote pagination', { count, requests: remoteRequests.length, retried: true })
  await exerciseDirectory('remote')

  await page.reload()
  const beforeGrid = remoteRequests.length
  await page.locator('#remote').click()
  await waitForCount(pageSize)
  await page.locator('.electron-files-toolbar .round-button:not(.more-button)').click()
  await area.locator('.folder-browser:not(.folder-browser-list)').waitFor()

  async function chooseDirectoryOption(label, option) {
    const submenu = page.locator('.arco-dropdown-option').filter({ hasText: label })
    await page.locator('#toolbar').click({ position: { x: 1000, y: 10 } })
    await submenu.waitFor({ state: 'hidden', timeout: 5_000 })
    await page.locator('.electron-files-toolbar .more-button').click()
    await submenu.hover({ timeout: 5_000 })
    await page.locator(option).click({ timeout: 5_000 })
  }

  const filterLabel = /^(文件类型|檔案類型|File type) · /
  await chooseDirectoryOption(filterLabel, '[data-file-filter="image"]')
  await waitForCount(1) // Folders stay visible even when no files match.
  await load.click({ timeout: 5_000 })
  await page.waitForFunction(() => document.querySelector('.directory-pagination')?.getAttribute('aria-busy') === 'false')
  await chooseDirectoryOption(filterLabel, '[data-file-filter="document"]')
  await waitForCount(pageSize * 2)

  await chooseDirectoryOption(/^(排序方式|Sort by) · /, '[data-file-sort="name"]')
  await jump(false)
  await row(1).getByRole('button', { name: fileName(pageSize * 2 - 2), exact: true }).waitFor()
  await load.click()
  await waitForCount(pageSize * 3)
  await jump(false)
  await row(1).getByRole('button', { name: fileName(pageSize * 3 - 2), exact: true }).waitFor()
  assert.deepEqual(remoteRequests.slice(beforeGrid), [0, pageSize, pageSize * 2].map(offset => ({ offset, child: false })))
  console.log('remote grid', { sourceEntries: count, loaded: pageSize * 3, filterWithoutMatches: true, descendingAfterAppend: true })
} finally {
  await browser?.close()
  if (server?.listening) await new Promise(resolve => server.close(resolve))
  await vite?.close()
  await rm(work, { recursive: true, force: true })
}
