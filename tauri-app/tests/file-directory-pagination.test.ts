import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import Directory from '@/features/files/TauriDirectoryController.vue'
import FilesFolderToolbar from '@/features/files/electron/FilesFolderToolbar.vue'
import MediaPanRight from '@/features/files/electron/MediaPanRight.vue'
import type { Account, SourceEntry, SourcePage } from '@/features/sources/contracts'
import { useFileSourcesStore } from '@/stores/fileSources'

const { list, search } = vi.hoisted(() => ({
  list: vi.fn<(account: Account, parent: string, cursor?: string, signal?: AbortSignal) => Promise<SourcePage>>(),
  search: vi.fn<(account: Account, query: string, cursor?: string, signal?: AbortSignal) => Promise<SourcePage>>(),
}))

vi.mock('@/features/sources/drivers', async original => ({
  ...await original<typeof import('@/features/sources/drivers')>(),
  driver: () => ({ list, search }),
}))

const account: Account = {
  id: 'fixture', name: 'Fixture', providerId: 'box', baseUrl: 'https://fixture.test',
  userId: 'viewer', authOrigins: [],
}
const source = { id: account.id, sourceId: account.id, title: account.name, kind: 'drive' } as const
const file = (id: string, isDirectory = false): SourceEntry => ({
  id, name: id, isDirectory, size: 1, playable: false,
})

it.each(['success', 'failure'])('keeps loaded rows, retries and ignores obsolete page %s after entering a child', async (outcome) => {
  vi.stubGlobal('localStorage', { getItem: () => 'list' })
  let rejectPage: ((reason: Error) => void) | undefined
  let finishObsoletePage: (() => void) | undefined
  list.mockImplementation(async (_account, parent, cursor) => {
    if (parent) return { entries: [file('Nested.txt')] }
    if (!cursor) return { entries: [file('Child', true), file('First.txt')], nextCursor: 'second' }
    if (cursor === 'second') {
      if (!rejectPage) return new Promise((_resolve, reject) => { rejectPage = reject })
      return { entries: [file('Second.txt')], nextCursor: 'third' }
    }
    if (!finishObsoletePage) return new Promise((resolve, reject) => {
      finishObsoletePage = outcome === 'success'
        ? () => resolve({ entries: [file('Obsolete.txt')], nextCursor: 'obsolete' })
        : () => reject(new Error('Obsolete page failure'))
    })
    return { entries: [file('Third.txt')] }
  })

  const pinia = createPinia()
  useFileSourcesStore(pinia).accounts = [account]
  const wrapper = mount(Directory, {
    props: { source },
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
    finishObsoletePage!()
    await flushPromises()
    expect(wrapper.find('[aria-label="Nested.txt"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Obsolete.txt"]').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('.directory-pagination').exists()).toBe(false)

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
    disposePinia(pinia)
    vi.unstubAllGlobals()
  }
})

it('continues a filtered grid through an empty page and re-sorts loaded pages across view changes', async () => {
  const firstPage = Array.from({ length: 200 }, (_, index) => file(`Document ${index + 1}.txt`))
  let resolvePageTwo!: (page: SourcePage) => void
  list
    .mockResolvedValueOnce({ entries: firstPage, nextCursor: 'second' })
    .mockImplementationOnce(() => new Promise(resolve => { resolvePageTwo = resolve }))
    .mockResolvedValueOnce({ entries: [file('Clip 10.mp4'), file('Clip 3.mp4')] })

  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
  })
  const pinia = createPinia()
  const sources = useFileSourcesStore(pinia)
  sources.accounts = [account]
  const wrapper = mount(Directory, { props: { source }, global: { plugins: [pinia] } })
  const toolbar = wrapper.getComponent(FilesFolderToolbar)
  const browser = () => wrapper.getComponent(MediaPanRight)
  const names = () => browser().props('files').map(entry => entry.name)
  const next = () => wrapper.get<HTMLButtonElement>('.directory-pagination button')
  const switchView = () => toolbar.get('.round-button:not(.more-button)').trigger('click')

  try {
    await flushPromises()
    expect(browser().props('browseMode')).toBe('grid')
    expect(names()).toHaveLength(200)
    toolbar.vm.$emit('filter', 'video')
    await flushPromises()
    expect(wrapper.findComponent(MediaPanRight).exists()).toBe(false)
    await next().trigger('click')
    expect(next().attributes('aria-disabled')).toBe('true')
    expect(wrapper.find('.media-empty-folder').exists()).toBe(false)

    toolbar.vm.$emit('direction')
    await switchView()
    resolvePageTwo({ entries: [file('Clip 2.mp4'), file('Clip 20.mp4'), file('Subfolder', true)], nextCursor: 'third' })
    await flushPromises()
    expect(browser().props('browseMode')).toBe('list')
    expect(names()).toEqual(['Subfolder', 'Clip 20.mp4', 'Clip 2.mp4'])

    await switchView()
    expect(browser().props('browseMode')).toBe('grid')
    await next().trigger('click')
    await flushPromises()
    expect(names()).toEqual(['Subfolder', 'Clip 20.mp4', 'Clip 10.mp4', 'Clip 3.mp4', 'Clip 2.mp4'])
    expect(wrapper.find('.directory-pagination').exists()).toBe(false)

    toolbar.vm.$emit('filter', 'all')
    await flushPromises()
    expect(names()).toHaveLength(205)
    expect(names().slice(0, 3)).toEqual(['Subfolder', 'Document 200.txt', 'Document 199.txt'])
    expect(list.mock.calls.map(([, parent, cursor]) => [parent, cursor])).toEqual([['', undefined], ['', 'second'], ['', 'third']])
  } finally {
    wrapper.unmount()
    disposePinia(pinia)
    vi.unstubAllGlobals()
  }
})

it('paginates remote search results with deduplication and rejects stalled cursors', async () => {
  search.mockReset()
  search
    .mockResolvedValueOnce({ entries: [file('Hit 1.mkv')], nextCursor: 'search-2' })
    .mockRejectedValueOnce(new Error('Search page 2 dropped'))
    .mockResolvedValueOnce({ entries: [file('Hit 1.mkv'), file('Hit 2.mkv')], nextCursor: 'search-3' })
    .mockResolvedValueOnce({ entries: [file('Hit 3.mkv')], nextCursor: 'search-3' })
  const pinia = createPinia()
  useFileSourcesStore(pinia).accounts = [account]
  const wrapper = mount(Directory, {
    props: { source, searchQuery: 'Hit', searchRevision: 1 },
    global: { plugins: [pinia] },
  })
  try {
    await flushPromises()
    const pager = () => wrapper.get<HTMLButtonElement>('.directory-pagination button')
    await pager().trigger('click')
    await flushPromises()
    expect(wrapper.get('.directory-pagination [role="alert"]').text()).toContain('Search page 2 dropped')
    await pager().trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[aria-label="Hit 1.mkv"]')).toHaveLength(1)
    expect(wrapper.find('[aria-label="Hit 2.mkv"]').exists()).toBe(true)
    await pager().trigger('click')
    await flushPromises()
    expect(search.mock.calls.map(([, query, cursor]) => [query, cursor])).toEqual([
      ['Hit', undefined], ['Hit', 'search-2'], ['Hit', 'search-2'], ['Hit', 'search-3'],
    ])
    expect(wrapper.get('.directory-pagination [role="alert"]').text()).toContain('来源分页游标未推进')
    expect(wrapper.find('[aria-label="Hit 3.mkv"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
    disposePinia(pinia)
  }
})
