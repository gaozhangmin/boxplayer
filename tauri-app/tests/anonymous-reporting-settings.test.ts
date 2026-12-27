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
    // Older native builds may still return history. Never expose it in the UI.
    vi.mocked(nativeCall).mockResolvedValueOnce({
      enabled: true, lastId: 'obsolete-id',
      recentFailures: [{ diagnosticId: 'obsolete-id', occurredAtMs: 1800000000000, httpStatus: 403 }],
    })
    const wrapper = mount(PlaybackDiagnosticSettings, { props: { english } })
    await flushPromises()

    expect(wrapper.text()).toContain(scope)
    expect(wrapper.text()).toContain(excluded)
    expect(wrapper.text()).not.toMatch(/sentry|posthog|obsolete|HTTP 403|诊断编号|diagnostic ID|最近的播放失败|recent playback failures/i)
    expect(wrapper.find('details').exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(1)
    expect(wrapper.get('button').attributes('role')).toBe('switch')
    wrapper.unmount()
  })

  it('renders a single default-on anonymous reporting switch and toggles all telemetry together', async () => {
    const call = vi.mocked(nativeCall)
    call.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'playback_diagnostics_settings') {
        return { enabled: true }
      }
      if (command === 'playback_diagnostics_set_enabled') {
        return { enabled: Boolean(args?.enabled) }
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
    expect(wrapper.findAll('button')).toHaveLength(1)
    wrapper.unmount()
  })
})
