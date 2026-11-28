import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import type { Account } from '@/features/sources/contracts'
import type { IndexEntryInput } from '@/features/netdisk-agent/types'

const fixture = vi.hoisted(() => ({
  accounts: [] as Account[],
  locals: [] as { id: string; name: string }[],
  stored: ['old-snapshot'] as string[],
  failCommit: false,
}))
vi.mock('@/stores/fileSources', () => ({ useFileSourcesStore: () => ({ accounts: fixture.accounts, snapshot: { localFolders: fixture.locals } }) }))
vi.mock('@/features/sources/transport', async original => ({ ...await original<typeof import('@/features/sources/transport')>(), json: vi.fn(), request: vi.fn() }))
vi.mock('@/platform/native', async original => ({ ...await original<typeof import('@/platform/native')>(), isNative: () => true, nativeCall: vi.fn(), localList: vi.fn() }))
import { json, request } from '@/features/sources/transport'
import { localList, nativeCall } from '@/platform/native'
// The real driver registry, Ali marker parsing and Quark cursor/total validators run.
import { listAndIssueHandles, queryMultiDriveSpace } from '@/features/netdisk-agent/tools/readTools'
import { clearSourceIndexBarrier } from '@/features/netdisk-agent/tools/indexSourceBarrier'
const account: Account = { id: 'native-account', providerId: 'alipan-open', name: 'Fixture', baseUrl: 'https://openapi.alipan.com', authOrigins: [] }
const location = JSON.stringify({ driveId: 'backup-drive', fileId: 'parent-folder' })
const input = { runId: 'fixture-run', sourceId: account.id, folderId: location }
const rows = (start: number, count: number) => Array.from({ length: count }, (_, n) => ({ file_id: `file-${start + n}`, name: `Video-${start + n}.mkv`, type: 'file', size: n + 1 }))
const replacements = () => vi.mocked(nativeCall).mock.calls.filter(([command]) => command === 'agent_index_replace_folder')
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('crypto', webcrypto)
  fixture.accounts = [account]; fixture.locals = []; fixture.stored = ['old-snapshot']; fixture.failCommit = false
  vi.mocked(nativeCall).mockImplementation(async (command, args: any) => {
    if (command === 'agent_issue_handles') return args.items.map((item: IndexEntryInput, n: number) => ({ ...item, handleId: `handle-${n}`, runId: args.runId }))
    if (command === 'agent_index_replace_folder') {
      if (fixture.failCommit) throw new Error('fixture index transaction failed')
      fixture.stored = args.entries.map((entry: IndexEntryInput) => entry.fileId)
      return args.entries.length
    }
    throw new Error(`Unexpected native command ${command}`)
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('complete directory snapshots through actual source drivers', () => {
  it('indexes without issuing run-scoped handles for background work', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 2), next_marker: '' })
    const result = await listAndIssueHandles({ ...input, runId: '', indexOnly: true })
    expect(result.handles).toEqual([])
    expect(vi.mocked(nativeCall).mock.calls.some(([command]) => command === 'agent_issue_handles')).toBe(false)
    expect(replacements()).toHaveLength(1)
  })
  it('preserves the old snapshot if background authorization changes while reading', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 2), next_marker: '' })
    let checks = 0
    await expect(listAndIssueHandles({ ...input, runId: '', indexOnly: true, validateScope: () => { if (++checks > 1) throw Error('scope changed') } })).rejects.toThrow('scope changed')
    expect(replacements()).toHaveLength(0)
    expect(fixture.stored).toEqual(['old-snapshot'])
  })
  it('does not let an older delayed read overwrite a newer snapshot', async () => {
    let finishOld!: (value: unknown) => void
    vi.mocked(json).mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve }))
      .mockResolvedValueOnce({ items: rows(10, 1), next_marker: '' })
    const old = listAndIssueHandles({ ...input, indexOnly: true })
    await vi.waitFor(() => expect(finishOld).toBeTypeOf('function'))
    await listAndIssueHandles({ ...input, indexOnly: true })
    finishOld({ items: rows(0, 1), next_marker: '' })
    await old
    expect(replacements()).toHaveLength(1)
    expect(fixture.stored).toEqual(['file-10'])
  })
  it('does not repopulate a source after clearing while an active directory read is delayed', async () => {
    let finish!: (value: unknown) => void
    vi.mocked(json).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = listAndIssueHandles({ ...input, indexOnly: true })
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    await clearSourceIndexBarrier(account.id, async () => { fixture.stored = [] })
    finish({ items: rows(0, 1), next_marker: '' })
    await pending
    expect(replacements()).toHaveLength(0)
    expect(fixture.stored).toEqual([])
  })
  it('distinguishes a failed capacity request from an unintegrated provider', async () => {
    fixture.accounts = [
      { ...account, id: 'cloud', providerId: 'quark' },
      { ...account, id: 'unintegrated', providerId: 'webdav' },
    ]
    vi.mocked(nativeCall).mockRejectedValueOnce(new Error('HTTP 429'))
    const results = await queryMultiDriveSpace()
    expect(results[0]).toMatchObject({ supported: true, status: 'query_failed', note: '查询失败：HTTP 429' })
    expect(results[0]).not.toHaveProperty('freeBytes')
    expect(results[1]).toMatchObject({ supported: false, status: 'unsupported' })
  })
  it('normalizes a persisted source-manager root sentinel for 123', async () => {
    fixture.accounts = [{ ...account, providerId: '123' }]
    vi.mocked(json).mockResolvedValueOnce({ code: 0, data: { fileList: [], lastFileId: -1 } })
    const result = await listAndIssueHandles({ ...input, folderId: 'backup_root' })
    expect(result.folderId).toBe('0')
    expect(new URL(vi.mocked(json).mock.calls[0]![2]).searchParams.get('parentFileId')).toBe('0')
  })
  it.each(['google', 'onedrive'] as const)('uses the native %s root when the requested folder is empty', async providerId => {
    fixture.accounts = [{ ...account, providerId }]
    vi.mocked(json).mockResolvedValueOnce(providerId === 'google' ? { files: [] } : { value: [] })
    const result = await listAndIssueHandles({ ...input, folderId: '' })
    const url = new URL(vi.mocked(json).mock.calls[0]![2])
    expect(result.folderId).toBe('')
    if (providerId === 'google') expect(url.searchParams.get('q')).toContain("'root' in parents")
    else expect(url.pathname).toBe('/v1.0/me/drive/root/children')
  })
  it('waits for all Ali marker pages and replaces once with every entry, while issuing only 120 handles', async () => {
    let finish!: (data: unknown) => void
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 100), next_marker: 'opaque-marker-1' })
      .mockResolvedValueOnce({ items: rows(100, 100), next_marker: 'opaque-marker-2' })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = listAndIssueHandles(input)
    await vi.waitFor(() => expect(json).toHaveBeenCalledTimes(3))
    expect(replacements()).toHaveLength(0); expect(fixture.stored).toEqual(['old-snapshot'])
    finish({ items: rows(200, 5), next_marker: '' })
    const result = await pending
    expect(result.totalEntries).toBe(205)
    expect(result.items).toHaveLength(120); expect(result.handles).toHaveLength(120)
    expect(vi.mocked(json).mock.calls.map(call => call[3])).toEqual(['', 'opaque-marker-1', 'opaque-marker-2'].map(marker => expect.objectContaining({ drive_id: 'backup-drive', parent_file_id: 'parent-folder', marker, limit: 100 })))
    expect(replacements()).toHaveLength(1)
    expect(replacements()[0]![1]).toMatchObject({ sourceId: account.id, driveId: 'backup-drive', parentId: 'parent-folder' })
    expect(fixture.stored).toHaveLength(205); expect(fixture.stored.at(-1)).toBe('file-204')
  })

  it('exhausts the real Quark page/total-bound opaque cursor contract', async () => {
    fixture.accounts = [{ ...account, providerId: 'quark' }]
    vi.mocked(request).mockImplementation(async (_account, _method, raw) => {
      const url = new URL(raw), page = Number(url.searchParams.get('_page'))
      expect(url.searchParams.get('pdir_fid')).toBe('quark-folder')
      const list = Array.from({ length: page === 1 ? 100 : 35 }, (_, n) => ({ fid: `fid-${(page - 1) * 100 + n}`, pdir_fid: 'quark-folder', file_name: `Video-${(page - 1) * 100 + n}.mkv`, file_type: 1, size: 1 }))
      return { status: 200, headers: {}, finalUrl: raw, body: Array.from(new TextEncoder().encode(JSON.stringify({ code: 0, data: { list }, metadata: { _total: 135 } }))) }
    })
    await listAndIssueHandles({ ...input, folderId: 'quark-folder' })
    expect(request).toHaveBeenCalledTimes(2)
    expect(replacements()).toHaveLength(1); expect(fixture.stored).toHaveLength(135)
    expect(replacements()[0]![1]).toMatchObject({ driveId: account.id, parentId: 'quark-folder' })
  })

  it('clears stale entries for a complete empty Ali directory using the same physical scope', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 1), next_marker: '' })
    await listAndIssueHandles(input)
    vi.mocked(json).mockResolvedValueOnce({ items: [], next_marker: '' })
    await listAndIssueHandles(input)
    expect(replacements()).toHaveLength(2)
    expect(replacements()[1]![1]).toEqual({ sourceId: account.id, driveId: 'backup-drive', parentId: 'parent-folder', entries: [] })
    expect(fixture.stored).toEqual([])
  })

  it('continues through an empty filtered page that still supplies a continuation', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: [], next_marker: 'not-finished' }).mockResolvedValueOnce({ items: rows(0, 1), next_marker: '' })
    await listAndIssueHandles(input)
    expect(json).toHaveBeenCalledTimes(2); expect(fixture.stored).toEqual(['file-0'])
  })

  it('issues handles for the requested display offset while indexing the full directory', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 100), next_marker: 'page-2' })
      .mockResolvedValueOnce({ items: rows(100, 35), next_marker: '' })
    const result = await listAndIssueHandles({ ...input, offset: 60 })
    expect(result.totalEntries).toBe(135)
    expect(result.items).toHaveLength(75)
    expect(result.items[0]?.fileId).toBe('file-60')
    expect(fixture.stored).toHaveLength(135)
    await expect(listAndIssueHandles({ ...input, offset: -1 })).rejects.toThrow('偏移无效')
  })

  it('selects a requested file beyond the first handle page while indexing the full directory', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 100), next_marker: 'page-2' })
      .mockResolvedValueOnce({ items: rows(100, 100), next_marker: '' })
    const result = await listAndIssueHandles({ ...input, selectedFileIds: ['file-152'] })
    expect(result.totalEntries).toBe(200)
    expect(result.items.map(item => item.fileId)).toEqual(['file-152'])
    expect(result.handles).toHaveLength(1)
    expect(fixture.stored).toHaveLength(200)
  })
  it('prioritizes selected later entries without exceeding the handle budget', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 100), next_marker: 'page-2' })
      .mockResolvedValueOnce({ items: rows(100, 100), next_marker: '' })
    const result = await listAndIssueHandles({ ...input, priorityFileIds: ['file-152'] })
    expect(result.items).toHaveLength(120)
    expect(result.items[0]?.fileId).toBe('file-152')
    expect(fixture.stored).toHaveLength(200)
  })

  it('retains the prior snapshot if a later provider page fails', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 100), next_marker: 'later-page' }).mockRejectedValueOnce(new Error('fixture second page failed'))
    await expect(listAndIssueHandles(input)).rejects.toThrow('fixture second page failed')
    expect(replacements()).toHaveLength(0); expect(fixture.stored).toEqual(['old-snapshot'])
    expect(nativeCall).not.toHaveBeenCalled()
  })

  it('rejects a multi-page cursor cycle instead of replacing with a partial list', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 1), next_marker: 'a' })
      .mockResolvedValueOnce({ items: rows(1, 1), next_marker: 'b' }).mockResolvedValueOnce({ items: rows(2, 1), next_marker: 'a' })
    await expect(listAndIssueHandles(input)).rejects.toThrow('游标循环')
    expect(json).toHaveBeenCalledTimes(3); expect(replacements()).toHaveLength(0)
    expect(fixture.stored).toEqual(['old-snapshot'])
  })

  it('rejects overlapping pages even when the driver returns distinct cursor tokens', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 2), next_marker: 'a' }).mockResolvedValueOnce({ items: rows(1, 2), next_marker: '' })
    await expect(listAndIssueHandles(input)).rejects.toThrow('重复文件标识')
    expect(replacements()).toHaveLength(0); expect(fixture.stored).toEqual(['old-snapshot'])
  })

  it('does not submit an oversized complete directory as a truncated snapshot', async () => {
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 20_001), next_marker: '' })
    await expect(listAndIssueHandles(input)).rejects.toThrow('20,000')
    expect(replacements()).toHaveLength(0); expect(fixture.stored).toEqual(['old-snapshot'])
  })

  it('propagates an atomic index commit failure instead of reporting a successful refresh', async () => {
    fixture.failCommit = true
    vi.mocked(json).mockResolvedValueOnce({ items: rows(0, 1), next_marker: '' })
    await expect(listAndIssueHandles(input)).rejects.toThrow('fixture index transaction failed')
    expect(replacements()).toHaveLength(1); expect(fixture.stored).toEqual(['old-snapshot'])
  })

  it('does not commit a late page after cancellation, even when the driver transport ignores abort', async () => {
    const abort = new AbortController()
    vi.mocked(json).mockImplementationOnce(async () => { abort.abort(); return { items: rows(0, 1), next_marker: '' } })
    await expect(listAndIssueHandles({ ...input, signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(replacements()).toHaveLength(0); expect(fixture.stored).toEqual(['old-snapshot'])
  })

  it('clears a complete empty local directory as well', async () => {
    fixture.locals = [{ id: 'local-fixture', name: 'Local fixture' }]
    vi.mocked(localList).mockResolvedValue({ sourceId: 'local-fixture', relativePath: 'folder', parentPath: '', entries: [] })
    await listAndIssueHandles({ ...input, sourceId: 'local-fixture', folderId: 'folder' })
    expect(replacements()[0]![1]).toEqual({ sourceId: 'local-fixture', driveId: 'local-fixture', parentId: 'folder', entries: [] })
    expect(fixture.stored).toEqual([])
  })
})
