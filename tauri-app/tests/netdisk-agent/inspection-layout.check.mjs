// Uses actual mounted component exports from inspection-layout.test.ts.
// No BoxPlayer connection, network requests, credentials or application startup.
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const prefix = process.argv[2] || '/tmp/agent-extended-inspection'
const before = process.argv.includes('--before') ? '.before' : ''
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : {}) })
let cases = 0
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } })
  for (const locale of ['zh-CN', 'en-US']) for (const state of ['empty', 'full']) for (const view of ['tasks', 'tracking', 'notifications', 'replace', 'memory', 'platforms']) {
    await page.setContent(readFileSync(`${prefix}-${view}-${state}-${locale}${before}.html`, 'utf8'))
    for (const width of [320, 420, 560, 900]) {
      await page.locator('#host').evaluate((element, width) => { element.style.width = `${width}px` }, width)
      const result = await page.locator('.na-acq-console').evaluate(root => {
        const rect = element => { const b=element.getBoundingClientRect();return { left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width } }
        const visible = element => element.getBoundingClientRect().width > 0
        const header = root.querySelector('.media-task-head,.tracking-head,.media-notifications-head')
        const buttons = [...root.querySelectorAll('button')].filter(visible).map(element => {
          const tops = new Set()
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
          while(walker.nextNode()) if(walker.currentNode.textContent.trim()) {
            const range = document.createRange();range.selectNodeContents(walker.currentNode)
            for(const r of range.getClientRects()) if(r.width > 0.5) tops.add(Math.round(r.top))
          }
          return { text:element.textContent.trim(),lines:tops.size,...rect(element) }
        })
        const childPage=root.querySelector('.media-task-page,.tracking-page,.media-notifications-page')
        return {
          bounds:rect(root),
          regions:[...root.querySelectorAll('.na-scroll,.acquisition-workspace,.media-task-page,.tracking-page,.media-notifications-page')].map(element=>({name:element.className,client:element.clientWidth,scroll:element.scrollWidth})),
          buttons,
          iconButtons: [...root.querySelectorAll('.media-task-refresh,.tracking-tools button,.media-notifications-actions button:not(.media-notifications-clear)')].filter(visible).map(element => ({ button:rect(element), icon:rect(element.querySelector('svg')) })),
          header:header?{text:rect(header.firstElementChild),actions:rect(header.lastElementChild)}:null,
          padding:childPage?getComputedStyle(childPage).paddingLeft:null,
          controls:[...root.querySelectorAll('input,select,textarea')].filter(visible).map(rect),
          grid:root.querySelector('.na-quick-multi-grid')?getComputedStyle(root.querySelector('.na-quick-multi-grid')).gridTemplateColumns:null,
        }
      })
      const label=`${locale}/${state}/${view}/${width}`
      console.log(JSON.stringify({case:label,viewport:1800,...result}))
      for(const button of result.buttons) {
        assert.ok(button.lines<=1,`wrapped button ${button.text}: ${label}`)
        assert.ok(button.left>=result.bounds.left-1&&button.right<=result.bounds.right+1,`button outside console ${button.text}: ${label}`)
      }
      for (const {button,icon} of result.iconButtons) {
        assert.ok(Math.abs((button.left+button.right)-(icon.left+icon.right))<=2, `icon not horizontally centered: ${label}`)
        assert.ok(Math.abs((button.top+button.bottom)-(icon.top+icon.bottom))<=2, `icon not vertically centered: ${label}`)
      }
      for(const region of result.regions) assert.ok(region.scroll<=region.client+1,`horizontal overflow ${region.name}: ${label}`)
      for(const control of result.controls) assert.ok(control.left>=result.bounds.left-1&&control.right<=result.bounds.right+1,`form control overflow: ${label}`)
      if(result.header&&width<=520) assert.ok(result.header.actions.top>=result.header.text.bottom-1,`toolbar not below title: ${label}`)
      if(result.padding) assert.equal(result.padding,width<=600?'12px':'32px',`page padding: ${label}`)
      if(result.grid) assert.equal(result.grid.split(' ').length,width<=560?2:4,`quick-create columns: ${label}`)
      cases++
    }
  }
  for (const view of ['tasks', 'tracking', 'notifications']) {
    await page.setContent(readFileSync(`${prefix}-standalone-${view}-full-zh-CN${before}.html`, 'utf8'))
    await page.locator('#host').evaluate(element => { element.style.width = '900px' })
    const padding = await page.locator('.acquisition-workspace').evaluate(root => [getComputedStyle(root).paddingLeft, getComputedStyle(root.firstElementChild).paddingLeft])
    assert.deepEqual(padding, ['18px', '32px'], `standalone default changed: ${view}`)
  }
  console.log(`PASS: standalone wrapper 18px + page 32px defaults preserved; ${cases} actual-component layout cases, 4 console tabs + 3 queue views, empty/populated, Chinese/English, 320/420/560/900px containers in a fixed 1800px viewport`)
} finally { await browser.close() }
