import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useVideoCatalog, type VideoItem } from '@/features/library/catalog'
import type { MediaEpisode, MediaLibraryItem, MediaSeason } from '@/features/files/electron/mediaTypes'
import UnifiedLibraryBrowser from '@/features/library/electron/UnifiedLibraryBrowser.vue'
import UnifiedMediaRow from '@/features/library/electron/UnifiedMediaRow.vue'
import { libraryPlaylistMembers } from '@/features/library/electron/unifiedLibraryCategories'

function media(id: string, type: MediaLibraryItem['type'] = 'movie'): MediaLibraryItem {
  return { id, type, parentId: '', name: id, driveFiles: [], genres: [], addedAt: new Date(0) }
}

function season(episodes: MediaEpisode[], name = 'Season'): MediaSeason {
  return { id: 1, seasonNumber: 1, name, episodeCount: episodes.length, episodes }
}

it('resolves legacy episode IDs with bounded lookups and keeps exact ID precedence and order', () => {
  let reads = 0
  const episodes = Array.from({ length: 120 }, (_, i): MediaEpisode => ({
    id: i + 1, seasonNumber: 1, get episodeNumber() { reads++; return i + 1 }, name: 'Episode ' + (i + 1), driveFiles: [],
  }))
  const show = { ...media('series_id', 'tv'), seasons: [season(episodes, 'First season'), season([{
    id: 999, name: 'Later duplicate', seasonNumber: 1, episodeNumber: 1, driveFiles: [],
  }])] }
  const exact = media('series_id_1_120')
  const duplicate = { ...media('series_id', 'tv'), seasons: [season([{
    id: 998, name: 'Duplicate show result', seasonNumber: 1, episodeNumber: 1, driveFiles: [],
  }])] }
  const members = libraryPlaylistMembers([show, exact, duplicate], [
    'series_id_1_120', 'series_id_1_1',
    ...Array.from({ length: 116 }, (_, i) => 'series_id_1_' + (i + 2)),
    'not present', 'series_id_1_1',
  ])
  expect(members[0]).toBe(exact)
  expect(members).toHaveLength(119)
  expect(members[1]).toMatchObject({ id: 'series_id_1_1', parentId: 'series_id', name: 'series_id · S1E1 Episode 1' })
  expect(members[1]?.seasons?.[0]?.name).toBe('First season')
  expect(members.at(-1)?.id).toBe('series_id_1_1')
  expect(reads).toBeLessThan(400)
})

it('applies the current source scope to resolved playlist episodes and playback', async () => {
  const pinia = createPinia()
  const catalog = useVideoCatalog(pinia)
  const video = (id: string, episodeNumber: number, local: boolean): VideoItem => ({
    id, sourceId: local ? 'disk' : 'cloud', fileId: id, fileName: id + '.mkv', name: 'Mixed series',
    type: 'tv', tmdbId: 7, seasonNumber: 1, episodeNumber, local, genres: [], size: 50, addedAt: '2026-01-01',
  })
  let otherReads = 0
  catalog.data = {
    ...catalog.data, items: [video('show_1', 1, false), video('show_2', 2, true)],
    playlists: {
      Mix: ['show_1_1_1', 'show_1_1_2'],
      get Other() { otherReads++; return ['show_1_1_1'] },
    },
  }
  const open = vi.fn()
  const wrapper = mount(UnifiedLibraryBrowser, {
    props: { route: 'playlist/Mix', mode: 'list', sort: 'addedAt', localOnly: false, dailyItems: [],
      card: item => ({
        key: item.id, title: item.name, action: () => open(item.id),
        posterMenu: { server: false, tv: false, watched: false, disabled: [], action: vi.fn() },
      }) },
    global: { plugins: [pinia], stubs: { Teleport: true } },
  })
  const row = () => wrapper.getComponent(UnifiedMediaRow).props('row')
  try {
    await flushPromises()
    expect(row().count).toBe(2)
    expect(row().cardAt?.(0).key).toBe('show_1_1_1')
    expect(otherReads).toBe(0)
    vi.useFakeTimers()
    await wrapper.get('.media-card').trigger('click', { detail: 1 })
    await wrapper.setProps({ localOnly: true })
    vi.advanceTimersByTime(300)
    expect(open).not.toHaveBeenCalled()
    vi.useRealTimers()
    expect(row().count).toBe(1)
    expect(row().cardAt?.(0).key).toBe('show_1_1_2')
    const browser = wrapper.vm as unknown as { play: (mode: 'play') => void }
    browser.play('play')
    expect(wrapper.emitted('play')?.at(-1)?.[0]).toEqual([expect.objectContaining({ id: 'show_1_1_2' })])
    await wrapper.setProps({ route: 'playlist/Other' })
    expect(wrapper.findComponent(UnifiedMediaRow).exists()).toBe(false)
    await wrapper.setProps({ localOnly: false })
    expect(row().cardAt?.(0).key).toBe('show_1_1_1')
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})
