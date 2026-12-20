import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { generalPreferences, setDisplayPreference } from '@/features/library/displayPreferences'
import {
  libraryBrowseScope,
  readScopeFilter,
  readScopeLayout,
  readScopeSort,
  serverBrowseScope,
  writeScopeFilter,
  writeScopeLayout,
  writeScopeSort,
} from '@/features/library/browsePreferences'
import ServerWorkspace from '@/features/servers/ServerWorkspace.vue'
import { browseServer, normalizeItem, serverDetail, serverExtras, serverFacets, similarServerItems } from '@/features/servers/workspace'

vi.mock('@/features/library/catalog', () => ({ useVideoCatalog: () => ({ play: vi.fn(), playMany: vi.fn() }) }))
vi.mock('@/platform/native', () => ({ nativeCall: vi.fn(async () => true), isNative: () => false }))
vi.mock('@/features/sources/serverMetadata', () => ({ serverArtwork: vi.fn() }))
vi.mock('@/features/sources/mediaServer', () => ({ serverFavorite: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/sources/playlists', async original => ({
  ...await original<typeof import('@/features/sources/playlists')>(),
  createServerPlaylist: vi.fn(),
  deleteServerPlaylist: vi.fn(),
  deleteServerMedia: vi.fn(),
  listServerPlaylists: vi.fn(),
  serverPlaylistMembership: vi.fn(),
  setServerPlaylistMembership: vi.fn(),
}))
vi.mock('@/features/servers/workspace', async original => ({
  ...await original<typeof import('@/features/servers/workspace')>(),
  browseServer: vi.fn(),
  collectPlayable: vi.fn(),
  collectEpisodeQueue: vi.fn(),
  serverDetail: vi.fn(),
  serverExtras: vi.fn(),
  similarServerItems: vi.fn(),
  serverFacets: vi.fn(),
  setWatched: vi.fn(),
}))

const account = {
  id: 'server-remember-test',
  providerId: 'jellyfin' as const,
  userId: 'u1',
  name: 'Emby Test',
  baseUrl: 'https://server.example',
  authOrigins: ['https://server.example'],
}
const movie = normalizeItem({ Id: 'm1', Name: 'Film', Type: 'Movie' }, false)
const stubs = {
  AnchoredMenu: defineComponent({ props: ['label'], template: '<div role="menu" :aria-label="label"><slot/></div>' }),
  ServerArtwork: defineComponent({ template: '<span class="art" />' }),
  Teleport: true,
}

describe('per-scope remember layout/filter/sort preferences', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      get length() { return store.size },
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
      clear: () => { store.clear() },
      key: (index: number) => [...store.keys()][index] ?? null,
    })
    Object.assign(generalPreferences, {
      defaultLayout: 'grid',
      rememberLayout: false,
      rememberFilter: false,
      rememberSort: false,
    })
    vi.clearAllMocks()
    vi.mocked(serverDetail).mockRejectedValue(new Error('Virtual folder'))
    vi.mocked(similarServerItems).mockResolvedValue([])
    vi.mocked(serverFacets).mockResolvedValue([])
    vi.mocked(serverExtras).mockResolvedValue([])
    vi.mocked(browseServer).mockResolvedValue({ items: [movie] })
  })

  afterEach(() => {
    Object.assign(generalPreferences, {
      defaultLayout: 'grid',
      rememberLayout: false,
      rememberFilter: false,
      rememberSort: false,
    })
    vi.unstubAllGlobals()
  })

  it('persists layout, filter, and sort per scope only when each remember switch is enabled', () => {
    const moviesScope = libraryBrowseScope('movies/all')
    const tvScope = libraryBrowseScope('tv/all')

    writeScopeLayout(moviesScope, 'list')
    writeScopeSort(moviesScope, { sort: 'addedAt', descending: true })
    writeScopeFilter(moviesScope, { localOnly: true })
    expect(readScopeLayout(moviesScope)).toBe('grid')
    expect(readScopeSort(moviesScope)).toBeUndefined()
    expect(readScopeFilter(moviesScope, raw => ({ localOnly: raw.localOnly === true }))).toEqual({ localOnly: false })

    setDisplayPreference('general', 'defaultLayout', 'list')
    expect(readScopeLayout(moviesScope)).toBe('list')

    setDisplayPreference('general', 'rememberLayout', true)
    setDisplayPreference('general', 'rememberSort', true)
    setDisplayPreference('general', 'rememberFilter', true)
    writeScopeLayout(moviesScope, 'grid')
    writeScopeSort(moviesScope, { sort: 'addedAt', descending: true })
    writeScopeFilter(moviesScope, { localOnly: true })

    expect(readScopeLayout(moviesScope)).toBe('grid')
    expect(readScopeLayout(tvScope)).toBe('list')
    expect(readScopeSort(moviesScope)).toEqual({ sort: 'addedAt', descending: true })
    expect(readScopeSort(tvScope)).toBeUndefined()
    expect(readScopeFilter(moviesScope, raw => ({ localOnly: raw.localOnly === true }))).toEqual({ localOnly: true })
    expect(readScopeFilter(tvScope, raw => ({ localOnly: raw.localOnly === true }))).toEqual({ localOnly: false })
  })

  it('persists and resets ServerWorkspace layout, watched filter, and sort per library according to remember switches', async () => {
    const moviesRoute = { kind: 'category' as const, category: 'movies' as const, title: 'Movies' }
    const showsRoute = { kind: 'category' as const, category: 'shows' as const, title: 'Shows' }

    const first = mount(ServerWorkspace, { props: { account, initialRoute: moviesRoute }, global: { stubs } })
    await flushPromises()
    await first.get('[data-testid="server-filter-button"]').trigger('click')
    await first.findAll('[role="menuitemradio"]').find(b => b.text() === '未观看')!.trigger('click')
    await flushPromises()
    await first.get('.server-sort-button').trigger('click')
    await first.findAll('.server-sort-menu [role="menuitemradio"]').find(b => b.text() === '添加日期')!.trigger('click')
    await flushPromises()
    expect(vi.mocked(browseServer).mock.calls.at(-1)?.[2]).toMatchObject({ watched: 'no', sort: 'addedAt' })
    first.unmount()

    const afterReset = mount(ServerWorkspace, { props: { account, initialRoute: moviesRoute }, global: { stubs } })
    await flushPromises()
    expect(vi.mocked(browseServer).mock.calls.at(-1)?.[2]).toMatchObject({ sort: 'sortName' })
    expect(vi.mocked(browseServer).mock.calls.at(-1)?.[2]?.watched).toBeUndefined()
    afterReset.unmount()

    setDisplayPreference('general', 'rememberLayout', true)
    setDisplayPreference('general', 'rememberFilter', true)
    setDisplayPreference('general', 'rememberSort', true)

    const remembered = mount(ServerWorkspace, { props: { account, initialRoute: moviesRoute }, global: { stubs } })
    await flushPromises()
    await remembered.get('[aria-label="列表视图"]').trigger('click')
    await remembered.get('[data-testid="server-filter-button"]').trigger('click')
    await remembered.findAll('[role="menuitemradio"]').find(b => b.text() === '已观看')!.trigger('click')
    await flushPromises()
    await remembered.get('.server-sort-button').trigger('click')
    await remembered.findAll('.server-sort-menu [role="menuitemradio"]').find(b => b.text() === '制作年份')!.trigger('click')
    await flushPromises()
    remembered.unmount()

    const otherScope = mount(ServerWorkspace, { props: { account, initialRoute: showsRoute }, global: { stubs } })
    await flushPromises()
    expect(otherScope.find('.library-shell').classes()).not.toContain('library-shell-list')
    expect(vi.mocked(browseServer).mock.calls.at(-1)?.[2]).toMatchObject({ sort: 'sortName' })
    expect(vi.mocked(browseServer).mock.calls.at(-1)?.[2]?.watched).toBeUndefined()
    otherScope.unmount()

    const restored = mount(ServerWorkspace, { props: { account, initialRoute: moviesRoute }, global: { stubs } })
    await flushPromises()
    expect(restored.find('.library-shell').classes()).toContain('library-shell-list')
    expect(vi.mocked(browseServer).mock.calls.at(-1)?.[2]).toMatchObject({ watched: 'yes', sort: 'year' })
    expect(readScopeLayout(serverBrowseScope(account.id, moviesRoute))).toBe('list')
    restored.unmount()
  })
})
