import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import Directory from '@/features/files/TauriDirectoryController.vue'
import type { Account, SourceEntry, SourcePage } from '@/features/sources/contracts'
import { useFileSourcesStore } from '@/stores/fileSources'

const list = vi.hoisted(() => vi.fn<(account: Account, parent: string, cursor?: string, signal?: AbortSignal) => Promise<SourcePage>>())

vi.mock('@/features/sources/drivers', async original => ({
  ...await original<typeof import('@/features/sources/drivers')>(),
  driver: () => ({ list }),
}))

it('keeps loaded rows during pagination, retries the same cursor and restores the parent snapshot', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'list' })
  const account: Account = {
    id: 'fixture', name: 'Fixture', providerId: 'box', baseUrl: 'https://fixture.test',
    userId: 'viewer', authOrigins: [],
  }
  const file = (id: string, isDirectory = false): SourceEntry => ({
    id, name: id, isDirectory, size: 1, playable: false,
  })
  let rejectPage: ((reason: Error) => void) | undefined
  let resolveObsoletePage: ((page: SourcePage) => void) | undefined
  list.mockImplementation(async (_account, parent, cursor) => {
    if (parent) return { entries: [file('Nested.txt')] }
    if (!cursor) return { entries: [file('Child', true), file('First.txt')], nextCursor: 'second' }
    if (cursor === 'second') {
      if (!rejectPage) return new Promise((_resolve, reject) => { rejectPage = reject })
      return { entries: [file('Second.txt')], nextCursor: 'third' }
    }
    if (!resolveObsoletePage) return new Promise(resolve => { resolveObsoletePage = resolve })
    return { entries: [file('Third.txt')] }
  })

  const pinia = createPinia()
  useFileSourcesStore(pinia).accounts = [account]
  const wrapper = mount(Directory, {
    props: { source: { id: account.id, sourceId: account.id, title: account.name, kind: 'drive' } },
    global: { plugins: [pinia] },
  })
  const next = () => wrapper.get<HTMLButtonElement>('.directory-pagination button')
  const first = () => wrapper.get('[aria-label="First.txt"]').element
  try {
    await flushPromises()
    const firstRow = first()
    await next().trigger('click')
    expect(next().attributes('aria-disabled')).toBe('true')
    expect(first()).toBe(firstRow)
    await next().trigger('click')
    expect(list).toHaveBeenCalledTimes(2)
    rejectPage!(new Error('Temporary fixture failure'))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Temporary fixture failure')
    expect(first()).toBe(firstRow)

    await next().trigger('click')
    await flushPromises()
    expect(list.mock.calls.slice(1).map(([, parent, cursor]) => [parent, cursor])).toEqual([['', 'second'], ['', 'second']])
    expect(first()).toBe(firstRow)
    expect(wrapper.find('[aria-label="Second.txt"]').exists()).toBe(true)

    await next().trigger('click')
    const obsolete = list.mock.calls[3]![3]
    await wrapper.get('[aria-label="Child"]').trigger('click')
    await flushPromises()
    expect(obsolete?.aborted).toBe(true)
    resolveObsoletePage!({ entries: [file('Obsolete.txt')] })
    await flushPromises()
    expect(wrapper.find('[aria-label="Nested.txt"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Obsolete.txt"]').exists()).toBe(false)

    wrapper.vm.goBack()
    await flushPromises()
    expect(wrapper.find('[aria-label="Second.txt"]').exists()).toBe(true)
    expect(list).toHaveBeenCalledTimes(5)
    await next().trigger('click')
    await flushPromises()
    expect(list).toHaveBeenLastCalledWith(account, '', 'third', expect.any(AbortSignal))
    expect(wrapper.find('[aria-label="Third.txt"]').exists()).toBe(true)
    expect(wrapper.find('.directory-pagination').exists()).toBe(false)
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})
