import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PlaybackDiagnosticSettings from '@/features/settings/PlaybackDiagnosticSettings.vue'
import { nativeCall } from '@/platform/native'

vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/platform/native', () => ({
  isNative: () => true,
  nativeCall: vi.fn(),
  asAppError: (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
}))

describe('PlaybackDiagnosticSettings unified anonymous reporting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    { english: false, scope: '播放和网络诊断信息及基本使用统计', excluded: '片名、完整播放地址或账号凭据' },
    { english: true, scope: 'playback and network diagnostics and basic usage statistics', excluded: 'media titles, full playback URLs, and account credentials' },
  ])('explains anonymous reporting without vendor names (english=$english)', async ({ english, scope, excluded }) => {
    vi.mocked(nativeCall).mockResolvedValueOnce({ enabled: true, lastId: null })
    const wrapper = mount(PlaybackDiagnosticSettings, { props: { english } })
    await flushPromises()

    expect(wrapper.text()).toContain(scope)
    expect(wrapper.text()).toContain(excluded)
    expect(wrapper.text()).not.toMatch(/sentry|posthog/i)
    wrapper.unmount()
  })

  it('renders a single default-on anonymous reporting switch and toggles all telemetry together', async () => {
    const call = vi.mocked(nativeCall)
    call.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'playback_diagnostics_settings') {
        return { enabled: true, lastId: 'diag-123' }
      }
      if (command === 'playback_diagnostics_set_enabled') {
        return { enabled: Boolean(args?.enabled), lastId: args?.enabled ? 'diag-123' : null }
      }
      return ''
    })

    const wrapper = mount(PlaybackDiagnosticSettings, { props: { english: false } })
    await flushPromises()

    const switches = wrapper.findAll('[role="switch"]')
    expect(switches).toHaveLength(1)
    expect(wrapper.find('[data-testid="anonymous-reporting-switch"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.text()).toContain('匿名数据上报')
    expect(wrapper.text()).not.toContain('共享使用分析')
    expect(wrapper.text()).not.toContain('自动发送播放诊断')

    await wrapper.get('[data-testid="anonymous-reporting-switch"]').trigger('click')
    await flushPromises()

    expect(call).toHaveBeenCalledWith('playback_diagnostics_set_enabled', { enabled: false })
    expect(wrapper.find('[data-testid="anonymous-reporting-switch"]').attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).not.toContain('最近的诊断编号')
  })
})

it('shows only bounded playback summaries and clears the list on opt-out', async () => {
  const id = '96f76bf0-31c4-4842-92e6-ca87b59ba00e'
  vi.mocked(nativeCall).mockImplementation(async command => command === 'playback_diagnostics_settings'
    ? { enabled: true, lastId: id, recentFailures: [{ diagnosticId: id, playbackSessionId: 'private-session',
        occurredAtMs: 1800000000000, failureStep: 'hls_key', httpStatus: 403, mpvError: -13 }] }
    : { enabled: false, lastId: null, recentFailures: [] })
  const wrapper = mount(PlaybackDiagnosticSettings, { props: { english: false } })
  await flushPromises()
  expect(wrapper.get('details').text()).toContain('HTTP 403')
  expect(wrapper.get('details').text()).toContain(id.slice(0, 8))
  expect(wrapper.text()).not.toContain('private-session')
  await wrapper.get('[data-testid="anonymous-reporting-switch"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('details').exists()).toBe(false)
  wrapper.unmount()
})
