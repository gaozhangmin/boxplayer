import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import MacPlaybackPreferences from '@/features/settings/MacPlaybackPreferences.vue'
import { defaultPlaybackPreferences, defaultSettings, type PlaybackPreferences, type Settings } from '@/platform/contracts'
import { useSettingsStore } from '@/stores/settings'
import * as native from '@/platform/native'

const host = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: any }) => void>(),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name, callback) => {
    host.listeners.set(name, callback)
    return () => host.listeners.delete(name)
  }),
}))

vi.mock('@/platform/native', async original => ({
  ...(await original<typeof import('@/platform/native')>()),
  isNative: () => true,
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  openFile: vi.fn(),
  listSystemFonts: vi.fn().mockResolvedValue([]),
  localSources: vi.fn().mockResolvedValue([]),
  onSettingsChanged: async (callback: (value: Settings) => void) => {
    host.listeners.set('settings:changed', event => callback(event.payload))
    return () => host.listeners.delete('settings:changed')
  },
}))

vi.mock('@/features/sources/transport', async original => ({
  ...(await original<typeof import('@/features/sources/transport')>()),
  accountsList: vi.fn().mockResolvedValue([]),
}))

let settings: ReturnType<typeof useSettingsStore>
let pinia: ReturnType<typeof createPinia>
let wrapper: ReturnType<typeof mount> | undefined

beforeEach(() => {
  vi.clearAllMocks()
  host.listeners.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  settings = useSettingsStore()
  let current = defaultSettings()
  vi.mocked(native.getSettings).mockImplementation(async () => current)
  vi.mocked(native.updateSettings).mockImplementation(async (expectedRevision, patch) => {
    const patchPrefs = Object.fromEntries(
      Object.entries(patch.playbackPreferences ?? {}).filter(([, value]) => value !== undefined),
    ) as Partial<PlaybackPreferences>
    current = {
      ...current,
      revision: expectedRevision + 1,
      playbackPreferences: {
        ...defaultPlaybackPreferences(),
        ...current.playbackPreferences,
        ...patchPrefs,
      },
    }
    return current
  })
  vi.mocked(native.openFile).mockResolvedValue(null)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  settings.dispose()
})

it('switches between embedded and custom player engine, saves quotes-trimmed path, and browses native file', async () => {
  await settings.initialize()
  wrapper = mount(MacPlaybackPreferences, {
    props: { mode: 'player' },
    global: { plugins: [pinia] },
    attachTo: document.body,
  })
  await flushPromises()

  const engineSelect = wrapper.get('[data-testid="playback-playerEngine"]')
  expect((engineSelect.element as HTMLSelectElement).value).toBe('embedded')
  expect(wrapper.find('[data-testid="playback-customPlayerPath"]').exists()).toBe(false)

  await engineSelect.setValue('custom')
  await flushPromises()

  expect(native.updateSettings).toHaveBeenCalledWith(0, {
    playbackPreferences: { playerEngine: 'custom' },
  })
  const pathInput = wrapper.get('[data-testid="playback-customPlayerPath"]')
  await pathInput.setValue('  "C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe"  ')
  await flushPromises()

  expect(native.updateSettings).toHaveBeenLastCalledWith(1, {
    playbackPreferences: {
      customPlayerPath: 'C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe',
    },
  })

  vi.mocked(native.openFile).mockResolvedValueOnce('/Applications/PotPlayer.app')
  await wrapper.get('[data-testid="playback-browseCustomPlayer"]').trigger('click')
  await flushPromises()

  expect(native.openFile).toHaveBeenCalledTimes(1)
  expect(native.updateSettings).toHaveBeenLastCalledWith(2, {
    playbackPreferences: { customPlayerPath: '/Applications/PotPlayer.app' },
  })
})
