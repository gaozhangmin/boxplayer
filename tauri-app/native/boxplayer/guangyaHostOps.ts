import { GuangYaClient, type GuangYaResolvedRes, type GuangYaSubfile } from './upstream/guangya-client'
import type { GuangYaStorageClient } from './upstream/guangya-storage-executor'
import { providerFolderId } from './driveIdentity'

const API_HOST = 'https://api.guangyapan.com'
const DEFAULT_WAIT_MAX_TRY = 30
const DEFAULT_WAIT_INTERVAL_MS = 300

export interface GuangYaHostOptions {
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  maxTry?: number
  intervalMs?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseCode(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim())
  return null
}

function stringValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function numberValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

async function postGuangYaApi(
  path: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetchImpl(`${API_HOST}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = (await response.json().catch(() => ({}))) as unknown
  const top = isRecord(json) ? json : {}
  const code = parseCode(top.code)
  const msg = stringValue(top.msg)
  if (response.ok && (code === null || code === 0) && (msg === '' || msg.toLowerCase() === 'success')) {
    return { status: response.status, data: isRecord(top.data) ? top.data : {} }
  }
  const codeSuffix = code !== null && code !== 0 ? ` code=${code}` : ''
  const err = new Error(`GUANGYA_API_FAILED: ${path} status=${response.status}${codeSuffix} msg=${msg}`) as Error & {
    httpStatus?: number
  }
  err.httpStatus = response.status
  throw err
}

/**
 * Poll GuangYa async file task status (`status === 2` done, `-1`/`3` failed),
 * aligned with OpenList `drivers/guangyapan/util.go:waitTaskDone`.
 */
export async function guangyaWaitTask(taskId: string, options: GuangYaHostOptions = {}): Promise<void> {
  const trimmed = taskId.trim()
  if (!trimmed) return
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const maxTry = options.maxTry ?? DEFAULT_WAIT_MAX_TRY
  const intervalMs = options.intervalMs ?? DEFAULT_WAIT_INTERVAL_MS
  let statusPath = '/nd.bizuserres.s/v1/get_task_status'

  for (let attempt = 0; attempt < maxTry; attempt += 1) {
    let data: Record<string, unknown>
    try {
      ;({ data } = await postGuangYaApi(statusPath, { taskId: trimmed }, fetchImpl))
    } catch (error) {
      const httpStatus = (error as { httpStatus?: number } | null)?.httpStatus
      if (statusPath === '/nd.bizuserres.s/v1/get_task_status' && httpStatus === 404) {
        statusPath = '/userres/v1/get_task_status'
        ;({ data } = await postGuangYaApi(statusPath, { taskId: trimmed }, fetchImpl))
      } else {
        throw error
      }
    }
    const status = numberValue(data.status)
    if (status === 2) return
    if (status === -1 || status === 3) {
      throw new Error(`GUANGYA_TASK_FAILED: taskId=${trimmed} status=${status}`)
    }
    if (attempt < maxTry - 1) {
      await sleep(intervalMs)
    }
  }
  throw new Error(`GUANGYA_TASK_TIMEOUT: taskId=${trimmed}`)
}

export async function guangyaMoveFilesAndWait(
  fileIds: string[],
  parentId: string,
  options: GuangYaHostOptions = {},
): Promise<void> {
  const { data } = await postGuangYaApi('/nd.bizuserres.s/v1/file/move_file', { fileIds, parentId }, options.fetchImpl)
  const taskId = stringValue(data.taskId)
  if (taskId) {
    await guangyaWaitTask(taskId, options)
  }
}

export async function guangyaDeleteFilesAndWait(
  fileIds: string[],
  options: GuangYaHostOptions = {},
): Promise<void> {
  const { data } = await postGuangYaApi('/nd.bizuserres.s/v1/file/delete_file', { fileIds }, options.fetchImpl)
  const taskId = stringValue(data.taskId)
  if (taskId) {
    await guangyaWaitTask(taskId, options)
  }
}

function collectResolvedFileIndexes(subfiles: GuangYaSubfile[] | undefined): number[] {
  if (!subfiles?.length) return []
  const out: number[] = []
  const visit = (nodes: GuangYaSubfile[]) => {
    for (const node of nodes) {
      if (node.isDir && node.subfiles?.length) {
        visit(node.subfiles)
      } else if (typeof node.fileIndex === 'number' && Number.isSafeInteger(node.fileIndex) && node.fileIndex >= 0) {
        out.push(node.fileIndex)
      }
    }
  }
  visit(subfiles)
  return [...new Set(out)]
}

/**
 * Host wrapper around upstream `GuangYaClient` (keeps `native/boxplayer/upstream/*` untouched):
 * 1. Awaits `data.taskId` on `moveFiles` / `deleteFiles` (OpenList `driver.go:309-353`).
 * 2. Calls `resolveRes` before `createTask` for direct HTTP/HTTPS URLs (OpenList `offline.go:35-84`).
 */
export function createGuangYaHostStorageClient(
  baseClient: Pick<
    GuangYaClient,
    | 'listFiles'
    | 'createDir'
    | 'renameFile'
    | 'deleteFiles'
    | 'moveFiles'
    | 'resolveRes'
    | 'createTask'
    | 'listTask'
    | 'getShareAccessToken'
    | 'listShareFiles'
    | 'restoreShare'
    | 'getTaskStatus'
    | 'getSpace'
  >,
  options: GuangYaHostOptions = {},
): GuangYaStorageClient {
  return {
    listFiles: parentId => baseClient.listFiles(parentId),
    createDir: (parentId, dirName) => baseClient.createDir(parentId, dirName),
    renameFile: (fileId, newName) => baseClient.renameFile(fileId, newName),
    moveFiles: (fileIds, parentId) => guangyaMoveFilesAndWait(fileIds, parentId, options),
    deleteFiles: fileIds => guangyaDeleteFilesAndWait(fileIds, options),
    resolveRes: url => baseClient.resolveRes(url),
    createTask: async input => {
      if (input.fileIndexes === undefined && /^https?:\/\//i.test(input.url.trim())) {
        const resolved: GuangYaResolvedRes = await baseClient.resolveRes(input.url)
        const taskUrl = resolved.url?.trim() || input.url
        const resolvedIndexes = collectResolvedFileIndexes(resolved.btResInfo?.subfiles)
        return baseClient.createTask({
          url: taskUrl,
          parentId: providerFolderId('guangya', input.parentId),
          newName: input.newName,
          ...(resolvedIndexes.length > 0 ? { fileIndexes: resolvedIndexes } : {}),
        })
      }
      return baseClient.createTask(input)
    },
    listTask: taskIds => baseClient.listTask(taskIds),
    getShareAccessToken: (shareId, code) => baseClient.getShareAccessToken(shareId, code),
    listShareFiles: (accessToken, parentId) => baseClient.listShareFiles(accessToken, parentId),
    restoreShare: input => baseClient.restoreShare(input),
    getTaskStatus: taskId => baseClient.getTaskStatus(taskId),
    getSpace: () => baseClient.getSpace(),
  }
}
