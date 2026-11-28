import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createBackgroundIndexQueue, type IndexRoot } from '@/features/netdisk-agent/state/backgroundIndexQueue'

const root: IndexRoot = { key: 'favorite', sourceId: 'source', path: 'root', identity: 'account-v1' }
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('scans only a favorite and its returned children, serially', async () => {
  const seen: string[] = []
  const queue = createBackgroundIndexQueue(async job => { seen.push(job.path); return job.path === 'root' ? ['child'] : [] }, 10, 1000)
  queue.setRoots([root])
  await vi.advanceTimersByTimeAsync(30)
  expect(seen).toEqual(['root', 'child'])
  queue.stop()
})

it('does not let a wide favorite starve another favorite’s child', async () => {
  const seen: string[] = []
  const queue = createBackgroundIndexQueue(async job => {
    seen.push(job.path)
    if (job.path === 'wide') return Array.from({ length: 100 }, (_, i) => `wide-${i}`)
    return job.path === 'small' ? ['small-child'] : []
  }, 10, 1000)
  queue.setRoots([{ ...root, key: 'a', path: 'wide' }, { ...root, key: 'b', path: 'small' }])
  await vi.advanceTimersByTimeAsync(50)
  expect(seen.slice(0, 4)).toEqual(['wide', 'small', 'wide-0', 'small-child'])
  queue.stop()
})

it('revisits a completed small favorite while a large favorite is still scanning', async () => {
  const seen: string[] = []
  const queue = createBackgroundIndexQueue(async job => {
    seen.push(job.path)
    return job.path === 'wide' ? Array.from({ length: 100 }, (_, i) => `wide-${i}`) : []
  }, 10, 100)
  queue.setRoots([{ ...root, key: 'a', path: 'wide' }, { ...root, key: 'b', path: 'small' }])
  await vi.advanceTimersByTimeAsync(160)
  expect(seen.filter(path => path === 'small').length).toBeGreaterThanOrEqual(2)
  expect(seen).not.toContain('wide-99')
  queue.stop()
})

it('invalidates a read when the favorite or account changes', async () => {
  let finish!: () => void
  let committed = false
  const queue = createBackgroundIndexQueue(async (_job, _signal, validate) => {
    await new Promise<void>(resolve => { finish = resolve })
    validate(); committed = true; return []
  }, 10, 1000)
  queue.setRoots([root]); await vi.advanceTimersByTimeAsync(10)
  queue.setRoots([{ ...root, identity: 'account-v2' }]); finish()
  await vi.advanceTimersByTimeAsync(0)
  expect(committed).toBe(false)
  queue.stop()
})

it('waits for an in-flight read before a source can be cleared', async () => {
  let finish!: () => void
  const queue = createBackgroundIndexQueue(async (_job, _signal, validate) => {
    await new Promise<void>(resolve => { finish = resolve }); validate(); return []
  }, 10, 1000)
  queue.setRoots([root]); await vi.advanceTimersByTimeAsync(10)
  let paused = false
  const pending = queue.pauseSource(root.sourceId).then(() => { paused = true })
  await Promise.resolve(); expect(paused).toBe(false)
  finish(); await pending; expect(paused).toBe(true)
  await vi.advanceTimersByTimeAsync(100)
  queue.stop()
})
