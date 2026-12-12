import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { expect, it, vi } from 'vitest'
import { useNativeLogin } from '@/features/files/adapters/nativeLogin'
import { nativeCall } from '@/platform/native'

vi.mock('@/platform/native', async original => ({
  ...await original<typeof import('@/platform/native')>(),
  nativeCall: vi.fn(),
}))

it('reopens the active authorization with the original native request ID', async () => {
  let login!: ReturnType<typeof useNativeLogin>
  vi.mocked(nativeCall).mockImplementation(command =>
    command === 'oauth_login' ? new Promise(() => {}) : Promise.resolve(undefined))
  const wrapper = mount(defineComponent({
    setup() {
      login = useNativeLogin({ provider: 'cloud123' }, () => {})
      return () => h('div')
    },
  }))
  try {
    login.handleModalOpen()
    const requests = vi.mocked(nativeCall).mock.calls
    const requestId = requests[0]?.[1]?.requestId
    expect(requestId).toBeTruthy()
    await login.handleReopenCloud123()
    expect(requests.filter(([command]) => command === 'oauth_login')).toHaveLength(1)
    expect(nativeCall).toHaveBeenCalledWith('oauth_reopen', { requestId })
    login.handleClose()
    await flushPromises()
    expect(nativeCall).toHaveBeenCalledWith('auth_cancel', { requestId })
  } finally {
    wrapper.unmount()
  }
})

it('cancels the previous provider oauth attempt and opens the newly selected provider when switching', async () => {
  let login!: ReturnType<typeof useNativeLogin>
  vi.mocked(nativeCall).mockImplementation(command =>
    command === 'oauth_login' ? new Promise(() => {}) : Promise.resolve(undefined))
  const wrapper = mount(defineComponent({
    setup() {
      login = useNativeLogin({ provider: 'cloud123' }, () => {})
      return () => h('div')
    },
  }))
  try {
    login.handleModalOpen()
    const firstId = vi.mocked(nativeCall).mock.calls.find(([c]) => c === 'oauth_login')?.[1]?.requestId
    expect(firstId).toBeTruthy()
    login.loginProvider.value = 'baidu'
    await flushPromises()
    expect(nativeCall).toHaveBeenCalledWith('auth_cancel', { requestId: firstId })
    const oauthCalls = vi.mocked(nativeCall).mock.calls.filter(([c]) => c === 'oauth_login')
    expect(oauthCalls).toHaveLength(2)
    expect(oauthCalls[1]?.[1]?.providerId).toBe('baidu')
    expect(oauthCalls[1]?.[1]?.requestId).not.toBe(firstId)
  } finally {
    wrapper.unmount()
  }
})
