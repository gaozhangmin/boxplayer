import { beforeEach, expect, it, vi } from 'vitest'
import { resolveAgentHandle } from '@/features/netdisk-agent/agentClient'
import { resolveDirectoryLocation } from '@/features/netdisk-agent/tools/directoryHandle'

vi.mock('@/features/netdisk-agent/agentClient', () => ({ resolveAgentHandle: vi.fn() }))
const directory = { handleId: 'hdl_dir', runId: 'run', sourceId: 'source', fileId: 'real-dir', driveId: 'drive', providerId: 'quark', isDir: true }
beforeEach(() => { vi.mocked(resolveAgentHandle).mockReset(); vi.mocked(resolveAgentHandle).mockResolvedValue(directory as Awaited<ReturnType<typeof resolveAgentHandle>>) })
it('resolves the current run directory handle instead of requesting a provider hdl_ ID', async () => {
  expect(await resolveDirectoryLocation('run', 'source', 'parent', 'hdl_dir')).toBe('real-dir')
  expect(resolveAgentHandle).toHaveBeenCalledWith('run', 'hdl_dir')
})
it('accepts a directory handle in the legacy folderId field', async () => {
  expect(await resolveDirectoryLocation('run', 'source', 'hdl_dir')).toBe('real-dir')
})
it.each(['aliyun', 'alipan-open'])('preserves the physical drive location for %s', async providerId => {
  vi.mocked(resolveAgentHandle).mockResolvedValue({ ...directory, providerId } as Awaited<ReturnType<typeof resolveAgentHandle>>)
  expect(JSON.parse(await resolveDirectoryLocation('run', 'source', '', 'hdl_dir'))).toEqual({ driveId: 'drive', fileId: 'real-dir' })
})
it.each([{ runId: 'other' }, { sourceId: 'other' }, { isDir: false }, { fileId: '' }, { fileId: 'hdl_forged' }, { handleId: 'hdl_other' }])('rejects invalid scope/type before provider listing: %j', async change => {
  vi.mocked(resolveAgentHandle).mockResolvedValue({ ...directory, ...change } as Awaited<ReturnType<typeof resolveAgentHandle>>)
  await expect(resolveDirectoryLocation('run', 'source', '', 'hdl_dir')).rejects.toThrow('目录句柄')
})
it('propagates native stale/identity rejection without treating it as an empty folder', async () => {
  vi.mocked(resolveAgentHandle).mockRejectedValue(new Error('identity stale'))
  await expect(resolveDirectoryLocation('run', 'source', '', 'hdl_dir')).rejects.toThrow('identity stale')
})
it('keeps an explicit root and normal directory ID unchanged', async () => {
  expect(await resolveDirectoryLocation('run', 'source', '')).toBe('')
  expect(await resolveDirectoryLocation('run', 'source', 'real-dir')).toBe('real-dir')
  expect(resolveAgentHandle).not.toHaveBeenCalled()
})
