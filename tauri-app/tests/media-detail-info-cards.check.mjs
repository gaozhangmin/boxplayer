// Offline CSS geometry check of real mounted Vue markup; never starts BoxPlayer.
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : {}) })
try {
  const page = await browser.newPage()
  await page.setContent(readFileSync(process.argv[2] || '/tmp/media-source-card-fixture.html', 'utf8'))
  for (const theme of ['light', 'dark']) for (const width of [420, 900, 1600]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.evaluate(theme => {
      document.documentElement.classList.toggle('dark', theme === 'dark')
      if (theme === 'dark') document.body.setAttribute('arco-theme', 'dark')
      else document.body.removeAttribute('arco-theme')
    }, theme)
    for (const state of ['normal', 'hover', 'focus']) {
      const target = page.locator('.detail-media-card').first()
      if (state === 'hover') await target.hover()
      if (state === 'focus') await target.focus()
      const cards = await page.locator('.detail-media-card').evaluateAll(elements => elements.map(element => {
        const css = getComputedStyle(element), rect = element.getBoundingClientRect()
        return { width: rect.width, height: rect.height, radius: css.borderTopLeftRadius, shadow: css.boxShadow, reflection: css.backgroundImage, blur: css.backdropFilter, fill: css.backgroundColor, border: css.borderTopColor, selected: element.classList.contains('selected'), badge: !!element.querySelector('.detail-media-card-selected-badge'), role: element.getAttribute('role'), title: element.querySelector('.detail-media-card-title-text').textContent }
      }))
      for (const card of cards) {
        assert.equal(card.radius, '20px', JSON.stringify({ theme, width, state, card }))
        assert.ok(parseFloat(card.radius) < Math.min(card.width, card.height) / 4)
        assert.equal(card.shadow, 'none')
        assert.equal(card.reflection, 'none')
        assert.equal(card.blur, 'none')
        assert.equal(card.role, 'button')
        assert.equal(card.selected, card.badge)
      }
      assert.notEqual(cards[1].border, cards[2].border, 'selected audio card must remain distinguishable')
      assert.notEqual(cards[1].fill, cards[2].fill)
      const ordinary = await page.locator('#ordinary-control').evaluate(element => ({ radius: getComputedStyle(element).borderTopLeftRadius, shadow: getComputedStyle(element).boxShadow }))
      assert.equal(ordinary.radius, '999px', 'ordinary controls retain existing glass geometry')
      assert.notEqual(ordinary.shadow, 'none')
    }
  }
  // Reproduce the global cascade on the same markup without the new opt-out.
  const first = page.locator('.detail-media-card').first()
  await first.evaluate(element => element.removeAttribute('data-glass-control'))
  assert.equal(await first.evaluate(element => getComputedStyle(element).borderTopLeftRadius), '999px')
  assert.notEqual(await first.evaluate(element => getComputedStyle(element).boxShadow), 'none')
  await first.evaluate(element => element.setAttribute('data-glass-control', 'off'))
  console.log('PASS: 18 theme/viewport/state combinations; all video/audio/subtitle cards have 20px corners, no shadow/reflection/blur, selected states retained, ordinary buttons unchanged; missing opt-out reproduces 999px defect.')
} finally { await browser.close() }
