import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
const host = vi.hoisted(() => ({ list: vi.fn(), native: vi.fn(), create: vi.fn() }))
vi.mock('@/features/netdisk-agent/tools/readTools', async original => ({ ...await original<object>(), listAndIssueHandles: host.list }))
vi.mock('@/platform/native', async original => ({ ...await original<object>(), isNative: () => true, nativeCall: host.native }))
vi.mock('@/features/netdisk-agent/agentClient', async original => ({ ...await original<object>(), createAgentPlan: host.create, wrapUntrustedToolResult: async (source: string, payload: string) => `<tool-result source="${source}" trust="untrusted">${payload}</tool-result>` }))
import { executeAgentTool } from '@/features/netdisk-agent/runtime/mediaScoutTools'
import { useFileSourcesStore } from '@/stores/fileSources'
const hash = 'a'.repeat(64)
const files = ['keep', 'dup'].map((id, index) => ({ sourceId: 'quark-source', providerId: 'quark', driveId: 'quark-source', fileId: id, parentId: 'root-fixture', name: `${id}.txt`, isDir: false, size: 4, modified: 2-index, contentHash: 'provider-cached-not-proof', handleId: `hdl_${id}` }))
beforeEach(() => {
  vi.resetAllMocks(); setActivePinia(createPinia())
  useFileSourcesStore().accounts = [{ id: 'quark-source', providerId: 'quark', name: 'Fixture', baseUrl: 'https://fixture.invalid', authOrigins: [] }]
  host.list.mockResolvedValue({ providerId: 'quark', folderId: 'root-fixture', sourceName: 'Fixture', handles: [], items: files })
  host.create.mockImplementation(async input => ({ plan: { id: 'fixture-plan', planHash: 'fixture-hash' }, actions: input.actions }))
  host.native.mockResolvedValue(files.map(item => ({ handleId: item.handleId, sha256: hash, unknownReason: null })))
})
const context = { runId: 'current-run', contextSnapshot: null }
it('calls the native fresh-hash command for Quark and binds duplicate cleanup to both real handles', async () => {
  const result = await executeAgentTool('recipe_hygiene_scan', { sourceId: 'quark-source' }, context)
  expect(host.native).toHaveBeenCalledExactlyOnceWith('agent_hygiene_hash_handles', { runId: 'current-run', handleIds: ['hdl_keep', 'hdl_dup'] })
  const actions = host.create.mock.calls[0]![0].actions
  expect(actions).toHaveLength(1)
  expect(actions[0]).toMatchObject({ kind: 'trash', permissionLevel: 'L3', selectedByUser: false, sourceHandleId: 'hdl_dup' })
  expect(JSON.parse(actions[0].paramsJson)).toMatchObject({ keptHandleId: 'hdl_keep', contentSha256: hash })
  expect(result.wrappedPayload).toContain('"duplicateCheckComplete": true')
  expect(result.wrappedPayload).toContain('"planHash": "fixture-hash"')
  expect(result.wrappedPayload).toContain('"actionCount": 1')
  expect(result.wrappedPayload).toContain('"previewItems"')
})
it.each(['unsupported', 'read-error', 'missing-results'])('keeps remote hashes unknown on %s rather than trusting listing hashes', async mode => {
  host.list.mockResolvedValue({ providerId: 'quark', folderId: 'root-fixture', sourceName: 'Fixture', handles: [], items: files.map(item => ({ ...item, contentHash: hash })) })
  if (mode === 'read-error') host.native.mockRejectedValueOnce(new Error('fixture read failed'))
  else host.native.mockResolvedValueOnce(mode === 'missing-results' ? [] : files.map(item => ({ handleId: item.handleId, sha256: null, unknownReason: 'AGENT_HASH_UNAVAILABLE' })))
  const result = await executeAgentTool('recipe_hygiene_scan', { sourceId: 'quark-source' }, context)
  expect(host.create).not.toHaveBeenCalled()
  expect(result.summary).toContain('重复检测未完成')
  expect(result.wrappedPayload).toContain('"duplicateGroups": null')
  expect(result.wrappedPayload).toContain('"duplicateCheckComplete": false')
})
it('prioritizes selected directories and reports directories that were not verified', async () => {
  const dirs = Array.from({ length: 14 }, (_, index) => ({ ...files[0]!, fileId: `dir-${index}`, name: `dir-${index}`, isDir: true, size: 0, handleId: `hdl_dir-${index}` }))
  host.list.mockImplementation(async input => {
    if (!input.folderId || input.folderId === 'root-fixture') return { providerId: 'quark', folderId: 'root-fixture', sourceName: 'Fixture', handles: [], items: dirs }
    if (input.folderId === 'dir-1') throw new Error('inaccessible')
    return { providerId: 'quark', folderId: input.folderId, sourceName: 'Fixture', handles: [], items: input.folderId === 'dir-13' ? [] : [files[0]] }
  })
  const result = await executeAgentTool('recipe_hygiene_scan', { sourceId: 'quark-source' }, { ...context, contextSnapshot: { kind: 'files_dir', sourceId: 'quark-source', providerId: 'quark', folderId: 'root-fixture', folderName: 'Fixture', updatedAt: '', selectedItems: [dirs[13]!] } })
  expect(host.list.mock.calls[1]![0].folderId).toBe('dir-13')
  expect(result.wrappedPayload).toContain('"emptyDirs": 1')
  expect(result.wrappedPayload).toContain('"unverifiedDirectories": 3')
  expect(result.wrappedPayload).toContain('"directoryCheckComplete": false')
  expect(result.summary).toContain('空目录检测未完成')
})
it('does not claim complete duplicate or directory checks when the listing is capped', async () => {
  host.list.mockResolvedValue({ providerId: 'quark', folderId: 'root-fixture', sourceName: 'Fixture', handles: [], items: files, totalEntries: 200 })
  const result = await executeAgentTool('recipe_hygiene_scan', { sourceId: 'quark-source' }, context)
  expect(result.wrappedPayload).toContain('"unexaminedEntries": 198')
  expect(result.wrappedPayload).toContain('"duplicateCheckComplete": false')
  expect(result.wrappedPayload).toContain('"duplicateGroups": null')
  expect(result.wrappedPayload).toContain('"directoryCheckComplete": false')
  expect(result.summary).toContain('198 个目录条目未纳入体检')
})
it('discloses entries outside a bounded organize preview', async () => {
  host.list.mockResolvedValue({ providerId: 'quark', folderId: 'root-fixture', sourceName: 'Fixture', handles: [], items: files, totalEntries: 200 })
  const result = await executeAgentTool('organize_generate_diff', { sourceId: 'quark-source' }, context)
  expect(result.wrappedPayload).toContain('"unexaminedEntries": 198')
  expect(result.summary).toContain('198 个目录条目未纳入本次整理')
})
it('discloses unexamined entries for unselected document analysis', async () => {
  host.list.mockResolvedValue({ providerId: 'quark', folderId: 'root-fixture', sourceName: 'Fixture', handles: [], items: files.map(item => ({ ...item, name: `${item.fileId}.mkv` })), allNames: files.map(item => `${item.fileId}.mkv`), totalEntries: 200 })
  const result = await executeAgentTool('doc_insight_analyze', { sourceId: 'quark-source', generateRenameDiff: false }, context)
  expect(result.wrappedPayload).toContain('"unexaminedEntries": 198')
  expect(result.summary).toContain('目录窗口外 198 个条目未检查')
})
