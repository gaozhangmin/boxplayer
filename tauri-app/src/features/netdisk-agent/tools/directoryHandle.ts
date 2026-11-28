import { resolveAgentHandle } from '../agentClient'

/** Resolve directory handles within this run before sending provider location IDs. */
export async function resolveDirectoryLocation(runId: string, sourceId: string, folderId: string, folderHandleId?: unknown): Promise<string> {
  if (folderHandleId !== undefined && (typeof folderHandleId !== 'string' || !folderHandleId.startsWith('hdl_'))) {
    throw new Error('目录句柄无效，请重新列出目录')
  }
  const handleId = typeof folderHandleId === 'string' ? folderHandleId : folderId.startsWith('hdl_') ? folderId : null
  if (!handleId) return folderId
  const handle = await resolveAgentHandle(runId, handleId)
  if (handle.handleId !== handleId || handle.runId !== runId || handle.sourceId !== sourceId || !handle.isDir || !handle.fileId || handle.fileId.startsWith('hdl_')) {
    throw new Error('目录句柄不属于当前任务或来源，或不是目录，请重新列出目录')
  }
  if (handle.providerId === 'aliyun' || handle.providerId === 'alipan-open') {
    if (!handle.driveId) throw new Error('目录句柄缺少存储盘标识')
    return JSON.stringify({ driveId: handle.driveId, fileId: handle.fileId })
  }
  return handle.fileId
}
