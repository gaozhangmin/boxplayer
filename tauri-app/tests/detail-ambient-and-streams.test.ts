import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from 'vue/compiler-sfc'
import {
  ambientPaletteCssVars,
  computeDetailAmbientPalette,
  extractAmbientPaletteFromPixels,
} from '@/components/media-detail/detailAmbientColor'
import {
  clearExternalRatingsCache,
  fetchExternalRatings,
  parseExternalRatingsPayload,
} from '@/components/media-detail/externalRatings'
import ServerDetail from '@/features/servers/electron/ServerDetail.vue'
import { normalizeItem } from '@/features/servers/workspace'

const account = {
  id: 'srv-1',
  providerId: 'emby' as const,
  name: 'Emby',
  baseUrl: 'https://emby.invalid',
  authOrigins: [],
}

describe('desktop detail ambient color, ratings, and stream pickers', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearExternalRatingsCache()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('derives dark cinema and light wash ambient palettes from pixels', () => {
    // 2x2 teal pixels
    const pixels = new Uint8ClampedArray([
      24, 152, 168, 255,
      28, 160, 174, 255,
      20, 144, 160, 255,
      30, 164, 178, 255,
    ])
    const palette = extractAmbientPaletteFromPixels(pixels)
    expect(palette).not.toBeNull()
    expect(palette!.darkBg).toMatch(/^rgb\(\d+, \d+, \d+\)$/)
    expect(palette!.lightBg).toMatch(/^rgb\(\d+, \d+, \d+\)$/)

    const vars = ambientPaletteCssVars(palette)
    expect(vars['--detail-ambient-dark-bg']).toBe(palette!.darkBg)
    expect(vars['--detail-ambient-light-bg']).toBe(palette!.lightBg)

    const warm = computeDetailAmbientPalette(235, 92, 42)
    expect(warm.darkBg).not.toBe(palette!.darkBg)
    expect(warm.lightBg).not.toBe(palette!.lightBg)
  })

  it('parses and caches boxplayer-api multi-platform ratings', async () => {
    expect(parseExternalRatingsPayload({
      imdb: 8.64,
      trakt: 8.9,
      rottenTomatoesCritic: 89,
      rottenTomatoesAudience: 88,
    })).toEqual({
      imdb: 8.6,
      trakt: 8.9,
      rottenTomatoesCritic: 89,
      rottenTomatoesAudience: 88,
    })

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ imdb: 8.4, trakt: 8.1, rottenTomatoesCritic: 92, rottenTomatoesAudience: 85 }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const first = await fetchExternalRatings({ imdbId: 'tt1234567', isMovie: true })
    const second = await fetchExternalRatings({ imdbId: 'tt1234567', isMovie: true })
    expect(first).toEqual({ imdb: 8.4, trakt: 8.1, rottenTomatoesCritic: 92, rottenTomatoesAudience: 85 })
    expect(second).toEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows stream picker pills per rule (video > 1 without disabled, audio/subtitle >= 1 with disabled) and syncs MediaDetailInfo cards', async () => {
    const item = normalizeItem({
      Id: 'movie-1',
      Type: 'Movie',
      Name: 'Demo',
      MediaSources: [{
        Id: 'src-1',
        MediaStreams: [
          { Type: 'Video', Index: 0, Codec: 'hevc', Width: 3840, Height: 2160, DisplayTitle: '4K HEVC' },
          { Type: 'Audio', Index: 1, Codec: 'aac', Language: 'chi', DisplayTitle: '国语 AAC', IsDefault: true },
          { Type: 'Subtitle', Index: 2, Codec: 'ass', Language: 'chi', DisplayTitle: '简体中文', IsDefault: true },
        ],
      }],
    }, false)

    const wrapper = mount(ServerDetail, {
      props: { item, account, children: [], similar: [], menuEntries: [] },
      global: {
        plugins: [createPinia()],
        stubs: {
          ServerArtwork: true,
          MediaSourceRatings: true,
          ElectronTrigger: {
            template: '<div class="stub-trigger"><slot /><slot name="content" /></div>',
          },
        },
      },
    })
    await flushPromises()

    // Single video stream -> video picker hidden; single audio & subtitle -> shown (count + Disabled > 1)
    expect(wrapper.find('[data-stream-picker="video"]').exists()).toBe(false)
    expect(wrapper.find('[data-stream-picker="audio"]').exists()).toBe(true)
    expect(wrapper.find('[data-stream-picker="subtitle"]').exists()).toBe(true)

    // Disable subtitle from stream menu -> syncs card aria-pressed to false & emits disabled track on play
    const subtitleTrigger = wrapper.findAll('.stub-trigger').find(el => el.find('[data-stream-picker="subtitle"]').exists())!
    const disableButton = subtitleTrigger.findAll('.detail-version-option').find(el => el.text().includes('禁用'))!
    await disableButton.trigger('click')
    expect(wrapper.get('.detail-media-card-subtitle').attributes('aria-pressed')).toBe('false')

    await wrapper.get('.play-button').trigger('click')
    expect(wrapper.emitted('play')?.[0]).toEqual([
      item,
      { subtitle: { ordinal: 0, disabled: true } },
    ])

    wrapper.unmount()
  })

  it('compiles dark-mode ambient workspace and card selectors without truncating at :global()', () => {
    const checkScopedDarkCss = (relativePath: string, expectedSubstrings: string[]) => {
      const fullPath = resolve(__dirname, '..', relativePath)
      const source = readFileSync(fullPath, 'utf8')
      const { descriptor } = parse(source, { filename: fullPath })
      const compiled = descriptor.styles
        .map((block, index) => {
          const result = compileStyle({
            source: block.content,
            filename: fullPath,
            id: `data-v-test-${index}`,
            scoped: block.scoped,
          })
          expect(result.errors).toEqual([])
          return result.code
        })
        .join('\n')

      for (const expected of expectedSubstrings) {
        expect(compiled).toContain(expected)
      }
      expect(compiled).not.toMatch(/(?:^|[}\s]):root\.dark\s*\{/m)
      expect(compiled).not.toMatch(/(?:^|[}\s])html\.dark\s*\{/m)
      expect(compiled).not.toMatch(/(?:^|[}\s])body\[arco-theme=['"]dark['"]\]\s*\{/m)
    }

    checkScopedDarkCss('src/features/library/LibraryWorkspace.vue', [
      ':root.dark .video-workspace.has-workspace-ambient[data-v-test-0]',
      '--workspace-ambient-dark-bg',
      '--workspace-ambient-dark-glow',
    ])
    checkScopedDarkCss('src/features/servers/ServerWorkspace.vue', [
      ':root.dark .server-workspace.has-workspace-ambient[data-v-test-0]',
      '--workspace-ambient-dark-bg',
      '--workspace-ambient-dark-glow',
    ])
    checkScopedDarkCss('src/features/servers/electron/ServerPosterRow.vue', [
      ':root.dark .poster-meta h5[data-v-test-0]',
    ])
    checkScopedDarkCss('src/features/servers/electron/ServerResumeRow.vue', [
      ':root.dark .resume-card-body h5[data-v-test-0]',
    ])
    checkScopedDarkCss('src/features/servers/electron/ServerStatsRow.vue', [
      'html.dark .stat-card[data-v-test-0]',
    ])
    checkScopedDarkCss('src/features/media/electron/layout/PanHubResultGroup.vue', [
      "body[arco-theme='dark'] .ph-card[data-v-test-0]",
    ])
  })

  it('keeps detail action-buttons and stream pickers aligned to full actions-stack width on one equal-track row', () => {
    const mediaDetailLess = readFileSync(
      resolve(__dirname, '..', 'src/components/media-detail/media-detail.less'),
      'utf8',
    )
    const detailGlassLess = readFileSync(
      resolve(__dirname, '..', 'src/components/media-detail/detail-glass.less'),
      'utf8',
    )

    expect(mediaDetailLess).toContain('.media-detail .detail-stream-pickers {\n  display: grid;\n  grid-auto-flow: column;\n  grid-auto-columns: minmax(0, 1fr);')
    expect(mediaDetailLess).toContain('.media-detail .detail-stream-pickers > .electron-trigger {\n  display: flex;\n  width: 100%;')
    expect(detailGlassLess).toContain('.media-detail .action-buttons {\n  display: grid;\n  grid-auto-flow: column;\n  grid-auto-columns: minmax(0, 1fr);')
    expect(detailGlassLess).toContain('.media-detail .action-buttons .action-button {\n  width: 100%;\n  min-width: 0;\n  height: 40px;')

    const mediaDetailVue = readFileSync(
      resolve(__dirname, '..', 'src/features/library/electron/MediaDetail.vue'),
      'utf8',
    )
    expect(mediaDetailVue).toContain('<template v-if="librarySubtitleCards.length > 0" #streams>')
    expect(mediaDetailVue).not.toContain('data-stream-picker="video"')
  })
})
