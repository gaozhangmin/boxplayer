import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import BoxPlayerPro from '@/features/sources/BoxPlayerPro.vue'
import { nativeCall } from '@/platform/native'

vi.mock('@/platform/native', () => ({ nativeCall: vi.fn(), asAppError: (error: unknown) => error }))

it('shows the plans and only opens pricing on explicit action', async () => {
  const wrapper = mount(BoxPlayerPro, { attachTo: document.body, global: { plugins: [createPinia()] } })
  const view = new DOMWrapper(document.body)
  try {
    await flushPromises()
    expect(view.findAll('.pro-plans li')).toHaveLength(3)
    expect(nativeCall).not.toHaveBeenCalled()
    await view.findAll('button').find(button => button.text() === '前往官网查看价格')!.trigger('click')
    expect(nativeCall).toHaveBeenCalledWith('open_website', { target: 'pro' })
    await flushPromises()
    await view.findAll('button').find(button => button.text() === '管理账号')!.trigger('click')
    expect(wrapper.emitted('account')).toHaveLength(1)
    await view.get('button[aria-label="关闭"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  } finally {
    wrapper.unmount()
  }
})
