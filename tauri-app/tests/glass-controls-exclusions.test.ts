import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ProviderCatalog from '@/features/intelligence/cc-switch/ProviderCatalog.vue'

const glassCss = readFileSync(resolve('src/styles/glass-controls.css'), 'utf8')

function extractExclusionSelectors(): string[] {
  const match = glassCss.match(
    /:root:root:not\(\.player-window\) body :is\(button[\s\S]*?\):not\(:where\(([\s\S]*?)\)\)\s*\{/,
  )
  expect(match?.[1]).toBeTruthy()
  return match![1]
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
}

function isExcludedFromGlass(el: Element, exclusions: string[]): boolean {
  return exclusions.some(sel => {
    if (sel === ':has(img)') return el.querySelector('img') !== null
    return el.matches(sel)
  })
}

describe('glass-controls.css exclusions', () => {
  it('excludes all buttons inside ProviderCatalog (add-provider page) from liquid glass', () => {
    const exclusions = extractExclusionSelectors()
    const wrapper = mount(ProviderCatalog, { attachTo: document.body })
    try {
      const buttons = [...wrapper.element.querySelectorAll('button')]
      expect(buttons.length).toBeGreaterThan(20)
      for (const button of buttons) {
        expect(
          isExcludedFromGlass(button, exclusions),
          `Expected ProviderCatalog button "${button.textContent?.trim()}" to be excluded from liquid glass`,
        ).toBe(true)
      }
      const ordinary = document.createElement('button')
      ordinary.textContent = 'Ordinary action'
      document.body.append(ordinary)
      expect(isExcludedFromGlass(ordinary, exclusions)).toBe(false)
      ordinary.remove()
    } finally {
      wrapper.unmount()
    }
  })

  it('excludes audited non-glass cards, pickers, tiles, swatches, and provider controls', () => {
    const exclusions = extractExclusionSelectors()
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
          isExcludedFromGlass(el, exclusions),
          `Expected ${el.tagName}.${el.className} to be excluded from liquid glass`,
        ).toBe(true)
      }
    } finally {
      host.remove()
    }
  })
})
