// Isolated CSS layout regression. Uses markup exported by workspace-layout.test.ts;
// does not start or connect to BoxPlayer. Run with an installed headless browser.
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const fixture = process.argv[2] || '/tmp/agent-extended-workspace-layout.html'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : {}) })
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } })
  await page.setContent(readFileSync(fixture, 'utf8'))
  for (const width of [640, 900, 1100, 1500]) {
    await page.locator('#host').evaluate((element, value) => { element.style.width = `${value}px` }, width)
    const layout = await page.locator('.na-workspace').evaluate(root => {
      const rect = element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width } }
      const main = root.querySelector('.na-ws-main')
      const panel = root.querySelector('.na-ws-panel')
      const selectors = '.na-mini-btn,.na-ws-tabs button,.na-tool-link,.na-exec-btn,.na-send-btn'
      return {
        root: rect(root), main: rect(main), panel: rect(panel), clientWidth: root.clientWidth, scrollWidth: root.scrollWidth,
        buttons: [...root.querySelectorAll(selectors)].map(element => ({ text: element.textContent.trim(), nowrap: getComputedStyle(element).whiteSpace, rect: rect(element), clientWidth: element.clientWidth, scrollWidth: element.scrollWidth })),
        alerts: [...root.querySelectorAll('.na-schedule-alert-row')].map(element => ({ row: rect(element), text: rect(element.firstElementChild), actions: rect(element.lastElementChild) })),
        title: rect(root.querySelector('.na-staging-titles strong')), hash: rect(root.querySelector('.na-hash-pill')),
        hashText: root.querySelector('.na-hash-pill').textContent.trim(),
        composer: rect(root.querySelector('.na-composer')), model: rect(root.querySelector('.na-model-btn')), select: rect(root.querySelector('.na-model-override')),
      }
    })
    console.log(JSON.stringify({ viewportWidth: 1800, containerWidth: width, ...layout }))
    assert.ok(layout.scrollWidth <= layout.clientWidth + 1, `workspace overflow at ${width}`)
    assert.ok(layout.panel.left >= layout.main.right - 1, `not two columns at ${width}`)
    assert.ok(Math.abs(layout.panel.top - layout.main.top) < 1, `panel moved below conversation at ${width}`)
    for (const button of layout.buttons) {
      assert.equal(button.nowrap, 'nowrap', `button can wrap: ${button.text}`)
      assert.ok(button.scrollWidth <= button.clientWidth + 1, `button compressed: ${button.text}`)
      assert.ok(button.rect.left >= layout.root.left - 1 && button.rect.right <= layout.root.right + 1, `button outside workspace: ${button.text}`)
    }
    for (const alert of layout.alerts) {
      if (layout.main.width <= 620) assert.ok(alert.actions.top >= alert.text.bottom - 1, 'alert actions must be below text')
      else assert.ok(alert.actions.left >= alert.text.right - 1, 'alert text overlaps actions')
    }
    assert.ok(layout.hash.top >= layout.title.bottom - 1 || layout.hash.left >= layout.title.right - 1, 'title overlaps hash')
    assert.equal(layout.hashText, 'hash: ecceb130ba')
    for (const control of [layout.model, layout.select]) assert.ok(control.right <= layout.composer.right + 1 && control.left >= layout.composer.left - 1, 'model control overflow')
  }
  // Narrow workspaces retain the right console independently of viewport width.
  for (const viewportWidth of [900, 1800]) {
    await page.setViewportSize({ width: viewportWidth, height: 1100 })
    await page.locator('#host').evaluate(element => { element.style.width = '640px' })
    const sideBySide = await page.evaluate(() => document.querySelector('.na-ws-panel').getBoundingClientRect().left >= document.querySelector('.na-ws-main').getBoundingClientRect().right - 1)
    assert.ok(sideBySide, `container layout depends on viewport ${viewportWidth}`)
  }
  await page.locator('.na-ws-panel').evaluate(element => element.remove())
  const full = await page.locator('.na-ws-main').evaluate(element => Math.abs(element.getBoundingClientRect().width - element.parentElement.clientWidth) < 1)
  assert.ok(full, 'closing the console leaves unused grid columns')
  console.log('PASS: narrow/normal/wide containers, wide/narrow viewports, non-compressed controls, notices, Diff and composer; closed-console full width')
} finally { await browser.close() }
