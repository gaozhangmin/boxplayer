import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import SavedVideoPlaylists from '@/features/files/SavedVideoPlaylists.vue'
import { nativeCall } from '@/platform/native'
import { removeVideoPlaylist, savedVideoPlaylists, saveVideoPlaylist, type VideoPlaylistSource } from '@/features/sources/savedVideoPlaylists'
import type { LocalEntry } from '@/platform/contracts'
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

function render(rows: (SourceEntry | LocalEntry)[], source: VideoPlaylistSource = account, embedded = false) {
  return mount(SavedVideoPlaylists, {
    props: { source, rows, folder: 'network:/Media', embedded },
    global: {
      plugins: [createPinia()],
      stubs: {
        Modal: { props: ['visible'], template: '<div v-if="visible"><slot /></div>' },
        'a-button': { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
        'a-input': {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`,
        },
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

it('imports a local manifest under its source and reopens by relative file identity', async () => {
  const manifest = { ...file('Films.m3u', 'unrelated-ui-id'), relativePath: 'Film lists/Films.m3u' }
  const source = { localSourceId: 'library' }
  const entries = [{ fileId: 'Film lists/Second.mkv', title: 'Second film', subtitles: [] }]
  vi.mocked(nativeCall).mockResolvedValueOnce(entries)
  const importing = render([manifest], source)
  await importing.get('.playlist-trigger').trigger('click')
  await importing.findAll('button').find(button => button.text() === manifest.name)!.trigger('click')
  await flushPromises()
  importing.unmount()
  expect(nativeCall).toHaveBeenCalledWith('local_video_playlist_entries', {
    sourceId: source.localSourceId, relativePath: manifest.relativePath,
  })
  expect(savedVideoPlaylists({ localSourceId: 'another authorization' })).toEqual([])

  const reopening = render([], source)
  try {
    await reopening.get('.playlist-trigger').trigger('click')
    await reopening.findAll('button').find(button => button.text() === 'Films.m3u · 1')!.trigger('click')
    await flushPromises()
    expect(nativeCall).toHaveBeenLastCalledWith('player_open_catalog_queue', {
      entries: [{ ...entries[0], sourceId: source.localSourceId, local: true }],
      index: 0, loopPlayback: false,
    })
  } finally { reopening.unmount() }
})

it('saves an HTTP snapshot, reports an HLS import error and reopens without fetching the manifest', async () => {
  const list = { manifestId: 'hash', name: 'Films.m3u', entries: [
    { fileId: 'https://example.invalid/b.m3u8?token=1', title: 'B', subtitles: [] },
    { fileId: 'https://example.invalid/a.mp4', title: 'A', subtitles: [] },
  ] }
  vi.mocked(nativeCall).mockResolvedValueOnce(list).mockRejectedValueOnce({
    code: 'VIDEO_PLAYLIST_HLS', message: 'This is an HLS stream',
  })
  const source = { web: true } as const
  const importing = render([], source, true)
  await importing.get('.playlist-trigger').trigger('click')
  expect(importing.get('.playlist-trigger').attributes('aria-expanded')).toBe('true')
  expect(importing.find('section.playlist-embedded').exists()).toBe(true)
  await importing.get('input').setValue('https://example.invalid/Films.m3u')
  await importing.get('form').trigger('submit')
  await flushPromises()
  await importing.get('input').setValue('https://example.invalid/live.m3u8')
  await importing.get('form').trigger('submit')
  await flushPromises()
  expect(importing.get('[role=alert]').text()).toBe('This is an HLS stream')
  expect(savedVideoPlaylists(source)).toEqual([list])
  importing.unmount()

  const reopening = render([], source, true)
  try {
    await reopening.get('.playlist-trigger').trigger('click')
    await reopening.findAll('button').find(button => button.text() === 'Films.m3u · 2')!.trigger('click')
    await flushPromises()
    expect(nativeCall).toHaveBeenLastCalledWith('player_open_saved_web_playlist', { entries: list.entries })
    expect(nativeCall).toHaveBeenCalledTimes(3)
    expect(reopening.emitted('played')).toHaveLength(1)
  } finally { reopening.unmount() }
})
