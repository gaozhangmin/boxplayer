import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import LibraryPreferences from '@/features/settings/LibraryPreferences.vue'
import { generalPreferences, seriesPreferences, setDisplayPreference } from '@/features/library/displayPreferences'
import { displayScopeAllows, movieVersionItems, playbackVersions } from '@/features/library/electron/seriesVersionPreferences'
import type { MediaLibraryItem } from '@/features/files/electron/mediaTypes'
import { useSettingsStore } from '@/stores/settings'
import { visibleSeriesSeasons } from '@/features/library/electron/mediaCoverage'

const initialGeneral = { ...generalPreferences }
const initialSeries = { ...seriesPreferences }
beforeEach(() => {
  setActivePinia(createPinia())
  const saved = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() { return saved.size },
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value) },
    removeItem: (key: string) => { saved.delete(key) },
    clear: () => { saved.clear() },
    key: (index: number) => [...saved.keys()][index] ?? null,
  })
  Object.assign(generalPreferences, initialGeneral)
  Object.assign(seriesPreferences, initialSeries)
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  Object.assign(generalPreferences, initialGeneral)
  Object.assign(seriesPreferences, initialSeries)
  vi.unstubAllGlobals()
})

describe('library settings panel', () => {
  it('mounts without changing preferences and exposes only supported controls', () => {
    const wrapper = mount(LibraryPreferences)
    expect(wrapper.findAll('[role="switch"], select')).toHaveLength(31)
    expect(wrapper.find('[data-testid="optional-module-preferences"]').exists()).toBe(false)
    expect(localStorage.length).toBe(0)
    expect(wrapper.text()).not.toMatch(/自动下载字幕|文件管理|自动选择下一集|匿名错误报告|排列顺序|打开系列/)
  })

  it.each(['showFileNames', 'posterTitles', 'recentlyPlayed', 'showFavoriteFlag', 'watchIndicators', 'hideSpoilers', 'showMissingSeasons', 'showMissingEpisodes', 'rememberLayout', 'rememberFilter', 'rememberSort'] as const)('persists %s to the existing reactive preferences and broadcasts the existing event', async key => {
    const wrapper = mount(LibraryPreferences, { props: { section: 'all' } })
    const value = !generalPreferences[key]
    const listener = vi.fn()
    window.addEventListener('boxplayer:general-preferences', listener)
    try {
      await wrapper.get(`[data-testid="general-${key}"]`).trigger('click')
      expect(generalPreferences[key]).toBe(value)
      expect(localStorage.getItem('general.' + key)).toBe(JSON.stringify(value))
      expect(listener).toHaveBeenCalledOnce()
    } finally { window.removeEventListener('boxplayer:general-preferences', listener) }
  })

  it('controls missing seasons and episodes separately without adding files to placeholders', async () => {
    const wrapper = mount(LibraryPreferences, { props: { section: 'library' } })
    const file = { id: 'owned' } as MediaLibraryItem['driveFiles'][number]
    const owned = { id: 1, seasonNumber: 1, episodeNumber: 1, name: 'Pilot', driveFiles: [file] }
    const item = {
      id: 'series',
      type: 'tv',
      expectedSeasons: [{ seasonNumber: 1, episodeCount: 2 }, { seasonNumber: 2, episodeCount: 1 }],
      seasons: [{ id: 1, seasonNumber: 1, name: 'Season 1', episodeCount: 1, episodes: [owned] }],
    } as MediaLibraryItem
    const visible = () => visibleSeriesSeasons(item, generalPreferences.showMissingSeasons, generalPreferences.showMissingEpisodes)
    expect(visible().map(season => season.episodes?.map(episode => episode.driveFiles.length))).toEqual([[1, 0], [0]])
    await wrapper.get('[data-testid="general-showMissingSeasons"]').trigger('click')
    expect(visible().map(season => season.seasonNumber)).toEqual([1])
    await wrapper.get('[data-testid="general-showMissingEpisodes"]').trigger('click')
    expect(visible()[0]?.episodes).toEqual([owned])
    expect(item.seasons?.[0]?.episodes).toEqual([owned])
  })

  it('keeps scope values compatible with the actual Logo/rating consumers', async () => {
    const wrapper = mount(LibraryPreferences)
    for (const key of ['logo', 'ratings'] as const) {
      await wrapper.get(`[data-testid="general-${key}"]`).setValue('movie')
      expect(displayScopeAllows(generalPreferences[key], true)).toBe(true)
      expect(displayScopeAllows(generalPreferences[key], false)).toBe(false)
      await wrapper.get(`[data-testid="general-${key}"]`).setValue('off')
      expect(displayScopeAllows(generalPreferences[key], true)).toBe(false)
    }
    expect(wrapper.get('[data-testid="general-dailyPicks"]').findAll('option').map(option => option.attributes('value'))).toEqual(['all', 'movie', 'tv'])
    await wrapper.get('[data-testid="general-dailyPicks"]').setValue('tv')
    expect(generalPreferences.dailyPicks).toBe('tv')
    await wrapper.get('[data-testid="general-defaultLayout"]').setValue('list')
    expect(generalPreferences.defaultLayout).toBe('list')
    expect(localStorage.getItem('general.defaultLayout')).toBe('"list"')
  })

  it.each(['showMovies', 'showTV', 'useTMDB', 'useCustom', 'mergeVersions'] as const)('writes %s through the existing series preference event', async key => {
    const wrapper = mount(LibraryPreferences, { props: { section: 'series' } })
    const value = !seriesPreferences[key]
    await wrapper.get(`[data-testid="series-${key}"]`).trigger('click')
    expect(seriesPreferences[key]).toBe(value)
    expect(localStorage.getItem('series.' + key)).toBe(JSON.stringify(value))
  })

  it('updates actual version selection and merge consumers without changing playback code', async () => {
    const wrapper = mount(LibraryPreferences)
    const files = [{ id: 'small', fileSize: 10 }, { id: 'large', fileSize: 100 }] as MediaLibraryItem['driveFiles']
    const movie = { id: 'movie', type: 'movie', driveFiles: files } as MediaLibraryItem
    await wrapper.get('[data-testid="series-defaultVersion"]').setValue('largest')
    expect(playbackVersions(files)[0]?.id).toBe('large')
    await wrapper.get('[data-testid="series-playbackVersion"]').setValue('smallest')
    expect(playbackVersions(files)[0]?.id).toBe('small')
    await wrapper.get('[data-testid="series-mergeVersions"]').trigger('click')
    expect(wrapper.get('[data-testid="series-defaultVersion"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="series-playbackVersion"]').attributes('disabled')).toBeUndefined()
    expect(movieVersionItems([movie]).map(item => item.driveFiles[0]?.id)).toEqual(['large', 'small'])
  })

  it('reflects changes made through the existing preference path and switches sections/language', async () => {
    const wrapper = mount(LibraryPreferences, { props: { section: 'library' } })
    expect(wrapper.find('[data-testid="series-preferences"]').exists()).toBe(false)
    setDisplayPreference('general', 'showFileNames', true)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="general-showFileNames"]').attributes('aria-checked')).toBe('true')
    useSettingsStore().value.language = 'en'
    await wrapper.setProps({ section: 'series' })
    expect(wrapper.text()).toContain('Series & versions')
    expect(wrapper.find('[data-testid="library-preferences"]').exists()).toBe(false)
  })

  it('displays legacy daily movie scope without rewriting its stored value', () => {
    setDisplayPreference('general', 'dailyPicks', 'movies')
    const wrapper = mount(LibraryPreferences)
    expect((wrapper.get('[data-testid="general-dailyPicks"]').element as HTMLSelectElement).value).toBe('movie')
    expect(localStorage.getItem('general.dailyPicks')).toBe('"movies"')
    expect(generalPreferences.dailyPicks).toBe('movies')
  })

  it('lets the settings host disable the controls without altering values', () => {
    const wrapper = mount(LibraryPreferences, { props: { disabled: true } })
    expect(wrapper.findAll('fieldset').every(fieldset => fieldset.attributes('disabled') !== undefined)).toBe(true)
    expect(localStorage.length).toBe(0)
  })

  it('supports the settings host mode contract with precedence over the section alias', async () => {
    const wrapper = mount(LibraryPreferences, { props: { mode: 'library', section: 'series' } })
    expect(wrapper.find('[data-testid="library-preferences"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="series-preferences"]').exists()).toBe(false)
    await wrapper.setProps({ mode: 'series' })
    expect(wrapper.find('[data-testid="library-preferences"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="series-preferences"]').exists()).toBe(true)
    await wrapper.setProps({ mode: 'all' })
    expect(wrapper.findAll('fieldset')).toHaveLength(3)
  })

  it('exposes resource modules and layout controls in general mode without the removed optional module section', () => {
    const wrapper = mount(LibraryPreferences, { props: { mode: 'general' } })
    expect(wrapper.find('[data-testid="optional-module-preferences"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="resource-module-preferences"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="layout-preferences"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="library-preferences"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="series-preferences"]').exists()).toBe(false)
    expect(wrapper.findAll('[role="switch"], select')).toHaveLength(11)
  })

  it('reports failed persistence and restores the control without changing the preference', async () => {
    const wrapper = mount(LibraryPreferences)
    const original = generalPreferences.showFileNames
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('storage unavailable') })
    await wrapper.get('[data-testid="general-showFileNames"]').trigger('click')
    expect(wrapper.get('[role="alert"]').text()).toContain('无法保存')
    expect(generalPreferences.showFileNames).toBe(original)
    expect(wrapper.get('[data-testid="general-showFileNames"]').attributes('aria-checked')).toBe(String(original))
    vi.restoreAllMocks()
    await wrapper.get('[data-testid="general-showFileNames"]').trigger('click')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(generalPreferences.showFileNames).toBe(!original)
  })
})
