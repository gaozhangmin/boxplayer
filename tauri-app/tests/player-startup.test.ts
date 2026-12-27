import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Player from '@/entries/player/App.vue'
import type { PlayerSnapshot } from '@/platform/contracts'
import * as native from '@/platform/native'

let publish: (event: { payload: PlayerSnapshot }) => void
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (name, callback) => {
  if (name === 'player:state') publish = callback
  return vi.fn()
}) }))
vi.mock('@/platform/native', async original => ({
  ...await original<typeof import('@/platform/native')>(), isNative: () => true,
  nativeCall: vi.fn(), playerState: vi.fn(), openFile: vi.fn(),
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({
  isFullscreen: async () => false, isMaximized: async () => false, onResized: async () => vi.fn(),
}) }))
vi.mock('vue-sonner', () => ({ Toaster: { template: '<div />' } }))

const idle: PlayerSnapshot = {
  schemaVersion: 1, sessionId: '', itemId: '', sourceId: '', title: '', state: 'idle',
  position: 0, duration: 0, volume: 70, speed: 1, tracks: [], videoWidth: 0, videoHeight: 0,
  queueIndex: 0, queueLength: 0, error: null, runtime: '', embedded: false, sequence: 0,
}
const loading: PlayerSnapshot = {
  ...idle, sessionId: 'video-session', itemId: 'video', sourceId: 'source', title: 'video.mp4',
  state: 'loading', queueLength: 1, embedded: true, sequence: 1,
}

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  vi.mocked(native.openFile).mockResolvedValue(null)
})
afterEach(() => vi.unstubAllGlobals())

it('keeps the startup canvas black through unknown, idle and loading states', async () => {
  let finishSnapshot!: (snapshot: PlayerSnapshot) => void
  vi.mocked(native.playerState).mockReturnValue(new Promise(resolve => { finishSnapshot = resolve }))
  const window = mount(Player, { global: { plugins: [createPinia()] } })
  const canvas = window.get('.soia-container')

  expect(canvas.classes()).toContain('video-background')
  expect(canvas.find('.soia-empty').exists()).toBe(false)
  expect(canvas.find('.soia-loading').exists()).toBe(false)
  await flushPromises()
  expect(native.playerState).toHaveBeenCalled()
  finishSnapshot(idle)
  await flushPromises()
  expect(canvas.classes()).toContain('video-background')
  expect(canvas.text()).not.toMatch(/选择视频|select a video/i)
  expect(canvas.find('.soia-loading').exists()).toBe(false)

  publish({ payload: loading })
  await flushPromises()
  expect(canvas.find('.soia-loading [role="status"]').exists()).toBe(true)
  expect(canvas.classes()).toContain('video-background')

  publish({ payload: { ...loading, state: 'playing', videoWidth: 1280, videoHeight: 720, sequence: 2 } })
  await flushPromises()
  expect(canvas.classes()).toContain('video-background')
  expect(canvas.find('.soia-loading').exists()).toBe(true)

  publish({ payload: { ...loading, state: 'playing', videoWidth: 1280, videoHeight: 720, videoReady: true, sequence: 3 } })
  await flushPromises()
  expect(canvas.classes()).toContain('video-mode')
  expect(canvas.classes()).not.toContain('video-background')
  expect(canvas.find('.soia-loading').exists()).toBe(false)
})

it('shows playback errors without a selection prompt and keeps the toolbar file picker', async () => {
  vi.mocked(native.playerState).mockResolvedValue({ ...loading, state: 'error', error: 'Video could not be opened' })
  const window = mount(Player, { global: { plugins: [createPinia()] } })
  await flushPromises()
  expect(window.get('.soia-playback-error[role="alert"]').text()).toBe('Video could not be opened')
  expect(window.find('.soia-empty').exists()).toBe(false)
  await window.get('button[aria-label="打开文件"]').trigger('click')
  expect(native.openFile).toHaveBeenCalledOnce()
})

it('uses late queue data without rolling back playback or borrowing another queue', async () => {
  const firstQueue = [{ itemId: 'video', title: 'First' }, { itemId: 'second', title: 'Second' }]
  const original: PlayerSnapshot = {
    ...loading, state: 'playing', duration: 100, queueLength: 2, queueRevision: 'one',
    videoReady: true, videoWidth: 1280, videoHeight: 720,
  }
  let finishSnapshot!: (snapshot: PlayerSnapshot) => void
  vi.mocked(native.playerState).mockReturnValue(new Promise(resolve => { finishSnapshot = resolve }))
  const window = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    publish({ payload: { ...original, position: 20, sequence: 20, queueIndex: 1 } })
    finishSnapshot({ ...original, queue: firstQueue })
    await flushPromises()

    await window.get('button[aria-label="播放列表"]').trigger('click')
    const queue = () => window.get('[aria-label="播放队列"]')
    expect(queue().get('[aria-current="true"]').text()).toBe('Second')
    const firstButton = queue().get('button').element

    publish({ payload: { ...original, position: 25, sequence: 21 } })
    await flushPromises()
    expect(queue().get('[aria-current="true"]').text()).toBe('First')
    expect(queue().get('button').element).toBe(firstButton)

    publish({ payload: { ...original, queueRevision: 'two', sequence: 23 } })
    publish({ payload: { ...original, queue: firstQueue, sequence: 22 } })
    await flushPromises()
    expect(queue().find('button').exists()).toBe(false)

    publish({ payload: { ...original, queueRevision: 'two', queue: [
      { itemId: 'replacement', title: 'Replacement' }, { itemId: 'last', title: 'Last' },
    ], sequence: 24 } })
    await flushPromises()
    expect(queue().get('[aria-current="true"]').text()).toBe('Replacement')
  } finally {
    window.unmount()
  }
})

it('copies only the failed playback session and rechecks consent on click', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const id = '96f76bf0-31c4-4842-92e6-ca87b59ba00e'
  let enabled = true
  vi.mocked(native.nativeCall).mockImplementation(async command => {
    if (command === 'playback_diagnostics_settings') return { enabled, lastId: 'unrelated', recentFailures: [
      { diagnosticId: 'unrelated', playbackSessionId: 'previous' },
      { diagnosticId: id, playbackSessionId: loading.sessionId },
    ] }
  })
  vi.mocked(native.playerState).mockResolvedValue({ ...loading, state: 'error', error: 'failure' })
  const player = mount(Player, { global: { plugins: [createPinia()] } })
  await flushPromises()
  const copy = '[data-testid="copy-playback-diagnostic"]'
  await player.get(copy).trigger('click')
  await flushPromises()
  expect(writeText).toHaveBeenCalledWith(id)
  enabled = false
  await player.get(copy).trigger('click')
  await flushPromises()
  expect(writeText).toHaveBeenCalledTimes(1)
  expect(player.find(copy).exists()).toBe(false)
  enabled = true
  publish({ payload: { ...loading, sessionId: 'another', state: 'error', sequence: 2, error: 'failure' } })
  await flushPromises()
  expect(player.find(copy).exists()).toBe(false)
  player.unmount()
  vi.mocked(native.nativeCall).mockReset()
})
