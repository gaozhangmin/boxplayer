import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import BoxPlayerPro from '@/features/sources/BoxPlayerPro.vue'
import { nativeCall } from '@/platform/native'

vi.mock('@/platform/native', () => ({ isNative: () => false, nativeCall: vi.fn(), asAppError: (error: unknown) => error }))

it('shows the plans and only opens pricing on explicit action', async () => {
  const wrapper = mount(BoxPlayerPro, { attachTo: document.body, global: { plugins: [createPinia()] } })
  const view = new DOMWrapper(document.body)
  try {
    await flushPromises()
    expect(view.findAll('.pro-plans li')).toHaveLength(3)
    expect(view.findAll('.pro-price').map(node => node.text())).toEqual(['$1.40', '$13.30', '$139'])
    expect(view.findAll('del').map(node => node.text())).toEqual(['$2', '$19', '$199'])
    expect(view.get('.all-lifetime').text()).toContain('全平台终身 Pro$139')
    expect(view.get('#limited-platform-title').text()).toBe('指定平台终身 Pro')
    expect(view.get('.free-plan').text()).toContain('免费版 · $0')
    expect(view.find('.pro-alternatives').text()).toContain('Android Pro¥90')
    expect(view.get('.desktop-offer').text()).toContain('Windows、macOS 和 Linux')
    expect(view.get('.desktop-offer b').text()).toBe('¥90')
    expect(nativeCall).not.toHaveBeenCalled()
    await view.get('.desktop-offer button').trigger('click')
    expect(nativeCall).toHaveBeenCalledWith('open_website', { target: 'desktop-pro', attempt: null })
    await flushPromises()
    await view.findAll('button').find(button => button.text() === '前往官网购买')!.trigger('click')
    expect(nativeCall).toHaveBeenCalledWith('open_website', { target: 'pro', attempt: null })
    await flushPromises()
    await view.findAll('button').find(button => button.text() === '账号与已购权益')!.trigger('click')
    expect(wrapper.emitted('account')).toHaveLength(1)
    await view.get('button[aria-label="关闭"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  } finally {
    wrapper.unmount()
  }
})
