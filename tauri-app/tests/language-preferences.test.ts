import { beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import LanguagePreferences from '@/features/settings/LanguagePreferences.vue'
import { defaultPlaybackPreferences } from '@/platform/contracts'

const state = vi.hoisted(() => ({
  value: { language: 'en', metadataLanguage: 'ja-JP', playbackPreferences: { audioLanguage: '', subtitleLanguage: '' } as Record<string, any> },
  ready: true,
  saving: false,
  preview: false,
  save: vi.fn(),
}))
let store: typeof state
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => store }))
beforeEach(() => {
  vi.clearAllMocks()
  state.value = { language: 'en', metadataLanguage: 'ja-JP', playbackPreferences: defaultPlaybackPreferences() }
  state.save.mockResolvedValue(undefined)
  store = reactive(state)
})
it('shows audio, subtitle and metadata language selectors and saves only each changed field', async () => {
  const wrapper = mount(LanguagePreferences)
  const metaSelect = wrapper.get<HTMLSelectElement>('[data-testid="language-metadata"]')
  const audioSelect = wrapper.get<HTMLSelectElement>('[data-testid="language-audio"]')
  const subSelect = wrapper.get<HTMLSelectElement>('[data-testid="language-subtitle"]')
  expect(metaSelect.element.value).toBe('ja-JP')
  expect(audioSelect.element.value).toBe('')
  expect(subSelect.element.value).toBe('')

  store.save.mockImplementation(async patch => {
    if (patch.metadataLanguage !== undefined) store.value.metadataLanguage = patch.metadataLanguage
    if (patch.playbackPreferences) Object.assign(store.value.playbackPreferences, patch.playbackPreferences)
  })
  await metaSelect.setValue('fr-FR')
  await flushPromises()
  expect(store.save).toHaveBeenCalledWith({ metadataLanguage: 'fr-FR' })
  expect(store.value.language).toBe('en')

  await audioSelect.setValue('ja-JP')
  await flushPromises()
  expect(store.save).toHaveBeenCalledWith({ playbackPreferences: { audioLanguage: 'ja-JP' } })

  await subSelect.setValue('zh-CN')
  await flushPromises()
  expect(store.save).toHaveBeenCalledWith({ playbackPreferences: { subtitleLanguage: 'zh-CN' } })

  store.value.metadataLanguage = 'zh-TW'
  await flushPromises()
  expect(metaSelect.element.value).toBe('zh-TW')
})
it('shows persistence failure and restores the saved selection', async () => {
  store.save.mockRejectedValue({ code: 'REVISION_CONFLICT', message: '设置已被其他窗口修改', retryable: true })
  const wrapper = mount(LanguagePreferences)
  await wrapper.get('[data-testid="language-metadata"]').setValue('fr-FR')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('其他窗口')
  expect((wrapper.get('[data-testid="language-metadata"]').element as HTMLSelectElement).value).toBe('ja-JP')
})

it('opts into original-language posters separately from the metadata language', async () => {
  const wrapper = mount(LanguagePreferences)
  const toggle = wrapper.get<HTMLInputElement>('input[type="checkbox"]')
  expect(toggle.element.checked).toBe(false)
  await toggle.setValue(true)
  expect(store.save).toHaveBeenCalledWith({ preferOriginalLanguagePosters: true })
  expect(store.value.metadataLanguage).toBe('ja-JP')
  wrapper.unmount()
})
