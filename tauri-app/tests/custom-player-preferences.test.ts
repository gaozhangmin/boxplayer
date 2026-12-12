import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import MacPlaybackPreferences from '@/features/settings/MacPlaybackPreferences.vue'
import { defaultPlaybackPreferences, defaultSettings } from '@/platform/contracts'
import * as native from '@/platform/native'

let snapshot = defaultSettings()

vi.mock('@/features/sources/transport', async original => ({
  ...await original<object>(),
  accountsList: vi.fn(async () => []),
}))

vi.mock('@/platform/native', async importOriginal => {
  const actual = await importOriginal<typeof import('@/platform/native')>()
  return {
    ...actual,
    isNative: vi.fn(() => true),
    localSources: vi.fn(async () => []),
    listSystemFonts: vi.fn(async () => ['PingFang SC']),
    nativeCall: vi.fn(),
    openFile: vi.fn(async () => null),
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    onSettingsChanged: vi.fn(async () => () => {}),
  }
})

describe('custom external player preferences', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    snapshot = defaultSettings()
    vi.mocked(native.isNative).mockReturnValue(true)
    vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
    vi.mocked(native.localSources).mockResolvedValue([])
    vi.mocked(native.updateSettings).mockImplementation(async (_revision, patch) => {
      snapshot = {
        ...snapshot,
        ...patch,
        playbackPreferences: {
          ...defaultPlaybackPreferences(),
          ...snapshot.playbackPreferences,
          ...patch.playbackPreferences,
        },
        revision: snapshot.revision + 1,
      }
      return structuredClone(snapshot)
    })
  })

  it('switches playback engine to custom external player and updates path via input or file picker', async () => {
    vi.mocked(native.openFile).mockResolvedValueOnce('/Applications/IINA.app')
    const pinia = createPinia()
    const { useSettingsStore } = await import('@/stores/settings')
    await useSettingsStore(pinia).initialize()

    const wrapper = mount(MacPlaybackPreferences, {
      props: { mode: 'player' },
      global: { plugins: [pinia] },
    })
    try {
      await flushPromises()
      const engine = wrapper.get<HTMLSelectElement>('[data-testid="playback-playerEngine"]')
      expect(engine.element.value).toBe('mpv')
      expect(wrapper.find('[data-testid="playback-customPlayerPath"]').exists()).toBe(false)

      await engine.setValue('custom')
      await flushPromises()
      expect(native.updateSettings).toHaveBeenCalledWith(0, { playbackPreferences: { playerEngine: 'custom' } })
      expect(wrapper.find('[data-testid="playback-customPlayerWarning"]').exists()).toBe(true)

      const pathInput = wrapper.get<HTMLInputElement>('[data-testid="playback-customPlayerPath"]')
      await pathInput.setValue('/usr/local/bin/mpv')
      await flushPromises()
      expect(native.updateSettings).toHaveBeenCalledWith(1, { playbackPreferences: { customPlayerPath: '/usr/local/bin/mpv' } })
      expect(wrapper.find('[data-testid="playback-customPlayerWarning"]').exists()).toBe(false)

      await wrapper.get('[data-testid="playback-customPlayerBrowse"]').trigger('click')
      await flushPromises()
      expect(native.openFile).toHaveBeenCalledOnce()
      expect(native.updateSettings).toHaveBeenCalledWith(2, { playbackPreferences: { customPlayerPath: '/Applications/IINA.app' } })
    } finally {
      wrapper.unmount()
    }
  })
})
