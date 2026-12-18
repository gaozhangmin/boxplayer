import { asDriveAuthError, loadCliDriveProvider, resolveCliToken, type CliDriveProvider, type CliToken } from './cliDrive'
import type { BoxPlayerDriveClient, DriveItem } from './BoxPlayerStorageExecutor'
import { create115OfflineTask, create123OfflineTask, createPikPakOfflineTask, get115OfflineTaskStatus, get123OfflineTaskStatus, getPikPakOfflineTaskStatus, importAliyunShare, importPikPakShare } from './providerTransfers'

/** Drive platforms whose boxplayer executor is BoxPlayer's own (quark and guangya use the vendored executors). */
export const BOXPLAYER_HOSTED_PLATFORMS = ['115', 'cloud123', 'aliyun', 'pikpak'] as const

const PROVIDER_ROOTS: Record<string, string> = { '115': '0', cloud123: '0', aliyun: 'root', pikpak: '', quark: '0', guangya: '' }
const LABELS: Record<string, string> = { '115': '115 网盘', cloud123: '123 云盘', aliyun: '阿里云盘', pikpak: 'PikPak' }
/** BoxPlayer's own placeholder ids for a drive root. */
const ROOT_ALIASES = new Set(['root', 'drive115', 'drive115_root', 'cloud123', 'cloud_root', 'pikpak', 'pikpak_root', 'quark', 'quark_root', 'guangya', 'guangya_root'])

export function normalizeBoxPlayerPlatform(platform: string): string {
  const value = String(platform || '').toLowerCase()
  if (value === 'drive115') return '115'
  if (value === '123' || value === '123pan') return 'cloud123'
  if (value === 'ali' || value === 'alipan') return 'aliyun'
  return value
}

/** The provider id for a folder id as BoxPlayer stores it. */
export function providerFolderId(platform: string, folderId: string): string {
  const id = String(folderId || '').trim()
  const normalized = normalizeBoxPlayerPlatform(platform)
  if (!id || ROOT_ALIASES.has(id) || (id === '0' && PROVIDER_ROOTS[normalized] === '')) {
    return PROVIDER_ROOTS[normalized] ?? '0'
  }
  return id
}

const ALIYUN_PLACEHOLDER_DRIVES = new Set(['', 'root', 'aliyun', 'ali', 'alipan', 'aliyun_root', 'ali_root', 'backup_root', 'resource_root'])
const UUID_DRIVE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function createBoxPlayerDriveClient(input: { platform: string; userId: string; driveId: string }): Promise<BoxPlayerDriveClient> {
  const platform = normalizeBoxPlayerPlatform(input.platform)
  if (!(BOXPLAYER_HOSTED_PLATFORMS as readonly string[]).includes(platform)) throw new Error(`${input.platform} 不由 BoxPlayer 网盘执行器处理`)
  const provider = await loadCliDriveProvider(platform)
  const token = () => resolveCliToken(platform, input.userId, provider)
  const call = async <T>(work: (token: CliToken) => Promise<T>): Promise<T> => {
    try {
      return await work(await token())
    } catch (error) {
      throw asDriveAuthError(error)
    }
  }
  const rawDriveId = String(input.driveId || '').trim()
  const needsAliyunLookup = platform === 'aliyun' && (
    ALIYUN_PLACEHOLDER_DRIVES.has(rawDriveId.toLowerCase()) || UUID_DRIVE_RE.test(rawDriveId)
  )
  let resolvedAliyunDriveId = platform === 'aliyun' && !needsAliyunLookup ? rawDriveId : ''
  const getAliyunDriveId = async (t: CliToken): Promise<string> => {
    if (platform !== 'aliyun') return ''
    if (resolvedAliyunDriveId) return resolvedAliyunDriveId
    const resp = await fetch('https://user.aliyundrive.com/v2/user/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.access_token}` },
      body: '{}'
    })
    const info = await resp.json().catch(() => ({})) as { resource_drive_id?: string; default_drive_id?: string; code?: string; message?: string }
    const driveId = String(info?.resource_drive_id || info?.default_drive_id || '').trim()
    if (!resp.ok || !driveId) throw new Error(info?.message || info?.code || '无法获取阿里云盘空间标识 (drive_id)')
    resolvedAliyunDriveId = driveId
    return driveId
  }
  return {
    label: LABELS[platform],
    rootId: PROVIDER_ROOTS[platform],
    listFiles: directoryId => call(async t => (await provider.files.list({ token: t, driveId: platform === 'aliyun' ? await getAliyunDriveId(t) : undefined, parentFileId: directoryId })).map(toDriveItem)),
    createDirectory: (parentId, name) => call(async t => {
      const created = await provider.files.mkdir({ token: t, driveId: platform === 'aliyun' ? await getAliyunDriveId(t) : undefined, parentId, name })
      if (!created?.fileId) throw new Error(`${LABELS[platform]} 创建目录失败：${name}`)
      return created.fileId
    }),
    renameFile: (fileId, newName) => call(async t => assertBatchSucceeded(await provider.files.renameBatch({ token: t, driveId: platform === 'aliyun' ? await getAliyunDriveId(t) : undefined, renames: [{ fileId, newName }] }), '重命名')),
    moveFiles: (fileIds, targetDirectoryId) => call(async t => assertBatchSucceeded(await provider.files.moveBatch({ token: t, driveId: platform === 'aliyun' ? await getAliyunDriveId(t) : undefined, moves: fileIds.map(fileId => ({ fileId, toParentId: targetDirectoryId })) }), '移动')),
    trashFiles: fileIds => call(async t => { await provider.files.trash({ token: t, driveId: platform === 'aliyun' ? await getAliyunDriveId(t) : undefined, items: fileIds.map(fileId => ({ fileId })) }) }),
    ...transferCapabilities(platform, getAliyunDriveId, call)
  }
}

function transferCapabilities(platform: string, getAliyunDriveId: (token: CliToken) => Promise<string>, call: <T>(work: (token: CliToken) => Promise<T>) => Promise<T>): Partial<BoxPlayerDriveClient> {
  if (platform === 'aliyun') {
    return { shareTypes: ['aliyun'], importShare: ({ url, password, directoryId }) => call(async t => importAliyunShare(t, await getAliyunDriveId(t), url, password, directoryId)) }
  }
  if (platform === 'pikpak') {
    return {
      shareTypes: ['pikpak'],
      importShare: ({ url, password, directoryId }) => call(t => importPikPakShare(t, url, password, directoryId)),
      createOfflineTask: ({ url, title, directoryId }) => call(t => createPikPakOfflineTask(t, url, title, directoryId)),
      getOfflineTaskStatus: task => call(t => getPikPakOfflineTaskStatus(t, task))
    }
  }
  if (platform === '115') {
    return {
      createOfflineTask: ({ url, directoryId }) => call(t => create115OfflineTask(t, url, directoryId)),
      getOfflineTaskStatus: task => call(t => get115OfflineTaskStatus(t, task))
    }
  }
  return {
    createOfflineTask: ({ url, title, directoryId }) => call(t => create123OfflineTask(t, url, title, directoryId)),
    getOfflineTaskStatus: task => call(t => get123OfflineTaskStatus(t, task))
  }
}

function toDriveItem(item: { fileId: string; name: string; type: string; size?: number }): DriveItem {
  return { id: String(item.fileId), name: String(item.name || ''), isDirectory: item.type === 'folder', size: Number(item.size || 0) }
}

function assertBatchSucceeded(results: Array<{ fileId: string; status: string; message?: string }>, action: string): void {
  const failed = (results || []).filter(item => item.status !== 'success')
  if (failed.length) throw new Error(`${action}失败：${failed.map(item => item.message || item.fileId).join('；')}`)
}

export type { CliDriveProvider }
