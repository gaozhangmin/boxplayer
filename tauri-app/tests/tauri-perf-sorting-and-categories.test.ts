import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { sortedFiles } from '@/features/files/preferences'
import { OrderDir } from '@/features/files/electron/filenameorder'
import { filterLibraryCategory, libraryCategoryGroups, libraryMovieSeries } from '@/features/library/electron/unifiedLibraryCategories'
import { useMediaBrowseOrder } from '@/features/library/useMediaBrowseOrder'
import type { MediaBrowseSort } from '@/features/library/mediaBrowseSort'
import type { MediaBrowseOrderMessage } from '@/features/library/mediaBrowseOrder.worker'
import type { MediaLibraryItem } from '@/features/files/electron/mediaTypes'

class ReusableBrowseWorker {
  static instances: ReusableBrowseWorker[] = []
  messages: MediaBrowseOrderMessage[] = []
  onmessage?: (event: { data: Uint32Array }) => void
  onerror?: () => void
  terminate = vi.fn()

  constructor() { ReusableBrowseWorker.instances.push(this) }

  postMessage(message: MediaBrowseOrderMessage) { this.messages.push(message) }

  complete() {
    const latest = this.messages.at(-1)!
    this.onmessage?.({ data: Uint32Array.from(latest.keys, (_, index) => index).reverse() })
  }
}

afterEach(() => {
  ReusableBrowseWorker.instances = []
  vi.unstubAllGlobals()
})

it('preserves han-number natural order and name tie-breakers for file directory sorts', () => {
  const rows = [
    { name: '第三集.mkv', isDirectory: false, size: 100, modified: 2000 },
    { name: '第一集.mkv', isDirectory: false, size: 100, modified: 2000 },
    { name: '第二集.mkv', isDirectory: false, size: 100, modified: 2000 },
    { name: 'Folder B', isDirectory: true, size: 0, modified: 1000 },
    { name: 'Folder A', isDirectory: true, size: 0, modified: 1000 },
    { name: 'NoDate.mkv', isDirectory: false, size: 50 },
  ]
  expect(sortedFiles(rows, 'name', false).map(r => r.name)).toEqual([
    'Folder A', 'Folder B', 'NoDate.mkv', '第一集.mkv', '第二集.mkv', '第三集.mkv',
  ])
  expect(sortedFiles(rows, 'modified', true).map(r => r.name)).toEqual([
    'Folder A', 'Folder B', '第一集.mkv', '第二集.mkv', '第三集.mkv', 'NoDate.mkv',
  ])
  const models = rows.map(r => ({ name: r.name, isDir: r.isDirectory, size: r.size, time: r.modified || 0 }))
  expect(OrderDir('size', 'desc', models).map(r => r.name)).toEqual([
    'Folder B', 'Folder A', '第三集.mkv', '第二集.mkv', '第一集.mkv', 'NoDate.mkv',
  ])
})

it('sorts recent items with invalid dates last and selects exact top-30 ratings and newest years', () => {
  const items = Array.from({ length: 120 }, (_, i) => ({
    id: `m-${i}`,
    type: 'movie',
    name: `Movie ${i}`,
    genres: ['Action'],
    year: String(1950 + (i % 75)),
    releaseDate: `${1950 + (i % 75)}-06-15`,
    addedAt: i === 0 ? '' : i === 1 ? 'not-a-date' : new Date(1_700_000_000_000 + i * 86_400_000).toISOString(),
    rating: Number(((i % 10) + (i / 1000)).toFixed(3)),
    driveFiles: [{ id: `f-${i}`, name: `m-${i}.mkv`, size: 100, sourceId: 's1' }],
    collectionId: i < 5 ? 99 : undefined,
    collectionName: i < 5 ? 'Saga' : undefined,
  })) as unknown as MediaLibraryItem[]

  const recent = filterLibraryCategory(items, 'recent', () => false)
  expect(recent[0]!.id).toBe('m-119')
  expect(recent.slice(-2).map(item => item.id)).toEqual(['m-0', 'm-1'])

  const yearGroups = libraryCategoryGroups(items, 'years')
  expect(yearGroups[0]!.members).toHaveLength(30)
  expect(yearGroups[0]!.members[0]!.year).toBe('2024')

  const ratingGroups = libraryCategoryGroups(items, 'ratings')
  expect(ratingGroups[0]!.members).toHaveLength(30)
  expect(ratingGroups[0]!.members[0]!.rating).toBeGreaterThanOrEqual(ratingGroups[0]!.members[29]!.rating!)

  const series = libraryMovieSeries([...items.slice(0, 5), items[0]!])
  expect(series).toHaveLength(1)
  expect(series[0]!.members).toHaveLength(5)
})

it('reuses an idle browse-order worker across sort toggles and disposes it on scope stop', async () => {
  vi.stubGlobal('Worker', ReusableBrowseWorker)
  const items = shallowRef(Array.from({ length: 4_000 }, (_, i) => ({ title: `Item ${i}` })))
  const sort = ref<MediaBrowseSort>('title')
  const scope = effectScope()
  const sorted = scope.run(() => useMediaBrowseOrder(
    () => ({ items: items.value, sort: sort.value, preserve: false }),
    item => item,
  ))!
  try {
    expect(ReusableBrowseWorker.instances).toHaveLength(1)
    const worker = ReusableBrowseWorker.instances[0]!
    worker.complete()
    expect(sorted.value?.[0]).toBe(items.value[3_999])
    expect(worker.terminate).not.toHaveBeenCalled()

    // Idle sort toggle reuses the warm worker without creating a new one
    sort.value = 'addedAt'
    await nextTick()
    expect(ReusableBrowseWorker.instances).toHaveLength(1)
    expect(worker.messages).toHaveLength(2)
    expect(worker.terminate).not.toHaveBeenCalled()

    // Changing sort while previous sort is still in-flight preempts and replaces the worker
    sort.value = 'premiereDate'
    await nextTick()
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(ReusableBrowseWorker.instances).toHaveLength(2)
    const replacement = ReusableBrowseWorker.instances[1]!
    replacement.complete()
    expect(replacement.terminate).not.toHaveBeenCalled()
  } finally {
    scope.stop()
  }
  expect(ReusableBrowseWorker.instances[1]!.terminate).toHaveBeenCalledOnce()
})
