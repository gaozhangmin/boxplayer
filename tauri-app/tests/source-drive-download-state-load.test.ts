import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { List } from '@arco-design/web-vue'
import TransferWorkspace from '@/features/files/drive/TransferWorkspace.vue'
import type { DownloadRecord } from '@/features/files/drive/nativeTransfers'
import { nativeCall } from '@/platform/native'

vi.mock('@/platform/native', async original => ({
  ...await original<typeof import('@/platform/native')>(),
  nativeCall: vi.fn(),
  isNative: () => true
}))

const task: DownloadRecord = {
  id: 'active', accountId: 'fixture', sourceId: 'fixture', fileId: 'active',
  destination: '/fixture/active.mp4', status: 'running', size: 100, offset: 10
}
let sequence = 0
const transferSnapshot = (downloads: DownloadRecord[]) => ({
  downloads, sequence: ++sequence, uploads: [], config: { revision: 1 }, shutdownAt: null
})
const call = vi.mocked(nativeCall)
const reads = () => call.mock.calls.filter(([name]) => name.startsWith('transfer_snapshot')).length
const mountWorkspace = () => mount(TransferWorkspace, {
  global: {
    plugins: [createPinia()],
    stubs: { IconFont: true, DownDowned: true, DownUploading: true, DownUploaded: true }
  }
})
const unfinished: Array<() => void> = []
const deferredSnapshot = () => {
  let resolve!: (value: ReturnType<typeof transferSnapshot>) => void
  const promise = new Promise<ReturnType<typeof transferSnapshot>>(done => { resolve = done })
  unfinished.push(() => resolve(transferSnapshot([])))
  return { promise, resolve }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  call.mockReset()
})
afterEach(async () => {
  unfinished.splice(0).forEach(finish => finish())
  await flushPromises()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('samples 50 checkpoint changes per second with one read and retains the virtual list across progress updates', async () => {
  const queue = [task, ...Array.from({ length: 4_999 }, (_, index): DownloadRecord => ({
    ...task, id: 'task-' + index, destination: '/fixture/task-' + index + '.mp4',
    offset: 0, status: index < 31 ? 'running' : 'queued'
  }))]
  let current = transferSnapshot(queue)
  call.mockImplementation(async (_name, args) => args?.sequence === current.sequence ? null : current)
  const wrapper = mountWorkspace()
  await flushPromises()
  const pane = wrapper.get('[aria-label="下载中"]')
  const list = wrapper.findAllComponents(List)[0]!
  const initial = list.props('data')!
  expect(initial).toHaveLength(5_000)
  expect(pane.findAll('.fileitem').length).toBeLessThan(5_000)
  expect(pane.get('[data-id="active"] .progress-current').element.getAttribute('style')).toContain('10%')

  await pane.get('.arco-input').setValue('active')
  await pane.get('[data-id="active"] .fileitem').trigger('click')
  const filtered = list.props('data')
  for (let i = 1; i <= 50; i++) {
    current = transferSnapshot(queue.map(entry => entry.status === 'running' ? { ...entry, offset: 10 + i } : entry))
    await vi.advanceTimersByTimeAsync(20)
  }
  await flushPromises()

  expect(reads()).toBe(2)
  expect(list.props('data') === filtered).toBe(true)
  expect(pane.get('.arco-input').element).toHaveProperty('value', 'active')
  expect(pane.get('[data-id="active"] .fileitem').classes()).toEqual(expect.arrayContaining(['selected', 'focus']))
  expect(pane.get('[data-id="active"] .progress-current').element.getAttribute('style')).toContain('60%')
  expect(list.props('loading')).toBe(false)

  await pane.get('.arco-input').setValue('')
  expect(list.props('data')![32]).toBe(initial[32])
  const stillVisible = list.props('data')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(reads()).toBe(5)
  expect(list.props('data') === stillVisible).toBe(true)
})

it('waits for a pre-pause progress read and then samples the committed pause, even after a delayed response', async () => {
  const oldProgress = deferredSnapshot()
  const afterPause = deferredSnapshot()
  let nextRead = false
  let holdPauseRead = true
  let current = transferSnapshot([task])
  call.mockImplementation(async (name, args) => {
    if (name === 'transfer_command') {
      current = transferSnapshot([{ ...task, status: 'paused', offset: 40 }])
      return true
    }
    if (nextRead) {
      nextRead = false
      return oldProgress.promise
    }
    if (holdPauseRead && current.downloads[0]?.status === 'paused') return afterPause.promise
    return args?.sequence === current.sequence ? null : current
  })
  const wrapper = mountWorkspace()
  await flushPromises()
  const pane = wrapper.get('[aria-label="下载中"]')
  const content = () => pane.get('[data-id="active"]')
  const stale = transferSnapshot([{ ...task, offset: 30 }])
  nextRead = true
  await vi.advanceTimersByTimeAsync(1_000)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(reads()).toBe(2)
  const wasLoading = wrapper.findAllComponents(List)[0]!.props('loading')
  await content().get('.fileitem').trigger('click')
  await pane.findAll('button').find(button => button.text() === '暂停')!.trigger('click')
  expect(call).toHaveBeenCalledWith('transfer_command', { command: 'pause', ids: ['active'], all: false })
  oldProgress.resolve(stale)
  await flushPromises()

  expect(reads()).toBe(3)
  expect(content().get('.progress-current').element.getAttribute('style')).toContain('10%')
  holdPauseRead = false
  afterPause.resolve(current)
  await flushPromises()
  expect(content().get('.text-state').text()).toBe('已暂停')
  expect(content().get('.downspeed').text()).toBe('')
  expect(content().get('.progress-current').element.getAttribute('style')).toContain('40%')
  expect(wasLoading).toBe(false)
  await vi.advanceTimersByTimeAsync(2_000)
  expect(content().get('.text-state').text()).toBe('已暂停')
})

it('stops sampling on a hidden tab and reopens with the latest snapshot after an old page read returns', async () => {
  let current = transferSnapshot([task])
  const oldRead = deferredSnapshot()
  call.mockImplementation(async (_name, args) => args?.sequence === current.sequence ? null : current)
  const wrapper = mountWorkspace()
  await flushPromises()

  const menu = (label: string) => wrapper.findAll('.arco-menu-item').find(item => item.text() === label)!
  await menu('已下载').trigger('click')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(reads()).toBe(1)
  current = transferSnapshot([{ ...task, offset: 50 }])
  await menu('下载中').trigger('click')
  await flushPromises()
  expect(wrapper.get('.progress-current').element.getAttribute('style')).toContain('50%')
  expect(reads()).toBe(2)

  call.mockImplementationOnce(() => oldRead.promise)
  await vi.advanceTimersByTimeAsync(1_000)
  const stale = transferSnapshot([{ ...task, offset: 60 }])
  wrapper.unmount()
  await vi.advanceTimersByTimeAsync(3_000)
  expect(reads()).toBe(3)
  current = transferSnapshot([{ ...task, offset: 80, status: 'paused' }])

  const reopened = mountWorkspace()
  await flushPromises()
  expect(reopened.find('[data-id="active"]').exists()).toBe(false)
  oldRead.resolve(stale)
  await flushPromises()
  expect(reads()).toBe(4)
  expect(reopened.get('[data-id="active"] .text-state').text()).toBe('已暂停')
  expect(reopened.get('.progress-current').element.getAttribute('style')).toContain('80%')
})
