import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import Directory from '@/features/files/TauriDirectoryController.vue'
import type { Account, SourcePage } from '@/features/sources/contracts'
import { useFileSourcesStore } from '@/stores/fileSources'

const { list, search } = vi.hoisted(() => ({
  list: vi.fn<(account: Account, path: string, cursor?: string, signal?: AbortSignal) => Promise<SourcePage>>(),
  search: vi.fn<(account: Account, query: string, cursor?: string, signal?: AbortSignal) => Promise<SourcePage>>(),
}))

vi.mock('@/features/sources/drivers', async original => ({
  ...await original<typeof import('@/features/sources/drivers')>(),
  driver: () => ({ list, search }),
}))

const account: Account = {
  id: 'fixture', name: 'Fixture', providerId: 'jellyfin', baseUrl: 'http://fixture.test',
  userId: 'viewer', authOrigins: [],
}

const page = (name: string): SourcePage => ({
  entries: [{ id: name, name, isDirectory: false, size: 1, playable: false }],
})

it('cancels replaced queries and endpoint changes while keeping retries scoped to the active query', async () => {
  list.mockResolvedValue(page('Root'))
  search
    .mockImplementationOnce(() => new Promise<SourcePage>(() => {}))
    .mockImplementationOnce(() => new Promise<SourcePage>(() => {}))
    .mockRejectedValueOnce(new Error('Fixture unavailable'))
    .mockResolvedValueOnce(page('Recovered'))
  const pinia = createPinia()
  const sources = useFileSourcesStore(pinia)
  sources.accounts = [account]
  const wrapper = mount(Directory, {
    props: { source: { id: 'fixture', sourceId: account.id, title: 'Fixture', kind: 'drive' } },
    global: { plugins: [pinia] },
  })
  try {
    await flushPromises()
    await wrapper.setProps({ searchQuery: 'obsolete' })
    const obsolete = search.mock.calls[0]![3]
    expect(obsolete?.aborted).toBe(false)

    await wrapper.setProps({ searchQuery: 'current' })
    const current = search.mock.calls[1]![3]
    expect(obsolete?.aborted).toBe(true)
    expect(current?.aborted).toBe(false)

    const replacement = { ...account, baseUrl: 'http://replacement.test' }
    sources.accounts = [replacement]
    await flushPromises()
    expect(current?.aborted).toBe(true)
    expect(search).toHaveBeenLastCalledWith(replacement, 'current', undefined, expect.any(AbortSignal))
    expect(wrapper.get('[role="alert"]').text()).toContain('Fixture unavailable')

    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(search).toHaveBeenLastCalledWith(replacement, 'current', undefined, expect.any(AbortSignal))
    expect(wrapper.find('[aria-label="Recovered"]').exists()).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})
