import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ProviderCatalog from '@/features/intelligence/cc-switch/ProviderCatalog.vue'

const glassCss = readFileSync(resolve('src/styles/glass-controls.css'), 'utf8')

function extractInclusionSelector(): string {
  const match = glassCss.match(/\/\* Whitelisted glass controls only \*\/\s*([^{]+)\{/)
  expect(match?.[1]).toBeTruthy()
  expect(match![1]).not.toMatch(/(^|[\s,(])button(?=[\s,):]|$)/)
  return match![1]
    .split(',')
    .map(part => part.trim().replace(/^:root:not\(\.player-window\)\s+/, ''))
    .join(', ')
}

describe('glass-controls.css exclusions', () => {
  it('excludes all buttons inside ProviderCatalog (add-provider page) from liquid glass', () => {
    const inclusion = extractInclusionSelector()
    const wrapper = mount(ProviderCatalog, { attachTo: document.body })
    try {
      const buttons = [...wrapper.element.querySelectorAll('button')]
      expect(buttons.length).toBeGreaterThan(20)
      for (const button of buttons) {
        expect(
          button.matches(inclusion),
          `Expected ProviderCatalog button "${button.textContent?.trim()}" to be excluded from liquid glass`,
        ).toBe(false)
      }
      const ordinary = document.createElement('button')
      ordinary.textContent = 'Ordinary action'
      document.body.append(ordinary)
      expect(ordinary.matches(inclusion)).toBe(false)
      ordinary.remove()
    } finally {
      wrapper.unmount()
    }
  })

  it('excludes audited non-glass cards, pickers, tiles, swatches, and provider controls', () => {
    const inclusion = extractInclusionSelector()
    const host = document.createElement('div')
    host.innerHTML = `
      <section class="cc-provider-manager">
        <button class="primary">添加供应商</button>
        <button class="cc-model-toggle">v</button>
      </section>
      <section class="provider-auth"><button>登录</button></section>
      <div class="category-grid"><button class="category-tile">电影</button></div>
      <div class="library-card interactive" role="button">Emby Item</div>
      <button class="endpoint-choice">Endpoint</button>
      <button class="collection-choice">Playlist</button>
      <button class="login-provider-side-item">115</button>
      <button class="account-select">Account</button>
      <button class="lim-plan">Pro Plan</button>
      <div class="book-group wide book-folder-group" role="button">Folder</div>
      <div class="book-list-item" role="button">Book</div>
      <button class="book-nav-item">全部书籍</button>
      <button class="edge-trigger trigger-left"></button>
      <button class="selection-color-swatch"></button>
      <button class="aml-home-tile">Tile</button>
      <button class="aml-home-song-item">Song</button>
      <button class="win-dot close"></button>
      <button class="home-discovery-song">Discovery</button>
      <article class="media-trending-card" role="button">Trending</article>
      <button class="gs-page-tab">本地</button>
      <button class="font-picker-trigger">预览</button>
      <button class="playback-server-open">管理</button>
      <button class="danmaku-btn">恢复默认</button>
      <button class="na-mcp-btn">复制令牌</button>
      <button class="na-session-select">Session</button>
    `
    document.body.append(host)
    try {
      const candidates = [...host.querySelectorAll('button, [role="button"]')]
      expect(candidates.length).toBeGreaterThanOrEqual(25)
      for (const el of candidates) {
        expect(
          el.matches(inclusion),
          `Expected ${el.tagName}.${el.className} to be excluded from liquid glass`,
        ).toBe(false)
      }
    } finally {
      host.remove()
    }
  })
})
