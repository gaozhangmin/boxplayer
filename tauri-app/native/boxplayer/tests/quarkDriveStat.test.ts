import { describe, expect, it } from 'bun:test'
import { createQuarkDriveOpAdapter, executeDriveOperator } from '../driveOperatorHost'
import { QuarkCookieClient, type QuarkItem } from '../upstream/quark-cookie-client'

function fixture(input: { size?: number | string; dir?: boolean; fileType?: number; page?: number } = {}) {
  const state = { parent: 'parent-fixture', name: 'AgentQA.S01E01.mkv', size: input.size ?? 64, dir: input.dir ?? false, fileType: input.fileType ?? 1, absent: false, failList: false }
  const calls: Array<{ path: string; page: number; method: string }> = []
  const writes: string[] = []
  const client = new QuarkCookieClient({ cookie: 'synthetic-fixture-only', fetchJson: async (raw, init) => {
    const url = new URL(raw), path = url.pathname, page = Number(url.searchParams.get('_page') || 1)
    calls.push({ path, page, method: init.method })
    if (path.endsWith('/file/info')) return { code: 0, data: { fid: 'file-fixture', pdir_fid: state.parent, file_name: state.name, dir: state.dir } }
    if (path.endsWith('/file/sort')) {
      if (state.failList) throw new Error('fixture list unavailable')
      const entries: QuarkItem[] = []
      if (page < (input.page || 1)) for (let i = 0; i < 100; i++) entries.push({ fid: `other-${page}-${i}`, file_name: `${i}.txt`, size: 1, dir: false, file_type: 1 })
      else if (!state.absent && url.searchParams.get('pdir_fid') === state.parent) entries.push({ fid: 'file-fixture', file_name: state.name, size: state.size, dir: state.dir, file_type: state.fileType })
      return { code: 0, data: { list: entries } }
    }
    if (path.endsWith('/file/move')) { writes.push('move'); state.parent = JSON.parse(init.body!).to_pdir_fid; return { code: 0, data: {} } }
    if (path.endsWith('/file/rename')) { writes.push('rename'); state.name = JSON.parse(init.body!).file_name; return { code: 0, data: {} } }
    if (path === '/1/clouddrive/file') { writes.push('mkdir'); return { code: 0, data: { fid: 'created-season-fixture' } } }
    throw new Error('Unexpected fixture request')
  } })
  const adapter = createQuarkDriveOpAdapter(client)
  const stat = () => executeDriveOperator({ op: 'stat', platform: 'quark', userId: 'account-fixture', driveId: 'drive-fixture', fileId: 'file-fixture', folderId: 'parent-fixture' }, adapter)
  return { client, adapter, state, calls, writes, stat }
}

describe('Quark live stat normalization', () => {
  it('returns the listing size rather than inventing zero and supports mkdir+move with rename unselected', async () => {
    const f = fixture()
    const listing = await f.adapter.list('parent-fixture')
    const original = listing[0]!
    expect(original.size).toBe(64)
    const created = await executeDriveOperator({ op: 'mkdir', platform: 'quark', userId: 'account-fixture', driveId: 'drive-fixture', folderId: 'parent-fixture', name: 'Season 01' }, f.adapter)
    expect((await f.stat()).items).toEqual([original])
    await executeDriveOperator({ op: 'move', platform: 'quark', userId: 'account-fixture', driveId: 'drive-fixture', fileIds: ['file-fixture'], targetDirectoryId: created.createdId }, f.adapter)
    expect((await f.stat()).items).toEqual([{ ...original, parentId: 'created-season-fixture' }])
    expect(f.writes).toEqual(['mkdir', 'move'])
  })
  it.each([0, '0', 64, '64'])('preserves an authoritative file size %p', async size => {
    expect((await fixture({ size }).stat()).items?.[0]?.size).toBe(Number(size))
  })
  it('normalizes directory type in the same way for list and stat', async () => {
    const f = fixture({ dir: false, fileType: 0 })
    const listed = await f.adapter.list('parent-fixture')
    expect((await f.stat()).items).toEqual(listed)
    expect(listed[0]?.isDirectory).toBe(true)
  })
  it('looks beyond the first page and uses the current parent rather than the stale request parent', async () => {
    const f = fixture({ page: 2 })
    f.state.parent = 'externally-moved-parent'
    const result = await f.stat()
    expect(result.items?.[0]).toMatchObject({ parentId: 'externally-moved-parent', size: 64 })
    expect(f.calls.filter(call => call.path.endsWith('/file/sort')).map(call => call.page)).toEqual([1, 2])
  })
  it('reports actual name/size changes and missing membership without substituting a handle snapshot', async () => {
    const f = fixture()
    f.state.name = 'externally-renamed.mkv'; f.state.size = 65
    expect((await f.stat()).items?.[0]).toMatchObject({ name: 'externally-renamed.mkv', size: 65 })
    f.state.absent = true
    expect(await f.stat()).toMatchObject({ ok: false, items: [] })
  })
  it.each([undefined, '', ' ', false, -1, 'NaN'])('fails closed for missing/invalid size %p', async size => {
    const f = fixture(); (f.state as { size: unknown }).size = size
    await expect(f.stat()).rejects.toThrow('元数据不完整')
    expect(f.writes).toEqual([])
  })
  it('propagates a failed live listing instead of returning empty/successful cached metadata', async () => {
    const f = fixture(); f.state.failList = true
    await expect(f.stat()).rejects.toThrow('fixture list unavailable')
  })
  it('rejects incomplete identity responses instead of trusting the old parent', async () => {
    const f = fixture()
    f.client.getFileInfo = async () => ({ fid: 'file-fixture', pdir_fid: '', file_name: 'Fixture', dir: false })
    await expect(f.stat()).rejects.toThrow('身份信息不完整')
    expect(f.calls).toEqual([])
  })
  it('rejects repeated full pages instead of pretending the file is missing', async () => {
    const f = fixture()
    f.client.listItems = async () => Array.from({ length: 100 }, (_, i) => ({ fid: `repeat-${i}`, file_name: `${i}.txt`, size: 1 }))
    await expect(f.stat()).rejects.toThrow('分页未推进')
  })
})
