import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Player from '@/entries/player/App.vue'
import { defaultSettings, type PlayerSnapshot, type Settings } from '@/platform/contracts'
import { useSettingsStore } from '@/stores/settings'
import * as native from '@/platform/native'

const listeners = new Map<string, (event: { payload: any }) => void>()
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (event: { payload: any }) => void) => {
    listeners.set(name, cb)
    return () => listeners.delete(name)
  }),
}))
vi.mock('@/platform/native', async original => ({
  ...await original<typeof import('@/platform/native')>(),
  isNative: () => true,
  getSettings: vi.fn(),
  onSettingsChanged: async (cb: (s: Settings) => void) => {
    listeners.set('settings:changed', ev => cb(ev.payload))
    return () => listeners.delete('settings:changed')
  },
  nativeCall: vi.fn(),
  playerState: vi.fn(),
  playerControl: vi.fn(),
  openWindow: vi.fn().mockResolvedValue(undefined),
  openWebsite: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    isFullscreen: async () => false,
    setFullscreen: vi.fn(),
    isMaximized: async () => false,
    onResized: async () => vi.fn(),
  }),
}))
vi.mock('vue-sonner', () => ({
  Toaster: { template: '<div />' },
  toast: Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() }),
}))

const baseSnapshot: PlayerSnapshot = {
  schemaVersion: 1,
  sessionId: 'session-ai',
  itemId: 'video-1',
  sourceId: 'source-1',
  title: 'Movie.mkv',
  displayPath: '/tmp/Movie.mkv',
  state: 'playing',
  position: 10,
  duration: 120,
  volume: 70,
  speed: 1,
  timelineRevision: 3,
  tracks: [
    { id: 1, kind: 'video', title: 'Video', language: '', selected: true },
    { id: 10, kind: 'sub', title: 'English', language: 'eng', codec: 'subrip', selected: true },
  ],
  videoWidth: 1920,
  videoHeight: 1080,
  queueIndex: 0,
  queueLength: 1,
  error: null,
  runtime: '/runtime',
  embedded: true,
  sequence: 1,
}

let wrapper: ReturnType<typeof mount> | undefined
let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  vi.clearAllMocks()
  listeners.clear()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  pinia = createPinia()
  setActivePinia(pinia)
  vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(native.playerState).mockResolvedValue(baseSnapshot)
  vi.mocked(native.playerControl).mockResolvedValue(undefined)
  vi.mocked(native.nativeCall).mockImplementation(async cmd => {
    if (cmd === 'player_subtitle_ai_status') {
      return { signedIn: true, isPro: true, providerMode: 'boxplayer-cloud' }
    }
    return undefined
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})

it('shows Pro upgrade/login prompt and keeps switch off when unauthenticated user toggles AI translate', async () => {
  vi.mocked(native.nativeCall).mockImplementation(async cmd => {
    if (cmd === 'player_subtitle_ai_status') {
      return { signedIn: false, isPro: false, providerMode: 'boxplayer-cloud' }
    }
    if (cmd === 'player_translate_subtitle') {
      throw { code: 'PRO_REQUIRED', message: 'AI 字幕翻译为 BoxPlayer Pro 专属功能，请先登录 BoxPlayer 账号', retryable: false }
    }
    return undefined
  })

  await useSettingsStore().initialize()
  wrapper = mount(Player, { global: { plugins: [createPinia()] } })
  await flushPromises()

  await wrapper.get('.electron-window-actions button[aria-label="字幕轨道"]').trigger('click')
  await flushPromises()

  const toggle = wrapper.get('[data-testid="ai-subtitle-toggle"]')
  const rowText = wrapper.get('[data-testid="ai-subtitle-controls"]').text()
  expect(rowText).toContain('自动翻译字幕')
  expect(rowText).toContain('Pro')
  expect(toggle.attributes('aria-checked')).toBe('false')

  await toggle.trigger('click')
  await flushPromises()

  expect(toggle.attributes('aria-checked')).toBe('false')
  const prompt = wrapper.get('[data-testid="ai-subtitle-pro-prompt"]')
  expect(prompt.text()).toContain('BoxPlayer Pro')
  await prompt.get('button:not(.primary)').trigger('click')
  expect(native.openWindow).toHaveBeenCalledWith('settings', 'account')
  await prompt.get('button.primary').trigger('click')
  expect(native.openWebsite).toHaveBeenCalledWith('desktop-pro')
})

it('persists AI toggle, auto-translates on player entry, displays progress, and switches modes', async () => {
  const settingsStore = useSettingsStore()
  const patchSettings = vi.spyOn(settingsStore, 'save').mockImplementation(async (patch: any) => {
    settingsStore.$patch(state => {
      state.value = {
        ...state.value,
        playbackPreferences: {
          ...state.value.playbackPreferences!,
          ...(patch.playbackPreferences ?? {}),
        },
      }
    })
  })

  vi.mocked(native.getSettings).mockResolvedValue({
    ...defaultSettings(),
    playbackPreferences: {
      ...defaultSettings().playbackPreferences!,
      aiSubtitleEnabled: true,
      aiSubtitleTargetLang: 'ja-JP',
      aiSubtitleMode: 'bilingual',
    },
  })
  vi.mocked(native.nativeCall).mockImplementation(async cmd => {
    if (cmd === 'player_subtitle_ai_status') {
      return { signedIn: true, isPro: true, providerMode: 'boxplayer-cloud' }
    }
    if (cmd === 'player_translate_subtitle') {
      return {
        status: 'ready',
        reason: null,
        mode: 'bilingual',
        sourceLang: 'en',
        targetLang: 'ja-JP',
        cueCount: 20,
        cached: false,
        bilingualTrackId: 11,
        translatedTrackId: 12,
        originalTrackId: 10,
      }
    }
    return undefined
  })

  await settingsStore.initialize()
  wrapper = mount(Player, { global: { plugins: [pinia] } })
  await flushPromises()

  // Auto-translates automatically on player entry without opening settings!
  expect(native.nativeCall).toHaveBeenCalledWith('player_translate_subtitle', {
    sessionId: 'session-ai',
    trackId: 10,
    targetLang: 'ja-JP',
    mode: 'bilingual',
    force: false,
    timelineRevision: 3,
  })

  // Open Playback Settings -> Subtitle tab
  await wrapper.get('button[aria-label="播放选项"]').trigger('click')
  await wrapper.findAll('.electron-options-menu button').find(b => b.text() === '播放设置')!.trigger('click')
  const panel = wrapper.get('[aria-label="播放设置"]')
  await panel.findAll('nav button').find(b => b.text() === '字幕')!.trigger('click')
  await flushPromises()

  expect(panel.get('[data-testid="ai-subtitle-toggle"]').attributes('aria-checked')).toBe('true')
  expect((panel.get('[data-testid="ai-subtitle-target-lang"]').element as HTMLSelectElement).value).toBe('ja-JP')

  // Emit translating progress snapshot
  listeners.get('player:state')!({
    payload: {
      ...baseSnapshot,
      sequence: 2,
      subtitleTranslation: {
        status: 'translating',
        mode: 'bilingual',
        sourceLang: 'en',
        targetLang: 'ja',
        completedCues: 10,
        totalCues: 20,
        cached: false,
        proRequired: false,
      },
    },
  })
  await flushPromises()
  expect(panel.get('[data-testid="ai-subtitle-progress"]').text()).toContain('10/20 (50%)')

  // Emit ready snapshot
  listeners.get('player:state')!({
    payload: {
      ...baseSnapshot,
      sequence: 3,
      tracks: [
        ...baseSnapshot.tracks.map(t => ({ ...t, selected: false })),
        { id: 11, kind: 'sub', title: 'AI 双语 · 日本語', language: '', codec: 'ass', selected: true },
        { id: 12, kind: 'sub', title: 'AI 译文 · 日本語', language: '', codec: 'ass', selected: false },
      ],
      subtitleTranslation: {
        status: 'ready',
        mode: 'bilingual',
        sourceLang: 'en',
        targetLang: 'ja',
        completedCues: 20,
        totalCues: 20,
        cached: false,
        proRequired: false,
        bilingualTrackId: 11,
        translatedTrackId: 12,
        originalTrackId: 10,
      },
    },
  })
  await flushPromises()

  const modeGroup = panel.get('[data-testid="ai-subtitle-mode-group"]')
  expect(modeGroup.get('[data-mode="bilingual"]').attributes('aria-pressed')).toBe('true')

  await modeGroup.get('[data-mode="translatedOnly"]').trigger('click')
  expect(patchSettings).toHaveBeenCalledWith({ playbackPreferences: { aiSubtitleMode: 'translatedOnly' } })
  expect(native.nativeCall).toHaveBeenCalledWith('player_set_subtitle_translation_mode', {
    sessionId: 'session-ai',
    mode: 'translatedOnly',
    timelineRevision: 3,
  })

  await modeGroup.get('[data-mode="originalOnly"]').trigger('click')
  expect(native.nativeCall).toHaveBeenCalledWith('player_set_subtitle_translation_mode', {
    sessionId: 'session-ai',
    mode: 'originalOnly',
    timelineRevision: 3,
  })

  // Turning toggle OFF restores originalTrackId
  await panel.get('[data-testid="ai-subtitle-toggle"]').trigger('click')
  await flushPromises()
  expect(patchSettings).toHaveBeenCalledWith({ playbackPreferences: { aiSubtitleEnabled: false } })
  expect(native.playerControl).toHaveBeenCalledWith(
    'session-ai',
    'subtitle',
    undefined,
    10,
    expect.objectContaining({ sessionId: 'session-ai', timelineRevision: 3 }),
  )
})

it('renders custom CSS bilingual captions cleanly and supports skipped force re-translate', async () => {
  const settingsStore = useSettingsStore()
  vi.spyOn(settingsStore, 'save').mockImplementation(async (patch: any) => {
    settingsStore.$patch(state => {
      state.value = {
        ...state.value,
        playbackPreferences: {
          ...state.value.playbackPreferences!,
          ...(patch.playbackPreferences ?? {}),
        },
      }
    })
  })
  vi.mocked(native.nativeCall).mockImplementation(async cmd => {
    if (cmd === 'player_subtitle_ai_status') {
      return { signedIn: true, isPro: true, providerMode: 'boxplayer-cloud' }
    }
    if (cmd === 'player_translate_subtitle') {
      return {
        status: 'skipped',
        reason: 'same_language',
        mode: 'bilingual',
        sourceLang: 'zh-Hans',
        targetLang: 'zh-Hans',
        cueCount: 5,
        cached: false,
      }
    }
    return undefined
  })

  await settingsStore.initialize()
  wrapper = mount(Player, { global: { plugins: [pinia] } })
  await flushPromises()

  // Enable customSubtitle overlay and push primaryBilingual caption
  await wrapper.get('button[aria-label="播放选项"]').trigger('click')
  await wrapper.findAll('.electron-options-menu button').find(b => b.text() === '播放设置')!.trigger('click')
  const panel = wrapper.get('[aria-label="播放设置"]')
  await panel.findAll('nav button').find(b => b.text() === '字幕')!.trigger('click')
  await flushPromises()

  const customSwitch = panel.findAll('label').find(l => l.text().includes('使用自定义样式'))!.get('[role="switch"]')
  await customSwitch.trigger('click')
  await flushPromises()

  listeners.get('player:state')!({
    payload: {
      ...baseSnapshot,
      sequence: 4,
      captions: {
        primary: 'Hello\n你好',
        secondary: '',
        secondaryId: -1,
        primaryBilingual: ['你好，世界', 'Hello, world'],
      },
    },
  })
  await flushPromises()

  const captionEl = wrapper.get('.electron-caption')
  expect(captionEl.get('.electron-caption-translated').text()).toBe('你好，世界')
  expect(captionEl.get('.electron-caption-original').text()).toBe('Hello, world')

  // Toggle AI translate ON -> skipped -> force translate
  await panel.get('[data-testid="ai-subtitle-toggle"]').trigger('click')
  await flushPromises()
  const skipped = panel.get('[data-testid="ai-subtitle-skipped"]')
  expect(skipped.text()).toContain('无需翻译')
  await skipped.get('button').trigger('click')
  expect(native.nativeCall).toHaveBeenLastCalledWith('player_translate_subtitle', expect.objectContaining({
    force: true,
  }))
})

it('supports translated-on-top toggle, cancel action, and clear cache action matching iOS', async () => {
  const settingsStore = useSettingsStore()
  const patchSettings = vi.spyOn(settingsStore, 'save').mockImplementation(async (patch: any) => {
    settingsStore.$patch(state => {
      state.value = {
        ...state.value,
        playbackPreferences: {
          ...state.value.playbackPreferences!,
          ...(patch.playbackPreferences ?? {}),
        },
      }
    })
  })
  settingsStore.$patch(state => {
    state.value = {
      ...state.value,
      playbackPreferences: {
        ...state.value.playbackPreferences!,
        aiSubtitleEnabled: true,
        aiSubtitleMode: 'bilingual',
        aiSubtitleTranslatedOnTop: true,
      },
    }
  })

  wrapper = mount(Player, { global: { plugins: [pinia] } })
  await flushPromises()

  listeners.get('player:state')!({
    payload: {
      ...baseSnapshot,
      sequence: 2,
      subtitleTranslation: {
        status: 'ready',
        mode: 'bilingual',
        sourceLang: 'en',
        targetLang: 'zh-Hans',
        completedCues: 10,
        totalCues: 10,
        cached: true,
        proRequired: false,
        bilingualTrackId: 11,
        translatedTrackId: 12,
        originalTrackId: 10,
      },
    },
  })
  await flushPromises()

  await wrapper.get('button[aria-label="播放选项"]').trigger('click')
  await wrapper.findAll('.electron-options-menu button').find(b => b.text() === '播放设置')!.trigger('click')
  const panel = wrapper.get('[aria-label="播放设置"]')
  await panel.findAll('nav button').find(b => b.text() === '字幕')!.trigger('click')
  await flushPromises()

  expect(panel.get('[data-testid="ai-subtitle-ready"]').text()).toContain('已应用 AI 字幕翻译')
  const topSwitch = panel.get('[data-testid="ai-subtitle-translated-on-top"]')
  expect(topSwitch.attributes('aria-checked')).toBe('true')
  await topSwitch.trigger('click')
  await flushPromises()

  expect(patchSettings).toHaveBeenCalledWith({ playbackPreferences: { aiSubtitleTranslatedOnTop: false } })
  expect(native.nativeCall).toHaveBeenCalledWith('player_set_subtitle_translation_mode', {
    sessionId: 'session-ai',
    mode: 'bilingual',
    translatedOnTop: false,
    timelineRevision: 3,
  })

  await panel.get('[data-testid="ai-subtitle-clear-btn"]').trigger('click')
  await flushPromises()
  expect(native.nativeCall).toHaveBeenCalledWith('player_clear_subtitle_translation', {
    sessionId: 'session-ai',
    timelineRevision: 3,
  })

  listeners.get('player:state')!({
    payload: {
      ...baseSnapshot,
      sequence: 3,
      subtitleTranslation: {
        status: 'translating',
        mode: 'bilingual',
        completedCues: 2,
        totalCues: 10,
        cached: false,
        proRequired: false,
      },
    },
  })
  await flushPromises()
  await panel.get('[data-testid="ai-subtitle-cancel-btn"]').trigger('click')
  expect(native.nativeCall).toHaveBeenCalledWith('player_cancel_subtitle_translation', {
    sessionId: 'session-ai',
  })
})
