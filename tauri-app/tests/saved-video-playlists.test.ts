import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import SavedVideoPlaylists from '@/features/files/SavedVideoPlaylists.vue'
import { nativeCall } from '@/platform/native'
import { removeVideoPlaylist, savedVideoPlaylists, saveVideoPlaylist } from '@/features/sources/savedVideoPlaylists'
import type { Account, SourceEntry } from '@/features/sources/contracts'

const fixture = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/features/sources/drivers', () => ({ driver: () => ({ list: fixture.list }) }))
vi.mock('@/platform/native', async importOriginal => ({
  ...await importOriginal<typeof import('@/platform/native')>(), nativeCall: vi.fn(),
}))

const account: Account = { id: 'nas', providerId: 'smb', baseUrl: 'smb://nas.invalid', name: 'NAS', authOrigins: [] }
const file = (name: string, id = `network:/Media/${name}`): SourceEntry => ({
  id, name, size: 16, isDirectory: false, playable: /\.mkv$/.test(name),
})

function render(rows: SourceEntry[]) {
  return mount(SavedVideoPlaylists, {
    props: { account, rows, folder: 'network:/Media' },
    global: {
      plugins: [createPinia()],
      stubs: {
        'a-modal': { props: ['visible'], template: '<div v-if="visible"><slot /></div>' },
        'a-button': { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
      },
    },
  })
}

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
  })
  vi.mocked(nativeCall).mockReset()
  fixture.list.mockReset()
})

afterEach(() => vi.unstubAllGlobals())

it('updates the same manifest and only removes the selected saved copy', () => {
  const first = { manifestId: 'first', name: 'Films.m3u', entries: [{ fileId: 'a', title: 'A', subtitles: [] }] }
  const second = { ...first, manifestId: 'second' }
  saveVideoPlaylist(account, first)
  saveVideoPlaylist(account, second)
  saveVideoPlaylist(account, { ...first, entries: [{ fileId: 'b', title: 'B', subtitles: [] }] })
  expect(savedVideoPlaylists(account).map(list => list.entries[0]?.fileId)).toEqual(['b', 'a'])
  removeVideoPlaylist(account, first.manifestId)
  expect(savedVideoPlaylists(account)).toEqual([second])
})

it('reopens an imported NAS list without its manifest and keeps titles, order and subtitles', async () => {
  const manifest = file('Films.m3u')
  const first = file('First.mkv')
  const second = file('Second.mkv')
  const subtitle = file('Second.zh.srt')
  fixture.list.mockResolvedValue({ entries: [first, second, subtitle] })
  vi.mocked(nativeCall).mockResolvedValueOnce([
    { parts: ['Second.mkv'], title: 'First in order' }, { parts: ['First.mkv'], title: null },
  ])
  const importing = render([manifest])
  await importing.get('button[aria-label="M3U 播放列表"]').trigger('click')
  await importing.findAll('button').find(button => button.text() === manifest.name)!.trigger('click')
  await flushPromises()
  importing.unmount()

  expect(savedVideoPlaylists({ ...account, baseUrl: 'smb://different.invalid' })).toEqual([])
  const reopening = render([])
  try {
    await reopening.get('button[aria-label="M3U 播放列表"]').trigger('click')
    await reopening.findAll('button').find(button => button.text() === 'Films.m3u · 2')!.trigger('click')
    await flushPromises()
    expect(nativeCall).toHaveBeenLastCalledWith('player_open_source_queue', {
      accountId: account.id, index: 0, entries: [
        { fileId: second.id, title: 'First in order', subtitles: [{ fileId: subtitle.id, title: subtitle.name }] },
        { fileId: first.id, title: first.name, subtitles: [] },
      ],
    })
    expect(vi.mocked(nativeCall).mock.calls.filter(([command]) => command === 'source_video_playlist_references')).toHaveLength(1)
  } finally { reopening.unmount() }
})
