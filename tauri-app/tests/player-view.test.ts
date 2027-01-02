import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import Player from '@/entries/player/App.vue'
import type { PlayerSnapshot } from '@/platform/contracts'
import * as native from '@/platform/native'
let listener: (event: { payload: PlayerSnapshot }) => void
const { isFullscreen } = vi.hoisted(() => ({ isFullscreen: vi.fn(async () => false) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (_name, callback) => { if (_name === 'player:state') listener = callback; return vi.fn() }) }))
vi.mock('@/platform/native', async original => ({ ...await original<typeof import('@/platform/native')>(), isNative: () => true, playerState: vi.fn(), playerControl: vi.fn(), nativeCall: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ isFullscreen, isMaximized: async () => false, onResized: async () => vi.fn() }) }))
vi.mock('vue-sonner', () => ({ Toaster: { template: '<div />' } }))
const initial: PlayerSnapshot = { schemaVersion: 1, sessionId: 'session-a', itemId: 'video-a', sourceId: 'source-a', title: 'video.mp4', displayPath: '/Users/tester/Videos/video.mp4', state: 'paused', position: 2, duration: 10, volume: 70, speed: 1, tracks: [], videoWidth: 640, videoHeight: 360, queueIndex: 0, queueLength: 1, error: null, runtime: '/runtime', embedded: true, sequence: 1 }
afterEach(()=>vi.unstubAllGlobals())
beforeEach(() => { vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn()}); vi.clearAllMocks(); vi.mocked(native.playerState).mockResolvedValue(initial) })
it.each([
  { userAgent: 'Windows NT', platform: 'Win32' },
  { userAgent: 'Macintosh', platform: 'MacIntel' },
  { userAgent: 'Linux', platform: 'Linux x86_64' },
])('drags the $platform player header and readonly title while leaving controls interactive', async platform => {
  vi.stubGlobal('navigator', platform)
  const dragCalls = () => vi.mocked(native.nativeCall).mock.calls.filter(([cmd]) => cmd === 'player_start_window_drag')
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    const header = wrapper.get('.top-bar')
    const title = header.get('input')
    await header.get('button[aria-label="打开文件"]').trigger('mousedown', { button: 0 })
    await title.trigger('mousedown', { button: 2 })
    await title.trigger('mousedown', { button: 0, ctrlKey: true })
    expect(dragCalls()).toHaveLength(0)
    await header.trigger('mousedown', { button: 0 })
    await title.trigger('mousedown', { button: 0 })
    expect(dragCalls()).toHaveLength(2)
    listener({ payload: { ...initial, state: 'idle', sequence: 2 } })
    await flushPromises()
    expect((title.element as HTMLInputElement).readOnly).toBe(false)
    await title.trigger('mousedown', { button: 0 })
    expect(dragCalls()).toHaveLength(2)
  } finally {
    wrapper.unmount()
  }
})
it('does not drag the fullscreen player', async () => {
  isFullscreen.mockResolvedValueOnce(true)
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    await wrapper.get('.top-bar').trigger('mousedown', { button: 0 })
    expect(native.nativeCall).not.toHaveBeenCalledWith('player_start_window_drag')
  } finally {
    wrapper.unmount()
  }
})

it('shows a buffering overlay over the current frame and preserves the pause control', async () => {
  const ready = { ...initial, state: 'playing', videoReady: true } satisfies PlayerSnapshot
  vi.mocked(native.playerState).mockResolvedValue(ready)
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    expect(wrapper.find('.bp-video-loading').exists()).toBe(false)

    listener({ payload: { ...ready, buffering: true, sequence: 2 } })
    await flushPromises()
    expect(wrapper.find('.bp-video-loading').exists()).toBe(true)
    expect(wrapper.get('.bp-video-container').classes()).toContain('video-mode')
    expect(wrapper.get('.bp-video-container').classes()).not.toContain('video-background')
    await wrapper.get('button[aria-label="暂停"]').trigger('click')
    expect(native.playerControl).toHaveBeenCalledWith(ready.sessionId, 'pause', 1, undefined)

    listener({ payload: { ...ready, state: 'paused', buffering: true, sequence: 3 } })
    await flushPromises()
    expect(wrapper.find('.bp-video-loading').exists()).toBe(false)
    listener({ payload: { ...ready, buffering: false, sequence: 4 } })
    listener({ payload: { ...ready, buffering: true, sequence: 2 } })
    await flushPromises()
    expect(wrapper.find('.bp-video-loading').exists()).toBe(false)
    expect(wrapper.get('.bp-video-container').classes()).toContain('video-mode')
  } finally {
    wrapper.unmount()
  }
})

it('keeps episode selection available after a recoverable queue error', async () => {
  const queue = [{itemId: 'a', title: 'First'}, {itemId: 'b', title: 'Unavailable'}]
  vi.mocked(native.playerState).mockResolvedValue({ ...initial, queue, queueLength: queue.length })
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    const failure: PlayerSnapshot = { ...initial, queue, queueLength: queue.length, queueIndex: 1,
      error: 'The source is unavailable', state: 'error', sessionId: 'failed-item', sequence: 2 }
    listener({ payload: { ...failure, queueRecoverable: true } })
    await flushPromises()
    expect(wrapper.get('.bp-video-playback-error[role="alert"]').text()).toBe(failure.error)
    await wrapper.get('[role="option"][title="First"]').trigger('click')
    expect(native.playerControl).toHaveBeenCalledWith('failed-item', 'queue', 0, undefined)

    listener({ payload: { ...failure, sequence: 3 } })
    await flushPromises()
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('reports an early server error and next source only, never a stale local snapshot', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    const server: PlayerSnapshot = {
      ...initial, sessionId: 'server-generation', itemId: 'same-item', sourceId: 'synthetic-server',
      title: 'Synthetic private title', displayPath: 'Synthetic private title', playbackSource: 'media_server',
      serverPlayback: null, cloudQuality: null, state: 'loading', position: 0, sequence: 10,
    }
    listener({ payload: server }); await flushPromises()
    listener({ payload: { ...server, state: 'error', error: 'Synthetic error', sequence: 11 } }); await flushPromises()
    // A late local error from the old item must not become a fresh terminal outcome.
    listener({ payload: { ...initial, playbackSource: 'local', state: 'error', sequence: 9 } }); await flushPromises()
    const cloud: PlayerSnapshot = {
      ...server, sessionId: 'cloud-generation', sourceId: 'synthetic-cloud',
      playbackSource: 'cloud', state: 'loading', error: null, sequence: 12,
    }
    listener({ payload: cloud }); await flushPromises()
    listener({ payload: { ...cloud, state: 'playing', position: 1, sequence: 13 } }); await flushPromises()
    listener({ payload: { ...cloud, state: 'playing', position: 2, sequence: 14 } }); await flushPromises()
    const outcomes = vi.mocked(native.nativeCall).mock.calls.filter(([command, args]) =>
      command === 'usage_event' && (args?.action === 'success' || args?.action === 'player_failed'))
    expect(outcomes).toEqual([
      ['usage_event', { action: 'player_failed', source: 'media_server', ms: undefined }],
      ['usage_event', { action: 'success', source: 'cloud', ms: expect.any(Number) }],
    ])
  } finally { wrapper.unmount() }
})

it('sends play controls with the current session and rejects an older event', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } }); await flushPromises()
  listener({ payload: { ...initial, sequence: 3, sessionId: 'session-b' } }); await flushPromises()
  listener({ payload: { ...initial, sequence: 2, sessionId: 'stale' } }); await flushPromises()
  await wrapper.get('button[aria-label="播放"]').trigger('click'); await flushPromises()
  expect(native.playerControl).toHaveBeenCalledWith('session-b', 'pause', 0, undefined)
  expect((wrapper.get('input.top-bar__input').element as HTMLInputElement).value).toBe('~/Videos/video.mp4')
  expect(wrapper.find('.electron-playing').exists()).toBe(true)
  expect(wrapper.get('.electron-playback-progress').text()).toContain('−00:08')
  expect(wrapper.findAll('button[aria-label="投屏"]')).toHaveLength(1)

  const option = (name: string) => wrapper.findAll('.electron-options-menu button').find(button => button.text() === name)!
  const gear = () => wrapper.get('button[aria-label="播放选项"]')
  await gear().trigger('click')
  await option('播放设置').trigger('click')
  const panel = wrapper.get('[aria-label="播放设置"]')
  for (const name of ['宽高比', '裁剪', '旋转', '画面缩放', '单片循环', '硬件解码', '反交错', 'HDR 色调映射', '亮度']) {
    expect(panel.text()).toContain(name)
  }
  await panel.findAll('label').find(row => row.text() === '单片循环')!.get('[role="switch"]').trigger('click')
  expect(native.playerControl).toHaveBeenCalledWith('session-b', 'loop', 1, undefined)
  const tab = (name: string) => panel.findAll('nav button').find(button => button.text() === name)!
  await tab('音频').trigger('click')
  const equalizer = panel.get('input[aria-label="32 Hz 增益"]')
  await equalizer.setValue('6'); await flushPromises()
  expect(native.nativeCall).toHaveBeenCalledWith('player_panel_set', {
    sessionId: 'session-b', setting: { kind: 'equalizer', value: [6, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  })
  await tab('字幕').trigger('click')
  expect(panel.findAll('.electron-playback-sections > section > h3').map(heading => heading.text())).toEqual([
    '字幕轨道', '播放调整', '自定义样式',
  ])
  expect(panel.text()).toContain('简繁中文转换')
  expect(panel.text()).toContain('副字幕')
  expect(panel.text()).toContain('延迟显示[副]')
  expect(panel.text()).toContain('垂直偏移[副]')
  await tab('弹幕').trigger('click')
  expect(panel.text()).toContain('显示区域')
  await gear().trigger('click')
  await option('章节').trigger('click')
  expect(wrapper.find('[aria-label="章节"]').exists()).toBe(true)
  expect(wrapper.find('.electron-queue-toggle').exists()).toBe(false)
  listener({ payload: { ...initial, sequence: 4, sessionId: 'session-b', queueIndex: 1, queueLength: 2,
    queue: [{ itemId: 'first', title: '第一集' }, { itemId: 'second', title: '第二集' }] } })
  await flushPromises()
  await wrapper.get('.electron-window-actions [aria-label="播放列表"]').trigger('click')
  const queue = wrapper.get('.electron-queue-popover')
  expect(queue.get('[aria-current=true]').text()).toBe('第二集')
  expect(wrapper.find('.electron-playback-panel').exists()).toBe(false)
  await queue.get('button[title="第一集"]').trigger('click')
  expect(native.playerControl).toHaveBeenCalledWith('session-b', 'queue', 0, undefined)
  listener({ payload: { ...initial, sequence: 5, sessionId: 'session-b' } })
  await flushPromises()
  expect(wrapper.find('.electron-queue-toggle').exists()).toBe(false)
  expect(wrapper.find('.electron-queue-popover').exists()).toBe(false)
  await gear().trigger('click')
  expect(option('更多 BoxPlayer 控制')).toBeUndefined()
  wrapper.unmount()
})

it.each([true, false])('keeps mixed episode inputs in order across session changes (state event: %s)', async sendFirstEvent => {
  const queue = Array.from({ length: 5 }, (_, index) => ({ itemId: `episode-${index}`, title: `Episode ${index}` }))
  let host = { ...initial, queue, queueRevision: 'season', queueLength: queue.length, itemId: queue[0].itemId }
  const accepted: [string, number][] = []
  let releaseFirst!: () => void
  const firstReceipt = new Promise<void>(resolve => { releaseFirst = resolve })
  vi.mocked(native.playerState).mockImplementation(async () => host)
  vi.mocked(native.playerControl).mockImplementation(async (session, action, value) => {
    await firstReceipt
    if (session !== host.sessionId) throw { code: 'SESSION_STALE', message: 'Player session changed', retryable: true }
    const queueIndex = action === 'queue' ? value! : host.queueIndex + (action === 'next' ? 1 : -1)
    accepted.push([action, queueIndex])
    host = { ...host, queueIndex, itemId: queue[queueIndex].itemId, title: queue[queueIndex].title,
      sessionId: `episode-session-${host.sequence + 1}`, sequence: host.sequence + 1 }
    if (accepted.length > 1 || sendFirstEvent) listener({ payload: host })
  })
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    await wrapper.get('button[aria-label="播放列表"]').trigger('click')
    await wrapper.get('[role="option"][title="Episode 1"]').trigger('click')
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', shiftKey: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', shiftKey: true, repeat: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', shiftKey: true }))
    releaseFirst()
    await flushPromises()
    expect(accepted).toEqual([['queue', 1], ['next', 2], ['next', 3], ['previous', 2]])
    expect(wrapper.get('[role="option"][aria-current="true"]').text()).toBe('Episode 2')
    expect(wrapper.find('.bp-video-notice').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it.each([false, true])('discards pending episode inputs when replacing the queue (reopen: %s)', async reopen => {
  const queue = [{ itemId: 'video-a', title: 'Episode 0' }, { itemId: 'video-b', title: 'Episode 1' }]
  const old = { ...initial, queue, queueRevision: 'old-queue', queueLength: queue.length }
  const replacement = { ...old, sessionId: 'new-session', queueRevision: 'new-queue', sequence: 3 }
  let rejectOld!: (reason: unknown) => void
  vi.mocked(native.playerState).mockResolvedValue(old)
  vi.mocked(native.playerControl).mockResolvedValue(undefined)
  vi.mocked(native.playerControl).mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectOld = reject }))
  const mountPlayer = () => mount(Player, { global: { plugins: [createPinia()] } })
  const next = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', shiftKey: true }))
  let wrapper = mountPlayer()
  try {
    await flushPromises()
    next()
    next()
    await flushPromises()
    if (reopen) {
      wrapper.unmount()
      vi.mocked(native.playerState).mockResolvedValue({ ...old, state: 'idle', sequence: 2 })
      wrapper = mountPlayer()
      await flushPromises()
    } else {
      listener({ payload: { ...old, state: 'idle', sequence: 2 } })
    }
    next() // The native idle snapshot still carries the old queue and episode IDs.
    vi.mocked(native.playerState).mockResolvedValue(replacement)
    listener({ payload: replacement })
    await flushPromises()
    await wrapper.get('button[aria-label="下一个"]').trigger('click')
    await flushPromises()
    expect(native.playerControl).toHaveBeenCalledWith(replacement.sessionId, 'next', undefined, undefined)

    rejectOld({ code: 'SESSION_STALE', message: 'old queue rejected', retryable: true })
    await flushPromises()
    expect(vi.mocked(native.playerControl).mock.calls.map(([session, action]) => [session, action]))
      .toEqual([[old.sessionId, 'next'], [replacement.sessionId, 'next']])
    expect(wrapper.find('.bp-video-notice').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it.each([500, 5000])('keeps navigation stable in a %i-item playback queue', async count => {
  const items = Array.from({ length: count }, (_, index) => ({ itemId: String(index), title: `Episode ${index}` }))
  const middle = count / 2
  const playing = { ...initial, itemId: items[middle].itemId, queue: items, queueIndex: middle, queueLength: count, queueRevision: 'big', sequence: 2 }
  let finishRead!: (value: PlayerSnapshot) => void
  vi.mocked(native.playerState).mockReturnValueOnce(new Promise(resolve => { finishRead = resolve }))
  const wrapper = mount(Player, { attachTo: document.body, global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    listener({ payload: playing })
    await flushPromises()
    const toggle = wrapper.get('.electron-queue-toggle')
    await toggle.trigger('click')
    const list = wrapper.get<HTMLElement>('[role="listbox"]')
    const active = () => list.get(`[id="${list.attributes('aria-activedescendant')}"]`)
    expect(list.findAll('[role="option"]').length).toBeLessThan(20)
    expect(active().text()).toBe(`Episode ${middle}`)
    expect(active().attributes('aria-selected')).toBe('true')

    list.element.focus()
    await list.trigger('keydown', { key: 'End', code: 'End' })
    expect(active().text()).toBe(`Episode ${count - 1}`)
    expect(active().attributes('aria-posinset')).toBe(String(count))
    expect(active().attributes('aria-setsize')).toBe(String(count))
    expect(active().attributes('aria-selected')).toBe('false')
    const lastRow = active().element
    const lastScrollTop = list.element.scrollTop

    // The first read started before the event supplied the queue and includes it again.
    finishRead({ ...playing, queue: items.map(item => ({ ...item })), sequence: 3, position: 4 })
    await flushPromises()
    expect(wrapper.get('.electron-playback-progress').text()).toContain('−00:06')
    expect(list.element.scrollTop).toBe(lastScrollTop)
    expect(active().element).toBe(lastRow)

    await list.trigger('keydown', { key: 'ArrowUp', code: 'ArrowUp' })
    expect(active().text()).toBe(`Episode ${count - 2}`)
    expect(native.playerControl).not.toHaveBeenCalled()
    await list.trigger('keydown', { key: ' ', code: 'Space' })
    expect(native.playerControl).toHaveBeenCalledExactlyOnceWith(playing.sessionId, 'queue', count - 2, undefined)

    const selected = { ...playing, sessionId: 'selected-episode', itemId: items[count - 2].itemId, queue: undefined, queueIndex: count - 2, sequence: 4 }
    listener({ payload: selected })
    listener({ payload: { ...playing, state: 'error', error: 'Late error from the previous episode' } })
    await flushPromises()
    expect(active().attributes('aria-selected')).toBe('true')
    expect(wrapper.find('.bp-video-playback-error').exists()).toBe(false)
    await list.trigger('keydown', { key: 'Escape', code: 'Escape' })
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
    await toggle.trigger('click')
    expect(wrapper.get('.electron-queue-option[aria-current="true"]').text()).toBe(`Episode ${count - 2}`)

    const reopened = wrapper.get<HTMLElement>('[role="listbox"]')
    reopened.element.scrollTop = 0
    await reopened.trigger('scroll')
    await reopened.get('[aria-posinset="1"]').trigger('click')
    expect(native.playerControl).toHaveBeenLastCalledWith(selected.sessionId, 'queue', 0, undefined)
  } finally {
    wrapper.unmount()
  }
})

it('keeps the same playback controls when opening a catalog item after a direct file', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  await flushPromises()

  const controls = wrapper.get('.electron-playback')
  const catalogItem: PlayerSnapshot = {
    ...initial,
    sessionId: 'catalog-session',
    itemId: 'catalog-video',
    sourceId: 'cloud-source',
    title: 'Catalog movie',
    displayPath: '',
    queue: [{ itemId: 'catalog-video', title: 'Catalog movie' }],
    sequence: 2,
    state: 'loading',
  }
  listener({ payload: catalogItem })
  await flushPromises()
  expect(wrapper.get('.electron-playback').element).toBe(controls.element)
  expect(wrapper.get('.bp-video-container').classes()).toContain('video-background')
  expect(wrapper.get('.bp-video-container').classes()).not.toContain('video-mode')
  listener({ payload: { ...catalogItem, state: 'paused', videoWidth: 0, videoHeight: 0, sequence: 3 } })
  await flushPromises()
  expect(wrapper.get('.bp-video-container').classes()).toContain('video-background')
  listener({ payload: { ...catalogItem, state: 'playing', sequence: 4 } })
  await flushPromises()
  expect(wrapper.get('.bp-video-container').classes()).toContain('video-background')
  expect(wrapper.find('.bp-video-loading').exists()).toBe(true)
  listener({ payload: { ...catalogItem, state: 'paused', videoReady: true, sequence: 5 } })
  await flushPromises()
  expect(wrapper.find('.bp-video-loading').exists()).toBe(false)
  expect(wrapper.get('.bp-video-container').classes()).toContain('video-mode')
  expect(wrapper.get('.bp-video-container').classes()).not.toContain('video-background')
  await wrapper.get('button[aria-label="播放选项"]').trigger('click')
  expect(wrapper.get('.electron-options-menu').text()).toContain('播放设置')
  expect(wrapper.get('.electron-options-menu').text()).not.toContain('更多 BoxPlayer 控制')
  await wrapper.get('button[aria-label="播放"]').trigger('click')
  expect(native.playerControl).toHaveBeenCalledWith('catalog-session', 'pause', 0, undefined)
  wrapper.unmount()
})

it('shows actual video quality options without treating cover art as a track', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  await flushPromises()
  const qualityButton = wrapper.get('button[aria-label="画质"]')
  await qualityButton.trigger('click')
  const quality = wrapper.get('[aria-label="画质选项"]')
  expect(quality.text()).toContain('640 × 360')
  expect(quality.findAll('button')).toHaveLength(0)

  listener({ payload: { ...initial, sequence: 2, tracks: [
    { id: 1, kind: 'video', title: 'Stream A', language: '', selected: true, width: 640, height: 360 },
    { id: 2, kind: 'video', title: 'Stream B', language: '', selected: false, width: 1920, height: 1080 },
    { id: 3, kind: 'video', title: 'Cover', language: '', selected: false, albumart: true },
  ] } })
  await flushPromises()
  const choices = quality.findAll('button')
  expect(choices.map(button => button.text())).toEqual(['Stream A · 640 × 360', 'Stream B · 1920 × 1080'])
  expect(choices[0]?.attributes('aria-pressed')).toBe('true')
  await choices[1]?.trigger('click')
  expect(native.nativeCall).toHaveBeenCalledWith('player_panel_set', { sessionId: 'session-a', setting: { kind: 'videoTrack', value: 2 } })
  wrapper.unmount()
})

it('opens the redesigned skip dialog with its existing time adjustment', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] }, attachTo: document.body })
  await flushPromises()
  await wrapper.get('button[aria-label="播放选项"]').trigger('click')
  await wrapper.findAll('.electron-options-menu button').find(button => button.text() === '跳过片头片尾')!.trigger('click')
  const dialog = wrapper.get('dialog[open]')
  expect(dialog.get('h2').text()).toBe('跳过片头片尾')
  await dialog.get('button[aria-label="自定义跳过片头增加一秒"]').trigger('click')
  expect(dialog.get('output[aria-label="自定义跳过片头时长"]').text()).toBe('00:01')
  await dialog.get('button[aria-label="关闭"]').trigger('click')
  expect(wrapper.find('dialog').exists()).toBe(false)
  wrapper.unmount()
})

it('shows Aliyun provider variants and tracks the engine selection', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  await flushPromises()
  vi.mocked(native.nativeCall).mockResolvedValueOnce([{ id: 'original', label: '原画' }, { id: 'LD', label: '360p' }])
  await wrapper.get('button[aria-label="画质"]').trigger('click')
  await flushPromises()
  const menu = wrapper.get('[aria-label="画质选项"]')
  const [original, low] = menu.findAll('button')
  expect(original?.attributes('aria-pressed')).toBe('true')
  await low?.trigger('click')
  expect(native.nativeCall).toHaveBeenCalledWith('player_set_cloud_quality', { sessionId: 'session-a', itemId: 'video-a', qualityId: 'LD' })
  listener({ payload: { ...initial, sequence: 2, cloudQuality: 'LD', videoWidth: 640, videoHeight: 360 } })
  await flushPromises()
  expect(low?.attributes('aria-pressed')).toBe('true')
  await original?.trigger('click')
  expect(native.nativeCall).toHaveBeenCalledWith('player_set_cloud_quality', { sessionId: 'session-a', itemId: 'video-a', qualityId: 'original' })
  wrapper.unmount()
})


it('switches primary and secondary subtitles directly from the playback controls', async () => {
  const tracks: PlayerSnapshot['tracks'] = [
    { id: 10, kind: 'sub', title: '中文', language: 'zh', selected: true },
    { id: 11, kind: 'sub', title: 'English', language: 'en', selected: false },
    { id: 12, kind: 'sub', title: 'Español', language: 'es', selected: false },
  ]
  vi.mocked(native.playerState).mockResolvedValue({ ...initial, tracks })
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    const button = wrapper.get('.electron-window-actions button[aria-label="字幕轨道"]')
    await button.trigger('click')
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('.electron-playback-panel').exists()).toBe(false)
    const popup = wrapper.get('.electron-subtitle-popover')
    const [primary, secondary] = popup.findAll<HTMLSelectElement>('select')
    expect(primary.element.value).toBe('10')
    expect(secondary.element.value).toBe('-1')
    await primary.setValue('11')
    await secondary.setValue('12')
    expect(native.playerControl).toHaveBeenCalledWith('session-a', 'subtitle', undefined, 11, expect.objectContaining({ itemId: 'video-a' }))
    expect(native.playerControl).toHaveBeenCalledWith('session-a', 'subtitleSecondary', undefined, 12, expect.objectContaining({ itemId: 'video-a' }))
    listener({ payload: {
      ...initial, sequence: 2,
      tracks: tracks.map(track => ({ ...track, selected: track.id !== 10 })),
      captions: { primary: '', secondary: '', secondaryId: 12 },
    } })
    await flushPromises()
    expect(primary.element.value).toBe('11')
    expect(secondary.element.value).toBe('12')
    await button.trigger('click')
    expect(wrapper.find('.electron-subtitle-popover').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it.each([
  { name: 'changes the visible quality', next: { cloudQuality: 'LD', timelineRevision: 2 } },
  { name: 'keeps the same visible quality', next: { timelineRevision: 2 } },
  { name: 'updates progress on the original stream', next: { position: 4 } },
])('keeps the two subtitle commands on the original stream when playback $name', async ({ next }) => {
  const playing: PlayerSnapshot = {
    ...initial, cloudQuality: 'original', timelineRevision: 1,
    tracks: [{ id: 10, kind: 'sub', title: '中文', language: 'zh', selected: true }],
  }
  vi.mocked(native.playerState).mockResolvedValue(playing)
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    let finishDisable!: () => void
    vi.mocked(native.playerControl).mockImplementationOnce(() => new Promise<void>(resolve => { finishDisable = resolve }))
    await wrapper.get('.electron-window-actions button[aria-label="字幕轨道"]').trigger('click')
    const [, secondary] = wrapper.get('.electron-subtitle-popover').findAll('select')
    await secondary.setValue('10')
    expect(native.playerControl).toHaveBeenCalledTimes(1)
    listener({ payload: { ...playing, ...next, sequence: 2 } })
    await flushPromises()
    finishDisable()
    await flushPromises()
    expect(native.playerControl).toHaveBeenCalledTimes(next.timelineRevision === undefined ? 2 : 1)
    if (next.timelineRevision === undefined) {
      expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'subtitleSecondary', undefined, 10, playing)
    }
  } finally {
    wrapper.unmount()
  }
})

it('keeps one snapshot read in flight and ignores duplicate and out-of-order snapshots', async () => {
  vi.useFakeTimers()
  let finishRead!: (value: PlayerSnapshot) => void
  vi.mocked(native.playerState).mockReturnValue(new Promise(resolve => { finishRead = resolve }))
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(native.playerState).toHaveBeenCalledTimes(1)
    listener({ payload: { ...initial, displayPath: undefined, title: 'Current', sequence: 3 } })
    finishRead({ ...initial, displayPath: undefined, title: 'Old', sequence: 2 })
    listener({ payload: { ...initial, displayPath: undefined, title: 'Duplicate', sequence: 3 } })
    await flushPromises()
    expect((wrapper.get('input.top-bar__input').element as HTMLInputElement).value).toBe('Current')
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

it('sends a separate ten-second step for each click before native progress changes', async () => {
  const playing = { ...initial, position: 12, duration: 60, timelineRevision: 3 }
  vi.mocked(native.playerState).mockResolvedValue(playing)
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    const forward = wrapper.get('button[aria-label="快进 10 秒"]')
    await forward.trigger('click')
    await forward.trigger('click')
    await wrapper.get('button[aria-label="后退 10 秒"]').trigger('click')

    expect(vi.mocked(native.playerControl).mock.calls).toEqual(
      [10, 10, -10].map(step => [playing.sessionId, 'seekRelative', step, undefined, playing]),
    )
  } finally {
    wrapper.unmount()
  }
})

it('submits the edited player address rather than opening a file picker and keeps failures editable',async()=>{
 const view=mount(Player,{global:{plugins:[createPinia()]}})
 try{
  await flushPromises()
  listener({payload:{...initial,sequence:9,state:'idle'}});await flushPromises()
  const input=view.get<HTMLInputElement>('.top-bar__input')
  await input.setValue('https://fixture.invalid/demo.mkv')
  vi.mocked(native.nativeCall).mockRejectedValueOnce({code:'OFFLINE',message:'离线测试',retryable:true})
  await view.get('.top-bar__row').trigger('submit');await flushPromises()
  expect(native.nativeCall).toHaveBeenCalledWith('player_open_video_url',{address:'https://fixture.invalid/demo.mkv'})
  expect(input.element.value).toBe('https://fixture.invalid/demo.mkv')
  expect(view.get('.bp-video-notice').text()).toContain('离线测试')
  await view.get('.top-bar__row').trigger('submit');await flushPromises()
  expect(view.find('.bp-video-notice').exists()).toBe(false)
 }finally{view.unmount()}
})
it('does not let a focused modal transmit seek commands to the video beneath it',async()=>{
 const view=mount(Player,{attachTo:document.body,global:{plugins:[createPinia()]}})
 try{
  await flushPromises();await view.get('button[aria-label="播放选项"]').trigger('click')
  await view.findAll('.electron-options-menu button').find(b=>b.text().includes('跳过片头片尾'))!.trigger('click')
  await view.get('dialog button').trigger('keydown',{key:'ArrowRight',code:'ArrowRight'});await flushPromises()
  expect(vi.mocked(native.playerControl).mock.calls.some(c=>c[1]==='seekForward')).toBe(false)
 }finally{view.unmount()}
})

it('keeps the previous mini state on native failure and retries the same action', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    const controls = wrapper.getComponent({ name: 'ElectronPlayback' })
    vi.mocked(native.nativeCall).mockRejectedValueOnce(new Error('window unavailable'))
    controls.vm.$emit('mini')
    await flushPromises()
    expect(controls.props('mini')).toBe(false)
    controls.vm.$emit('mini')
    await flushPromises()
    expect(controls.props('mini')).toBe(true)
    expect(vi.mocked(native.nativeCall).mock.calls.filter(([name]) => name === 'player_mini'))
      .toEqual([['player_mini', {enabled: true}], ['player_mini', {enabled: true}]])
  } finally { wrapper.unmount() }
})

it('closes the cast panel on escape without connecting to a device', async () => {
  const wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    await wrapper.get('.cast-popover__trigger').trigger('click')
    expect(wrapper.get('.cast-popover__panel').text()).toContain('不会搜索或连接设备')
    window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
    await flushPromises()
    expect(wrapper.find('.cast-popover__panel').exists()).toBe(false)
  } finally { wrapper.unmount() }
})

it('copies the whole locked title without exposing editing commands', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { userAgent: 'Windows NT', platform: 'Win32', clipboard: { writeText } })
  vi.mocked(native.playerState).mockResolvedValue({ ...initial, displayPath: 'C:\\Users\\demo\\Test.mp4' })
  const view = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    const input = view.get<HTMLInputElement>('.top-bar__input')
    expect(input.element.value).toBe('C:\\Users\\demo\\Test.mp4')
    input.element.setSelectionRange(0, 0)
    await input.trigger('contextmenu', { clientX: 10, clientY: 20 })
    const actions = view.findAll('.address-actions button')
    expect(actions).toHaveLength(2)
    await actions[0].trigger('click')
    expect(writeText).toHaveBeenCalledWith(input.element.value)
    expect(view.find('.address-actions').exists()).toBe(false)
  } finally { view.unmount() }
})

it('keeps an address selection on empty paste and replaces only that selection on paste', async () => {
  const readText = vi.fn().mockResolvedValueOnce('').mockResolvedValueOnce('two')
  vi.stubGlobal('navigator', { userAgent: 'Windows NT', platform: 'Win32', clipboard: { readText } })
  const view = mount(Player, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    listener({ payload: { ...initial, sequence: 9, state: 'idle' } })
    await flushPromises()
    const input = view.get<HTMLInputElement>('.top-bar__input')
    await input.setValue('https://one.invalid/file.mkv')
    input.element.setSelectionRange(8, 11)
    for (const host of ['one', 'two']) {
      await input.trigger('contextmenu', { clientX: 10, clientY: 20 })
      await view.findAll('.address-actions button')[2].trigger('click')
      await flushPromises()
      expect(input.element.value).toBe(`https://${host}.invalid/file.mkv`)
    }
  } finally { view.unmount() }
})
