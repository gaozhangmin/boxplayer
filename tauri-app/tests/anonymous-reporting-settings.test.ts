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
