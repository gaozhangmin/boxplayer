import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defaultPlaybackPreferences, defaultSettings, type PlayerSnapshot, type Settings } from '@/platform/contracts'
import { useSettingsStore } from '@/stores/settings'
import { defaultPlayerShortcuts, playerShortcuts } from '@/features/player/shortcutPreferences'
import Player from '@/entries/player/App.vue'
import * as native from '@/platform/native'

const host = vi.hoisted(() => ({ listeners: new Map<string, (event: { payload: any }) => void>(), fullscreen: vi.fn(), toggleMaximize: vi.fn(), isMaximized: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (name, callback) => { host.listeners.set(name, callback); return () => host.listeners.delete(name) }) }))
vi.mock('@/platform/native', async original => ({ ...await original<typeof import('@/platform/native')>(), isNative: () => true, getSettings: vi.fn(), onSettingsChanged: async (callback: (value: Settings) => void) => { host.listeners.set('settings:changed', event => callback(event.payload)); return () => host.listeners.delete('settings:changed') }, nativeCall: vi.fn(), playerState: vi.fn(), playerControl: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ isFullscreen: async () => false, setFullscreen: host.fullscreen, isMaximized: host.isMaximized, toggleMaximize: host.toggleMaximize, onResized: async () => vi.fn() }) }))
vi.mock('vue-sonner', () => ({ Toaster: { template: '<div />' } }))
const initial: PlayerSnapshot = { schemaVersion: 1, sessionId: 'session-a', itemId: 'video-a', sourceId: 'source-a', title: 'video.mp4', state: 'playing', position: 20, duration: 100, volume: 70, speed: 1, tracks: [], videoWidth: 640, videoHeight: 360, queueIndex: 0, queueLength: 1, error: null, runtime: '/fixture', embedded: true, sequence: 1 }
let settings: ReturnType<typeof useSettingsStore>
let pinia: ReturnType<typeof createPinia>
let wrapper: ReturnType<typeof mount> | undefined
let storage: Map<string, string>
beforeEach(() => {
  vi.clearAllMocks()
  host.listeners.clear()
  host.isMaximized.mockReset().mockResolvedValue(false)
  host.toggleMaximize.mockReset().mockResolvedValue(undefined)
  storage = new Map()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
  window.dispatchEvent(new StorageEvent('storage', { key: null }))
  Object.assign(playerShortcuts, defaultPlayerShortcuts)
  pinia = createPinia()
  setActivePinia(pinia)
  settings = useSettingsStore()
  vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(native.playerState).mockResolvedValue(initial)
  vi.mocked(native.playerControl).mockReset().mockResolvedValue(undefined)
  vi.mocked(native.nativeCall).mockReset().mockResolvedValue(undefined)
})
afterEach(() => { wrapper?.unmount(); wrapper = undefined; settings.dispose(); vi.useRealTimers(); vi.unstubAllGlobals() })
async function render(initialize = true, retainBaselineCalls = false) {
  if (initialize) await settings.initialize()
  wrapper = mount(Player, { global: { plugins: [pinia] }, attachTo: document.body })
  await flushPromises()
  // Most cases inspect subsequent changes; the baseline handshake is tested separately.
  if (!retainBaselineCalls) { vi.mocked(native.nativeCall).mockClear(); vi.mocked(native.playerControl).mockClear() }
  return wrapper
}
function publish(patch: Partial<NonNullable<Settings['playbackPreferences']>>, revision = settings.value.revision + 1) {
  host.listeners.get('settings:changed')!({ payload: { ...settings.value, revision, playbackPreferences: { ...defaultPlaybackPreferences(), ...settings.value.playbackPreferences, ...patch } } })
}
function subtitleAppearanceCalls() {
  return vi.mocked(native.nativeCall).mock.calls.filter(([command]) => command === 'player_subtitle_appearance')
}
function nonUsageNativeCalls() {
  return vi.mocked(native.nativeCall).mock.calls.filter(([command]) => command !== 'usage_event')
}
function subtitleVisibilityCalls() {
  return vi.mocked(native.nativeCall).mock.calls.filter(([command, args]) =>
    command === 'player_panel_set' && (args?.setting as { kind?: string })?.kind === 'subtitleVisibility')
}
async function editAudioDelay(view: NonNullable<typeof wrapper>, delay: number) {
  keyboard('KeyS', { metaKey: true })
  await flushPromises()
  const panel = view.getComponent({ name: 'ElectronPlaybackSettings' })
  await panel.get('nav').findAll('button').find(button => button.text() === '音频')!.trigger('click')
  const slider = panel.get('input[aria-label="音频延迟"]')
  await slider.setValue(delay)
}
function keyboard(code: string, extras: KeyboardEventInit = {}) { window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...extras })) }
it('toggles the Windows player window and reads the native restore state', async () => {
  const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0)')
  try {
    const view = await render()
    host.isMaximized.mockResolvedValue(true)
    await view.get('[aria-label="最大化窗口"]').trigger('click')
    await flushPromises()
    expect(host.toggleMaximize).toHaveBeenCalledTimes(1)
    host.isMaximized.mockResolvedValue(false)
    await view.get('[aria-label="还原窗口"]').trigger('click')
    await flushPromises()
    expect(host.toggleMaximize).toHaveBeenCalledTimes(2)
    expect(view.find('[aria-label="最大化窗口"]').exists()).toBe(true)
    expect(host.fullscreen).not.toHaveBeenCalled()
  } finally {
    agent.mockRestore()
  }
})

it('keeps original defaults, then reacts to settings:changed props without remounting', async () => {
  const view = await render()
  const header = view.findComponent({ name: 'PlayerHeader' })
  expect(header.props()).toMatchObject({ playbackTitleMode: 'Show', compactModeEnabled: true })
  expect(native.nativeCall).not.toHaveBeenCalledWith('player_subtitle_appearance', expect.anything())
  publish({ playbackTitleMode: 'Hidden', compactModeEnabled: false })
  await flushPromises()
  expect(header.props()).toMatchObject({ playbackTitleMode: 'Hidden', compactModeEnabled: false })
  publish({ playbackTitleMode: 'Editable' })
  await flushPromises()
  expect(header.props('playbackTitleMode')).toBe('Editable')
  publish({ playbackTitleMode: 'Show' }, 0)
  await flushPromises()
  expect(header.props('playbackTitleMode')).toBe('Editable')
})
it('replaces the active hide timer and supports zero as always visible', async () => {
  vi.useFakeTimers()
  const view = await render()
  const controls = view.findComponent({ name: 'ElectronPlayback' })
  await vi.advanceTimersByTimeAsync(2499)
  expect(controls.props('visible')).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(controls.props('visible')).toBe(false)
  publish({ autoHideSeconds: 4 })
  await flushPromises()
  expect(controls.props('visible')).toBe(true)
  await vi.advanceTimersByTimeAsync(3999)
  expect(controls.props('visible')).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(controls.props('visible')).toBe(false)
  publish({ autoHideSeconds: 0 })
  await flushPromises()
  await vi.advanceTimersByTimeAsync(10000)
  expect(controls.props('visible')).toBe(true)
})
it('applies only changed global style/delay fields and preserves session edits across polling/unrelated revisions', async () => {
  const view = await render()
  publish({ subtitleSize: 72, audioDelay: 0.75 })
  await flushPromises()
  expect(native.nativeCall).toHaveBeenCalledExactlyOnceWith('player_subtitle_appearance', { sessionId: 'session-a', key: 'sub-font-size', value: '72' })
  expect(native.playerControl).toHaveBeenCalledWith('session-a', 'audioDelay', 0.75)
  const controls = view.findComponent({ name: 'ElectronPlayback' })
  expect(controls.props('defaultSubtitleSize')).toBe(72)
  expect(controls.props('defaultAudioDelay')).toBe(0.75)
  controls.vm.$emit('nativeSubtitleStyle', 'size', 64)
  await flushPromises()
  expect(controls.props('defaultSubtitleSize')).toBe(64)
  vi.mocked(native.nativeCall).mockClear()
  host.listeners.get('player:state')!({ payload: { ...initial, sequence: 2 } })
  publish({ playbackTitleMode: 'Hidden' })
  await flushPromises()
  expect(controls.props('defaultSubtitleSize')).toBe(64)
  expect(nonUsageNativeCalls()).toHaveLength(0)
  host.listeners.get('player:state')!({ payload: { ...initial, sessionId: 'session-b', sequence: 3 } })
  await flushPromises()
  expect(controls.props('defaultSubtitleSize')).toBe(72)
  expect(subtitleAppearanceCalls()).toHaveLength(4)
})
it('surfaces structured native failures and does not claim the failed value was applied', async () => {
  const view = await render()
  vi.mocked(native.nativeCall).mockRejectedValueOnce({ code: 'SUBTITLE_STYLE', message: '字幕设置未确认', retryable: true })
  publish({ subtitleSize: 72 })
  await flushPromises()
  expect(view.text()).toContain('字幕设置未确认')
  expect(view.text()).not.toContain('[object Object]')
  expect(view.findComponent({ name: 'ElectronPlayback' }).props('defaultSubtitleSize')).toBe(55)
})
it('acknowledges the latest six live defaults on first loaded snapshot', async () => {
  vi.mocked(native.getSettings).mockResolvedValue({ ...defaultSettings(), playbackPreferences: { ...defaultPlaybackPreferences(), subtitleFont: 'Example', subtitleSize: 68, subtitleDelay: 1.5, audioDelay: -0.5, playbackTitleMode: 'Hidden' } })
  const view = await render(true, true)
  expect(view.findComponent({ name: 'ElectronPlayback' }).props()).toMatchObject({ defaultSubtitleFont: 'Example', defaultSubtitleSize: 68, defaultAudioDelay: -0.5, defaultSubtitleDelay: 1.5 })
  expect(view.findComponent({ name: 'PlayerHeader' }).props('playbackTitleMode')).toBe('Hidden')
  expect(subtitleAppearanceCalls()).toHaveLength(4)
  expect(native.playerControl).toHaveBeenCalledTimes(2)
  expect(native.nativeCall).toHaveBeenCalledWith('player_subtitle_appearance', { sessionId: 'session-a', key: 'sub-font-size', value: '68' })
  expect(native.playerControl).toHaveBeenCalledWith('session-a', 'audioDelay', -0.5)
})
it('applies font/color/position/subtitle delay changes including restoring the empty engine-default font', async () => {
  const view = await render()
  publish({ subtitleFont: 'Example', subtitleColor: '#AABBCC', subtitlePosition: 75, subtitleDelay: -1.25 })
  await flushPromises()
  for (const [key, value] of [['sub-font', 'Example'], ['sub-color', '#AABBCC'], ['sub-pos', '75']]) {
    expect(native.nativeCall).toHaveBeenCalledWith('player_subtitle_appearance', { sessionId: 'session-a', key, value })
  }
  expect(native.playerControl).toHaveBeenCalledWith('session-a', 'subDelay', -1.25)
  expect(view.findComponent({ name: 'ElectronPlayback' }).props()).toMatchObject({ defaultSubtitleFont: 'Example', defaultSubtitleColor: '#AABBCC', defaultSubtitlePosition: 75, defaultSubtitleDelay: -1.25 })
  publish({ subtitleFont: '' })
  await flushPromises()
  expect(native.nativeCall).toHaveBeenLastCalledWith('player_subtitle_appearance', { sessionId: 'session-a', key: 'sub-font', value: '' })
})
it('converges to the latest revision after an in-flight update without sending superseded remaining fields', async () => {
  const view = await render()
  let release!: () => void
  vi.mocked(native.nativeCall).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined) }))
  publish({ subtitleSize: 72, audioDelay: 1 })
  await flushPromises()
  publish({ subtitleSize: 80, audioDelay: 2 })
  await flushPromises()
  release()
  await flushPromises()
  expect(native.nativeCall).toHaveBeenLastCalledWith('player_subtitle_appearance', { sessionId: 'session-a', key: 'sub-font-size', value: '80' })
  expect(native.playerControl).toHaveBeenCalledExactlyOnceWith('session-a', 'audioDelay', 2)
  expect(view.findComponent({ name: 'ElectronPlayback' }).props()).toMatchObject({ defaultSubtitleSize: 80, defaultAudioDelay: 2 })
})
it('does not send queued preference changes into a replacement session or after unmount', async () => {
  await render()
  let release!: () => void
  vi.mocked(native.nativeCall).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined) }))
  publish({ subtitleSize: 72, audioDelay: 1 })
  await flushPromises()
  host.listeners.get('player:state')!({ payload: { ...initial, sessionId: 'session-b', sequence: 3 } })
  await flushPromises()
  release(); await flushPromises()
  expect(native.playerControl).not.toHaveBeenCalledWith('session-a', 'audioDelay', 1)
  expect(native.playerControl).toHaveBeenCalledWith('session-b', 'audioDelay', 1)
  expect(subtitleAppearanceCalls()).toHaveLength(5)
  expect(subtitleVisibilityCalls()).toEqual([['player_panel_set', {
    sessionId: 'session-b', setting: { kind: 'subtitleVisibility', value: [true, true] },
  }]])
  wrapper!.unmount(); wrapper = undefined
  publish({ subtitleColor: '#000000' })
  await flushPromises()
  expect(subtitleAppearanceCalls()).toHaveLength(5)
})
it('hydrates file defaults on an item boundary even when the queue keeps the same session', async () => {
  const view = await render()
  const controls = view.findComponent({ name: 'ElectronPlayback' })
  controls.vm.$emit('nativeSubtitleStyle', 'size', 64)
  await editAudioDelay(view, 0.5)
  await flushPromises()
  expect(controls.props()).toMatchObject({ defaultSubtitleSize: 64, defaultAudioDelay: 0.5 })
  host.listeners.get('player:state')!({ payload: { ...initial, sequence: 2 } }); await flushPromises()
  vi.mocked(native.nativeCall).mockClear()
  vi.mocked(native.playerControl).mockClear()
  host.listeners.get('player:state')!({ payload: { ...initial, itemId: 'video-b', sequence: 3 } })
  await flushPromises()
  expect(controls.props()).toMatchObject({ defaultSubtitleSize: 55, defaultAudioDelay: 0 })
  expect(subtitleAppearanceCalls()).toHaveLength(4)
  expect(native.playerControl).toHaveBeenCalledTimes(2)
})
it('keeps a local audio delay when the global subtitle delay changes', async () => {
  const view = await render()
  await editAudioDelay(view, 0.5)
  await flushPromises()
  publish({ subtitleDelay: 2 })
  await flushPromises()
  const slider = view.get<HTMLInputElement>('input[aria-label="音频延迟"]')
  expect(slider.element.value).toBe('0.5')
  expect(native.playerControl).toHaveBeenCalledWith('session-a', 'subDelay', 2)
})

it('discards a late panel adjustment after the queue advances within the same session', async () => {
  const view = await render()
  let release!: () => void
  vi.mocked(native.playerControl).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined) }))
  await editAudioDelay(view, 0.5)
  host.listeners.get('player:state')!({ payload: { ...initial, itemId: 'video-b', sequence: 2 } })
  await flushPromises()
  release()
  await flushPromises()
  expect(view.get<HTMLInputElement>('input[aria-label="音频延迟"]').element.value).toBe('0')
})

it('selects a secondary subtitle in settings and preserves it when cycling the primary track', async () => {
  const tracks: PlayerSnapshot['tracks'] = [
    { id: 10, kind: 'sub', title: 'First', language: '', selected: true },
    { id: 11, kind: 'sub', title: 'Second', language: '', selected: false },
    { id: 12, kind: 'sub', title: 'Third', language: '', selected: false },
  ]
  vi.mocked(native.playerState).mockResolvedValue({ ...initial, tracks })
  const view = await render()
  keyboard('KeyS', { metaKey: true })
  await flushPromises()
  const panel = view.getComponent({ name: 'ElectronPlaybackSettings' })
  await panel.get('nav').findAll('button').find(button => button.text() === '字幕')!.trigger('click')
  const secondary = panel.findAll('label').find(label => label.find('span').exists() && label.get('span').text() === '副字幕')
  await secondary!.get('select').setValue('11')
  await flushPromises()
  expect(native.playerControl).toHaveBeenCalledWith('session-a', 'subtitleSecondary', undefined, 11, expect.objectContaining({ sessionId: 'session-a' }))
  host.listeners.get('player:state')!({ payload: {
    ...initial, sequence: 2,
    tracks: tracks.map(track => ({ ...track, selected: track.id !== 12 })),
    captions: { primary: '', secondary: '', secondaryId: 11 },
  } })
  await flushPromises()
  keyboard('KeyS', { ctrlKey: true, metaKey: true })
  await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'subtitle', undefined, 12, expect.objectContaining({ sessionId: 'session-a' }))
  expect((secondary!.get('select').element as HTMLSelectElement).value).toBe('11')
})

it('hydrates a late initial settings read without applying defaults over earlier session edits', async () => {
  let resolveRead!: (value: Settings) => void
  vi.mocked(native.getSettings).mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve }))
  const initializing = settings.initialize()
  const view = await render(false)
  const controls = view.findComponent({ name: 'ElectronPlayback' })
  controls.vm.$emit('nativeSubtitleStyle', 'size', 64)
  await editAudioDelay(view, 0.5)
  await flushPromises()
  vi.mocked(native.nativeCall).mockClear()
  vi.mocked(native.playerControl).mockClear()
  resolveRead({ ...defaultSettings(), revision: 3, playbackPreferences: { ...defaultPlaybackPreferences(), subtitleSize: 80, subtitleColor: '#AABBCC', audioDelay: -1, subtitleDelay: 2, playbackTitleMode: 'Hidden' } })
  await initializing; await flushPromises()
  expect(controls.props()).toMatchObject({ defaultSubtitleSize: 64, defaultSubtitleColor: '#AABBCC', defaultAudioDelay: 0.5, defaultSubtitleDelay: 2 })
  expect(view.findComponent({ name: 'PlayerHeader' }).props('playbackTitleMode')).toBe('Hidden')
  expect(native.nativeCall).not.toHaveBeenCalledWith('player_subtitle_appearance', expect.objectContaining({ key: 'sub-font-size' }))
  expect(subtitleAppearanceCalls()).toHaveLength(3)
  expect(native.playerControl).toHaveBeenCalledExactlyOnceWith('session-a', 'subDelay', 2)
  publish({ compactModeEnabled: false }); await flushPromises()
  expect(controls.props()).toMatchObject({ defaultSubtitleSize: 64, defaultAudioDelay: 0.5 })
  publish({ subtitleSize: 90 }); await flushPromises()
  expect(controls.props('defaultSubtitleSize')).toBe(90)
  expect(native.nativeCall).toHaveBeenCalledWith('player_subtitle_appearance', { sessionId: 'session-a', key: 'sub-font-size', value: '90' })
  host.listeners.get('player:state')!({ payload: { ...initial, itemId: 'video-b', sequence: 4 } }); await flushPromises()
  expect(controls.props()).toMatchObject({ defaultSubtitleSize: 90, defaultAudioDelay: -1 })
})
it('discards remaining queued fields after a same-session item boundary', async () => {
  const view = await render()
  let release!: () => void
  vi.mocked(native.nativeCall).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined) }))
  publish({ subtitleSize: 72, audioDelay: 1 })
  await flushPromises()
  host.listeners.get('player:state')!({ payload: { ...initial, itemId: 'video-b', sequence: 4 } }); await flushPromises()
  release(); await flushPromises()
  // Exactly the new-file baseline: no extra audioDelay from the cancelled old batch.
  expect(vi.mocked(native.playerControl).mock.calls).toEqual([
    ['session-a', 'audioDelay', 1], ['session-a', 'subDelay', 0],
  ])
  expect(subtitleAppearanceCalls().map(([, args]) => args?.key)).toEqual([
    'sub-font-size', // The old file command already in flight.
    'sub-font', 'sub-font-size', 'sub-color', 'sub-pos', // The new file baseline only.
  ])
  expect(view.findComponent({ name: 'ElectronPlayback' }).props()).toMatchObject({ defaultSubtitleSize: 72, defaultAudioDelay: 1 })
})
it('does not restore a late local subtitle edit from the previous file into the new file UI', async () => {
  const view = await render()
  const controls = view.findComponent({ name: 'ElectronPlayback' })
  let release!: () => void
  vi.mocked(native.nativeCall).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined) }))
  controls.vm.$emit('nativeSubtitleStyle', 'size', 64)
  await flushPromises()
  host.listeners.get('player:state')!({ payload: { ...initial, itemId: 'video-b', sequence: 4 } }); await flushPromises()
  release(); await flushPromises()
  expect(controls.props('defaultSubtitleSize')).toBe(55)
})
it.each(['session-a', 'session-b'])('compensates P1 captured before blocked B load with latest P2 after loaded, session=%s', async nextSession => {
  const view = await render()
  const p1 = defaultPlaybackPreferences()
  const p2 = { subtitleFont: 'NewFont', subtitleSize: 72, subtitleColor: '#AABBCC', subtitlePosition: 75, audioDelay: 1, subtitleDelay: 2 }
  // Native B captured P1, but gateway resolution has not completed/published B yet.
  let engine = { 'sub-font': p1.subtitleFont, 'sub-font-size': String(p1.subtitleSize), 'sub-color': p1.subtitleColor, 'sub-pos': String(p1.subtitlePosition), audioDelay: p1.audioDelay, subDelay: p1.subtitleDelay }
  let engineItem = initial.itemId
  let releaseOld!: () => void
  let blockOld = true
  vi.mocked(native.nativeCall).mockImplementation(async (command, args) => {
    if (command !== 'player_subtitle_appearance') return
    const itemAtSend = engineItem
    if (blockOld) { blockOld = false; await new Promise<void>(resolve => { releaseOld = resolve }) }
    if (itemAtSend === engineItem) Object.assign(engine, { [String(args!.key)]: args!.value })
  })
  vi.mocked(native.playerControl).mockImplementation(async (_session, action, value) => { Object.assign(engine, { [action]: value }) })
  publish(p2); await flushPromises() // P2 reaches A; its first reply is delayed.
  engineItem = 'video-b'
  host.listeners.get('player:state')!({ payload: { ...initial, sessionId: nextSession, itemId: engineItem, state: 'loading', sequence: 3 } })
  await flushPromises()
  releaseOld(); await flushPromises()
  expect(subtitleAppearanceCalls()).toHaveLength(1)
  expect(native.playerControl).not.toHaveBeenCalled()
  expect(engine['sub-font-size']).toBe('55') // B is still using captured P1.
  vi.mocked(native.nativeCall).mockClear()
  host.listeners.get('player:state')!({ payload: { ...initial, sessionId: nextSession, itemId: engineItem, state: 'playing', sequence: 4 } })
  await flushPromises()
  expect(subtitleAppearanceCalls()).toHaveLength(4)
  expect(native.playerControl).toHaveBeenCalledTimes(2)
  expect(engine).toEqual({ 'sub-font': 'NewFont', 'sub-font-size': '72', 'sub-color': '#AABBCC', 'sub-pos': '75', audioDelay: 1, subDelay: 2 })
  const controls = view.findComponent({ name: 'ElectronPlayback' })
  expect(controls.props()).toMatchObject({ defaultSubtitleFont: 'NewFont', defaultSubtitleSize: 72, defaultAudioDelay: 1, defaultSubtitleDelay: 2 })
  controls.vm.$emit('nativeSubtitleStyle', 'size', 64); await flushPromises()
  vi.mocked(native.nativeCall).mockClear(); vi.mocked(native.playerControl).mockClear()
  host.listeners.get('player:state')!({ payload: { ...initial, sessionId: nextSession, itemId: engineItem, state: 'paused', sequence: 5 } })
  publish({ compactModeEnabled: false }); await flushPromises()
  expect(engine['sub-font-size']).toBe('64')
  expect(controls.props('defaultSubtitleSize')).toBe(64)
  expect(nonUsageNativeCalls()).toHaveLength(0)
  expect(native.playerControl).not.toHaveBeenCalled()
})
it('uses the shared danmaku preferences for tools and exposes persistence failures', async () => {
  const view = await render()
  view.findComponent({ name: 'ElectronPlayback' }).vm.$emit('searchSubtitle')
  await flushPromises()
  const tools = view.findComponent({ name: 'SubtitleTools' })
  tools.vm.$emit('enabled', false); await flushPromises()
  expect(JSON.parse(storage.get('tauri.danmakuPreferences')!)).toMatchObject({ enabled: false })
  expect(tools.props('enabled')).toBe(false)
  storage.set('tauri.danmakuPreferences', JSON.stringify({ enabled: true }))
  storage.set('tauri.danmakuFilter', 'blocked-word')
  window.dispatchEvent(new StorageEvent('storage', { key: 'tauri.danmakuPreferences' }))
  await flushPromises()
  expect(tools.props()).toMatchObject({ enabled: true, filter: 'blocked-word' })
  vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('fixture disk failure') })
  tools.vm.$emit('filter', 'unsaved-word'); await flushPromises()
  expect(tools.props('filter')).toBe('blocked-word')
  expect(view.text()).toContain('fixture disk failure')
})
it('uses the live shortcut resolver, respects exact modifiers/input exclusions, and keeps Escape', async () => {
  const view = await render()
  keyboard('Space'); await flushPromises()
  expect(native.playerControl).toHaveBeenCalledWith('session-a', 'pause', 1, undefined)
  storage.set('tauri.playerShortcuts', JSON.stringify({ ...defaultPlayerShortcuts, seekForward: 'Ctrl+KeyL', pause: 'KeyP' }))
  window.dispatchEvent(new StorageEvent('storage', { key: 'tauri.playerShortcuts' }))
  vi.mocked(native.playerControl).mockClear()
  keyboard('ArrowRight'); keyboard('KeyL'); keyboard('KeyP', { shiftKey: true }); await flushPromises()
  expect(native.playerControl).not.toHaveBeenCalled()
  keyboard('KeyL', { ctrlKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenCalledWith('session-a', 'seekForward', undefined, undefined, expect.objectContaining({ sessionId: 'session-a' }))
  vi.mocked(native.playerControl).mockClear()
  await view.get('input.top-bar__input').trigger('keydown', { code: 'KeyP' })
  expect(native.playerControl).not.toHaveBeenCalled()
  keyboard('KeyI'); await flushPromises()
  expect(view.findComponent({ name: 'PlayerHeader' }).props('isInfoOpen')).toBe(true)
  keyboard('Escape'); await flushPromises()
  expect(view.findComponent({ name: 'PlayerHeader' }).props('isInfoOpen')).toBe(false)
})

it('samples the current player only while playback info is open and ignores stale samples', async () => {
  let finishFirst: ((value: unknown) => void) | undefined
  vi.mocked(native.nativeCall).mockImplementation(async (command, args) => {
    if (command !== 'player_panel_stats') return
    if (args?.itemId === 'video-a') return new Promise(resolve => { finishFirst = resolve })
    return {
      videoBitrate: 1_234_000, videoFps: 23.976, hardwareDecoder: 'videotoolbox',
      outputDroppedFrames: 0, decoderDroppedFrames: 2, avSyncSeconds: -0.012,
    }
  })
  const track = { id: 2, kind: 'video', title: '', language: '', codec: 'hevc', selected: true, width: 640, height: 360 }
  vi.mocked(native.playerState).mockResolvedValue({ ...initial, tracks: [track] })
  const view = await render()
  expect(native.nativeCall).not.toHaveBeenCalledWith('player_panel_stats', expect.anything())
  keyboard('KeyI')
  await flushPromises()
  expect(native.nativeCall).toHaveBeenCalledWith('player_panel_stats', {
    sessionId: 'session-a', sourceId: 'source-a', itemId: 'video-a',
  })
  host.listeners.get('player:state')!({ payload: { ...initial, itemId: 'video-b', sequence: 2, tracks: [track] } })
  await flushPromises()
  const panel = view.get('.top-bar__info-panel')
  expect(panel.text()).toContain('HW(videotoolbox)')
  expect(panel.text()).toContain('23.976 fps')
  expect(panel.text()).toContain('1.2 Mbps')
  expect(panel.text()).toContain('渲染丢帧0')
  expect(panel.text()).toContain('音画偏差-12 ms')
  finishFirst?.({ videoBitrate: 99_000_000, hardwareDecoder: 'no' })
  await flushPromises()
  expect(panel.text()).not.toContain('99.0 Mbps')
  keyboard('Escape')
  await flushPromises()
  expect(view.find('.top-bar__info-panel').exists()).toBe(false)
})

it('executes all 22 macOS-aligned shortcuts against real player controls and window commands', async () => {
  const baseSnapshot = {
    schemaVersion: 1 as const,
    sessionId: 'session-a',
    itemId: 'item-a',
    sourceId: 'source-a',
    title: 'Matrix',
    state: 'playing' as const,
    position: 42,
    duration: 1200,
    volume: 70,
    speed: 1,
    tracks: [
      { id: 1, kind: 'audio', title: 'English', language: 'eng', selected: true },
      { id: 2, kind: 'audio', title: 'Chinese', language: 'chi', selected: false },
      { id: 10, kind: 'sub', title: '简体中文', language: 'zh', selected: true },
      { id: 11, kind: 'sub', title: 'English', language: 'en', selected: false },
    ],
    videoWidth: 1920,
    videoHeight: 1080,
    queueIndex: 0,
    queueLength: 2,
    error: null,
    runtime: 'mpv',
    embedded: true,
    sequence: 1,
  }
  vi.mocked(native.playerState).mockResolvedValue(baseSnapshot)
  const view = await render()
  vi.mocked(native.playerControl).mockClear()
  vi.mocked(native.nativeCall).mockClear()

  // Playback section: pause, stop, nextVideo, previousVideo, seekForward, seekBackward, nextChapter, previousChapter, info, advancedOptions
  keyboard('Space'); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'pause', 1, undefined)

  keyboard('ArrowRight'); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'seekForward', undefined, undefined, expect.objectContaining({ sessionId: 'session-a' }))

  keyboard('ArrowLeft'); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'seekBackward', undefined, undefined, expect.objectContaining({ sessionId: 'session-a' }))

  keyboard('ArrowRight', { shiftKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'next', undefined, undefined)

  keyboard('ArrowLeft', { shiftKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'previous', undefined, undefined)

  keyboard('ArrowRight', { metaKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'nextChapter', undefined, undefined, expect.objectContaining({ sessionId: 'session-a' }))

  keyboard('ArrowLeft', { metaKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'previousChapter', undefined, undefined, expect.objectContaining({ sessionId: 'session-a' }))

  keyboard('KeyS', { metaKey: true }); await flushPromises()
  expect(view.find('.electron-panel-open').exists()).toBe(true)
  keyboard('KeyS', { metaKey: true }); await flushPromises()
  expect(view.find('.electron-panel-open').exists()).toBe(false)

  keyboard('KeyI'); await flushPromises()
  expect(view.getComponent({ name: 'PlayerHeader' }).props('isInfoOpen')).toBe(true)
  keyboard('KeyI'); await flushPromises()
  expect(view.getComponent({ name: 'PlayerHeader' }).props('isInfoOpen')).toBe(false)
  keyboard('KeyF'); await flushPromises()
  expect(host.fullscreen).toHaveBeenCalledWith(true)

  // Video section: pictureInPicture, alwaysOnTop, speedUp, speedDown, normalSpeed
  keyboard('KeyP', { ctrlKey: true, metaKey: true }); await flushPromises()
  expect(native.nativeCall).toHaveBeenCalledWith('player_mini', { enabled: true })

  keyboard('KeyT', { ctrlKey: true, metaKey: true }); await flushPromises()
  expect(native.nativeCall).toHaveBeenCalledWith('player_always_on_top', { enabled: false })

  keyboard('BracketRight', { shiftKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'speed', 1.1, undefined)

  keyboard('BracketLeft', { shiftKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'speed', 0.9, undefined)

  keyboard('BracketLeft', { shiftKey: true, metaKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'speed', 1, undefined)

  // Audio section: volumeUp, volumeDown, mute, cycleAudioTrack
  keyboard('ArrowUp'); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'volume', 75, undefined)

  keyboard('ArrowDown'); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'volume', 65, undefined)

  keyboard('ArrowDown', { shiftKey: true, metaKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'volume', 0, undefined)

  keyboard('KeyA', { ctrlKey: true, metaKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'audio', undefined, 2, expect.objectContaining({ sessionId: 'session-a' }))

  // Subtitle section: cycleSubtitle, toggleSubtitle
  keyboard('KeyS', { ctrlKey: true, metaKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'subtitle', undefined, 11, expect.objectContaining({ sessionId: 'session-a' }))

  keyboard('KeyG', { ctrlKey: true, metaKey: true }); await flushPromises()
  expect(native.playerControl).toHaveBeenLastCalledWith('session-a', 'subtitle', undefined, -1, expect.objectContaining({ sessionId: 'session-a' }))

  // Custom-bound stop shortcut
  storage.set('tauri.playerShortcuts', JSON.stringify({ ...defaultPlayerShortcuts, stop: 'KeyX' }))
  window.dispatchEvent(new StorageEvent('storage', { key: 'tauri.playerShortcuts' }))
  vi.mocked(native.playerControl).mockClear()
  keyboard('KeyX'); await flushPromises()
  expect(native.playerControl).toHaveBeenNthCalledWith(1, 'session-a', 'pause', 1, undefined)
  expect(native.playerControl).toHaveBeenNthCalledWith(2, 'session-a', 'seek', 0, undefined, expect.objectContaining({ sessionId: 'session-a' }))
})


it.each(['pause', 'seek'])('does not claim to stop after the native %s phase is rejected', async failedPhase => {
  const view = await render()
  storage.set('tauri.playerShortcuts', JSON.stringify({ ...defaultPlayerShortcuts, stop: 'KeyX' }))
  window.dispatchEvent(new StorageEvent('storage', { key: 'tauri.playerShortcuts' }))
  vi.mocked(native.playerControl).mockImplementation(async (_id, action) => {
    if (action === failedPhase) throw { code: 'COMMAND_REJECTED', message: '操作未被播放器接受' }
  })
  keyboard('KeyX'); await flushPromises()
  expect(vi.mocked(native.playerControl).mock.calls).toHaveLength(failedPhase === 'pause' ? 1 : 2)
  expect(view.get('.bp-video-notice').text()).toContain('操作未被播放器接受')
  expect(view.find('[data-testid=player-osd]').exists()).toBe(false)
})
it('announces a volume shortcut only when the latest command is accepted, never next to a rejection', async () => {
  const view = await render()
  let resolve!: () => void
  vi.mocked(native.playerControl).mockImplementationOnce(() => new Promise<void>(r => { resolve=r }))
  keyboard('ArrowUp'); await flushPromises()
  expect(view.find('[data-testid=player-osd]').exists()).toBe(false)
  keyboard('ArrowDown'); await flushPromises()
  expect(view.get('[data-testid=player-osd]').text()).toContain('65%')
  resolve(); await flushPromises()
  expect(view.get('[data-testid=player-osd]').text()).toContain('65%')
  vi.mocked(native.playerControl).mockRejectedValueOnce({code:'COMMAND_REJECTED',message:'音量不可调'})
  keyboard('ArrowUp'); await flushPromises()
  expect(view.find('[data-testid=player-osd]').exists()).toBe(false)
  expect(view.get('.bp-video-notice').text()).toContain('音量不可调')
})

it('does not rewind the replacement stream when the stop shortcut is still waiting for pause', async () => {
  await render()
  storage.set('tauri.playerShortcuts', JSON.stringify({ ...defaultPlayerShortcuts, stop: 'KeyX' }))
  window.dispatchEvent(new StorageEvent('storage', { key: 'tauri.playerShortcuts' }))
  let finishPause!: () => void
  vi.mocked(native.playerControl).mockImplementationOnce(() => new Promise<void>(resolve => { finishPause = resolve }))
  keyboard('KeyX')
  expect(native.playerControl).toHaveBeenCalledExactlyOnceWith('session-a', 'pause', 1, undefined)
  host.listeners.get('player:state')!({ payload: { ...initial, sequence: 2, timelineRevision: 2 } })
  await flushPromises()
  finishPause()
  await flushPromises()
  expect(native.playerControl).toHaveBeenCalledTimes(1)
})

it.each([
  { name: 'queue entry', change: { itemId: 'video-b', queueIndex: 1 } },
  { name: 'same-item stream', change: { timelineRevision: 2 } },
])('discards a drag started on the previous $name and still accepts a new seek', async ({ change }) => {
  const view = await render()
  const slider = view.get<HTMLInputElement>('input[aria-label="播放进度"]')
  await slider.trigger('pointerdown')
  slider.element.value = '50'
  await slider.trigger('input')
  const changed = { ...initial, ...change, sequence: 2 }
  host.listeners.get('player:state')!({ payload: changed })
  await flushPromises()
  const seekCalls = () => vi.mocked(native.playerControl).mock.calls.filter(([, action]) => action === 'seek')
  await slider.trigger('keydown', { key: 'Shift' })
  const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
  slider.element.dispatchEvent(arrow)
  expect(arrow.defaultPrevented).toBe(true)
  slider.element.value = '55'
  await slider.trigger('input')
  window.dispatchEvent(new Event('pointerup'))
  await slider.trigger('change')
  expect(seekCalls()).toHaveLength(0)
  await slider.trigger('keydown', { key: 'End' })
  slider.element.value = '100'
  await slider.trigger('input')
  await slider.trigger('change')
  expect(seekCalls()).toEqual([['session-a', 'seek', 100, undefined, changed]])
})
