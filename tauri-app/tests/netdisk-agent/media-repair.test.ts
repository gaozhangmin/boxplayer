import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nativeCall } from '@/platform/native'
import { buildMediaRepairDiffPlan, type MediaRepairDeps } from '@/features/netdisk-agent/recipes/mediaRepairRecipe'
import type { VideoItem } from '@/features/library/catalog'

vi.mock('@/platform/native', async importOriginal => ({
  ...await importOriginal<typeof import('@/platform/native')>(),
  nativeCall: vi.fn(),
}))

function entry(fileName: string): VideoItem {
  return {
    id: fileName, sourceId: 'fixture', fileId: fileName, fileName, name: fileName,
    type: 'unmatched', local: true, addedAt: '2026-11-20T00:00:00Z',
    genres: [], size: 100, folderPath: 'repair-fixture',
  }
}

function depsFor(names: string[]): MediaRepairDeps {
  const entries = names.map(entry)
  return {
    getUnmatchedItems: () => entries,
    listFolder: async () => ({
      providerId: 'local', sourceName: 'Synthetic fixture', folderId: 'repair-fixture', totalEntries: entries.length, allNames: entries.map(item => item.fileName), handles: [], childFolderIds: [],
      items: entries.map(item => ({
        sourceId: item.sourceId, providerId: 'local', driveId: item.sourceId,
        fileId: item.fileId, parentId: item.folderPath!, name: item.fileName,
        isDir: false, size: item.size, modified: null, contentHash: null, handleId: `handle:${item.id}`,
      })),
    }),
  }
}

const candidate = { tmdbId: 42, mediaType: 'movie' as const, title: 'Confirmed Movie', year: '2026' }
const input = { runId: 'repair-test', sourceId: 'fixture', folderPath: 'repair-fixture' }

describe('media repair TMDB failure handling', () => {
  beforeEach(() => { vi.mocked(nativeCall).mockReset() })

  it.each(['repair-fixture', ''])('only inspects the exact explicit folder scope %j', async folderPath => {
    const same = { ...entry('Inside.2026.mkv'), folderPath }
    const outside = { ...entry('Outside.2026.mkv'), folderPath: 'another-folder' }
    const unknown = { ...entry('Unknown.2026.mkv'), folderPath: undefined }
    const listFolder = vi.fn().mockResolvedValue({ providerId: 'local', sourceName: 'Fixture', folderId: folderPath, handles: [], items: [] })
    const result = await buildMediaRepairDiffPlan({ ...input, folderPath, deps: {
      getUnmatchedItems: () => [same, outside, unknown], listFolder,
    } })
    expect(result.unmatchedCount).toBe(1)
    expect(listFolder).toHaveBeenCalledTimes(1)
    expect(listFolder).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'fixture', folderId: folderPath }))
    expect(result.actions).toEqual([])
  })

  it('reports default TMDB native search failures as unresolved errors, not no match', async () => {
    vi.mocked(nativeCall).mockRejectedValue({ code: 'NETWORK_ERROR', message: 'TMDB network unavailable' })
    const plan = await buildMediaRepairDiffPlan({ ...input, deps: depsFor(['Broken.2026.mkv']) })
    expect(nativeCall).toHaveBeenCalledWith('catalog_metadata', expect.objectContaining({ kind: 'search' }))
    expect(plan.unresolvedItems).toEqual(['Broken.2026.mkv（TMDB 搜索失败：TMDB network unavailable）'])
    expect(plan.markdownReport).toContain('TMDB 搜索失败')
    expect(plan.markdownReport).not.toContain('TMDB 未命中')
    expect(plan.actions).toEqual([])
    expect(plan.repairedProposals).toEqual([])
  })

  it('keeps confirmed proposals before and after a failed search', async () => {
    const searchTmdb = vi.fn()
      .mockResolvedValueOnce([candidate])
      .mockRejectedValueOnce(new Error('request timed out'))
      .mockResolvedValueOnce([{ ...candidate, tmdbId: 43, title: 'Another Movie' }])
    const plan = await buildMediaRepairDiffPlan({
      ...input, deps: { ...depsFor(['First.2026.mkv', 'Broken.2026.mkv', 'Last.2026.mkv']), searchTmdb },
    })
    expect(plan.repairedProposals.map(p => p.proposedName)).toEqual(['Confirmed Movie (2026).mkv', 'Another Movie (2026).mkv'])
    expect(plan.actions).toHaveLength(2)
    expect(plan.displayItems).toHaveLength(2)
    expect(plan.unresolvedItems).toEqual(['Broken.2026.mkv（TMDB 搜索失败：request timed out）'])
  })

  it('does not cache a failed search as an empty match for a later item with the same key', async () => {
    const searchTmdb = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([candidate])
    const plan = await buildMediaRepairDiffPlan({
      ...input, deps: { ...depsFor(['Same.2026.mkv', 'Same.2026.mp4']), searchTmdb },
    })
    expect(searchTmdb).toHaveBeenCalledTimes(2)
    expect(searchTmdb.mock.calls[0]).toEqual(searchTmdb.mock.calls[1])
    expect(plan.actions).toHaveLength(1)
    expect(plan.repairedProposals[0]?.proposedName).toBe('Confirmed Movie (2026).mp4')
    expect(plan.unresolvedItems[0]).toContain('TMDB 搜索失败：offline')
  })

  it('preserves genuine empty-search semantics and caches a successful empty response', async () => {
    vi.mocked(nativeCall).mockResolvedValue({ data: { results: [] } })
    const plan = await buildMediaRepairDiffPlan({ ...input, deps: depsFor(['Missing.2026.mkv', 'Missing.2026.mp4']) })
    expect(nativeCall).toHaveBeenCalledTimes(1)
    expect(plan.unresolvedItems).toHaveLength(2)
    expect(plan.unresolvedItems.every(note => note.includes('TMDB 未命中'))).toBe(true)
    expect(plan.actions).toEqual([])
  })

  it('repairs Inception from the actual movies/tv search contract', async () => {
    vi.mocked(nativeCall).mockResolvedValue({ code: 0, movies: [{ id: 27205, title: '盗梦空间', release_date: '2010-07-16' }], tv: [], msg: '' })
    const plan = await buildMediaRepairDiffPlan({ ...input, deps: depsFor(['Inception.2010.mp4']) })
    expect(nativeCall).toHaveBeenCalledWith('catalog_metadata', expect.objectContaining({ query: 'Inception', year: '2010' }))
    expect(plan.repairedProposals[0]).toMatchObject({ proposedName: '盗梦空间 (2010).mp4', tmdbMatch: { tmdbId: 27205, mediaType: 'movie' } })
    expect(plan.actions).toHaveLength(1)
    expect(plan.unresolvedItems).toEqual([])
  })

  it('uses the live cloud filename after catalog metadata lags an Undo', async () => {
    const deps = depsFor(['Stale.2016.mkv'])
    const originalList = deps.listFolder!
    const searchTmdb = vi.fn().mockResolvedValue([{ tmdbId: 13930, mediaType: 'movie', title: '鸟！鸟！鸟！', year: '2000' }])
    deps.listFolder = async input => {
      const listing = await originalList(input)
      return { ...listing, items: listing.items.map(item => ({ ...item, name: 'For.The.Birds.2000.mkv' })) }
    }
    const plan = await buildMediaRepairDiffPlan({ ...input, deps: { ...deps, searchTmdb } })
    expect(searchTmdb).toHaveBeenCalledWith('For The Birds', '2000')
    expect(plan.repairedProposals[0]).toMatchObject({ beforeName: 'For.The.Birds.2000.mkv', proposedName: '鸟！鸟！鸟！ (2000).mkv' })
  })

  it('refuses a wrong-year or wrong-media-type search result', async () => {
    const plan = await buildMediaRepairDiffPlan({ ...input, deps: {
      ...depsFor(['For.The.Birds.2000.mkv']),
      searchTmdb: async () => [
        { tmdbId: 153518, mediaType: 'movie', title: '愤怒的小鸟', year: '2016' },
        { tmdbId: 42, mediaType: 'tv', title: 'Other series', year: '2000' },
      ],
    } })
    expect(plan.actions).toEqual([])
    expect(plan.repairedProposals).toEqual([])
    expect(plan.unresolvedItems).toHaveLength(1)
  })

  it('uses an explicit TV type from the split response without requiring a date', async () => {
    vi.mocked(nativeCall).mockResolvedValue({ code: 0, movies: [], tv: [{ id: 42, name: 'Fixture series' }] })
    const plan = await buildMediaRepairDiffPlan({ ...input, deps: depsFor(['Fixture.S01E02.mp4']) })
    expect(plan.repairedProposals[0]).toMatchObject({ proposedName: 'Fixture series - S01E02.mp4', tmdbMatch: { mediaType: 'tv' } })
  })

  it('strips SxxExx and episode title before searching TMDB and keeps TV matches when >=5 movies also match', async () => {
    vi.mocked(nativeCall).mockResolvedValue({
      code: 0,
      movies: [1, 2, 3, 4, 5, 6].map(id => ({ id, title: `Fallout Movie ${id}`, release_date: '2018-01-01' })),
      tv: [{ id: 106379, name: '辐射', first_air_date: '2024-04-10' }],
    })
    const plan = await buildMediaRepairDiffPlan({
      ...input,
      deps: depsFor(['Fallout.S01E01.The.End.1080p.AMZN.WEB-DL.mkv']),
    })
    expect(vi.mocked(nativeCall)).toHaveBeenCalledWith('catalog_metadata', expect.objectContaining({ kind: 'search', query: 'Fallout' }))
    expect(plan.repairedProposals[0]).toMatchObject({
      beforeName: 'Fallout.S01E01.The.End.1080p.AMZN.WEB-DL.mkv',
      proposedName: '辐射 (2024) - S01E01.mkv',
      tmdbMatch: { tmdbId: 106379, mediaType: 'tv' },
    })
  })

  it.each([
    [{ code: 503, movies: [], tv: [] }, 'TMDB 搜索业务失败'],
    [{ unexpected: [] }, 'TMDB 搜索响应格式无效'],
  ])('keeps business/format errors distinct from no match: %j', async (response, message) => {
    vi.mocked(nativeCall).mockResolvedValue(response)
    const plan = await buildMediaRepairDiffPlan({ ...input, deps: depsFor(['Fixture.2026.mp4']) })
    expect(plan.unresolvedItems[0]).toContain(message)
    expect(plan.unresolvedItems[0]).not.toContain('TMDB 未命中')
    expect(plan.actions).toEqual([])
  })

  it('propagates cancellation during TMDB search instead of returning an unresolved result', async () => {
    const controller = new AbortController()
    await expect(buildMediaRepairDiffPlan({
      ...input, signal: controller.signal,
      deps: {
        ...depsFor(['Cancelled.2026.mkv']),
        searchTmdb: async () => { controller.abort(); throw controller.signal.reason },
      },
    })).rejects.toMatchObject({ name: 'AbortError' })
  })
})
