import {
  BOXPLAYER_HOSTED_PLATFORMS,
  createBoxPlayerDriveClient,
  normalizeBoxPlayerPlatform,
  providerFolderId,
} from './driveClients'
import { runInNativeDriveScope } from './runtimeBindings'
import { guangyaDeleteFilesAndWait, guangyaMoveFilesAndWait } from './guangyaHostOps'
import { GuangYaClient, parseGuangYaShareUrl } from './upstream/guangya-client'
import { QUARK_PROFILE, QuarkCookieClient } from './upstream/quark-cookie-client'

export type DriveOpKind =
  | 'list'
  | 'stat'
  | 'space'
  | 'inspectShare'
  | 'mkdir'
  | 'rename'
  | 'move'
  | 'trash'

export interface DriveOpRequest {
  op: DriveOpKind
  platform: string
  userId: string
  driveId: string
  accountIdentity?: string
  folderId?: string
  fileId?: string
  fileIds?: string[]
  name?: string
  targetDirectoryId?: string
  shareUrl?: string
  sharePassword?: string
}

export interface DriveOpItem {
  id: string
  parentId?: string
  name: string
  isDirectory: boolean
  size: number
}

export type DeadShareStatus = 'expired' | 'cancelled' | 'not_found'

export interface DriveOpResult {
  op: DriveOpKind
  platform: string
  ok: boolean
  items?: DriveOpItem[]
  space?: { totalBytes: number; usedBytes: number } | null
  createdId?: string
  affectedIds?: string[]
  shareStatus?: DeadShareStatus
  shareReason?: string
}

/**
 * Only exact provider-confirmed cancellation/expiry/not-found codes prove a dead share.
 * Auth failures (31001/110/117/118), wrong passcodes, network errors, and generic failures
 * MUST return undefined so callers treat the share status as unknown (`alive: null`).
 */
export function classifyDeadShareError(
  platform: string,
  error: unknown,
): { shareStatus: DeadShareStatus; shareReason: string } | undefined {
  const msg = error instanceof Error ? error.message : String(error ?? '')
  if (platform === 'quark' || platform === 'uc') {
    const codeMatch = msg.match(/(?:QUARK|UC)_SHARE_(?:TOKEN|DETAIL)_FAILED:\s*code=(\d+)/)
    const code = codeMatch?.[1]
    if (code === '41011') return { shareStatus: 'expired', shareReason: '分享链接已过期失效' }
    if (code === '41012') return { shareStatus: 'cancelled', shareReason: '分享链接已被取消' }
    if (code === '41027') return { shareStatus: 'not_found', shareReason: '分享链接不存在' }
  }
  if (platform === 'guangya') {
    const codeMatch = msg.match(/GUANGYA_API_FAILED:\s*\/userres\/v1\/get_share_\S+\s+status=200\s+code=(\d+)/)
    const code = codeMatch?.[1]
    if (code === '201') return { shareStatus: 'expired', shareReason: '分享链接已失效' }
    if (code === '200') return { shareStatus: 'not_found', shareReason: '分享链接错误或不存在' }
  }
  return undefined
}

interface DriveOpAdapter {
  list(directoryId: string): Promise<DriveOpItem[]>
  mkdir(parentId: string, name: string): Promise<string>
  rename(fileId: string, newName: string): Promise<void>
  move(fileIds: string[], targetDirectoryId: string): Promise<void>
  trash(fileIds: string[]): Promise<void>
  stat?(fileId: string, folderId?: string): Promise<DriveOpItem | null>
  space?(): Promise<{ totalBytes: number; usedBytes: number } | null>
  inspectShare?(url: string, password: string, folderId?: string): Promise<DriveOpItem[]>
}

const SUPPORTED_OPS = new Set<DriveOpKind>([
  'list',
  'stat',
  'space',
  'inspectShare',
  'mkdir',
  'rename',
  'move',
  'trash',
])
const READONLY_OPS = new Set<DriveOpKind>(['list', 'stat', 'space', 'inspectShare'])
const READONLY_PLATFORMS = new Set(['webdav', 'alist', 'jellyfin', 'emby', 'plex'])

function requireNonEmpty(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) {
    throw new Error(`Invalid ${label}`)
  }
  return value.trim()
}

export function sanitizeDriveError(message: string): string {
  return String(message || '网盘操作失败')
    .replace(/Bearer\s+[A-Za-z0-9._\-~+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/(token|cookie|authorization|secret|password)=[^\s&;]+/gi, '$1=[REDACTED]')
}

function parseQuarkShareUrl(url: string): { pwdId: string; passcode: string } | null {
  const match = url.match(QUARK_PROFILE.shareHostPattern)
  if (!match?.[1]) return null
  const query = new URLSearchParams(match[2] ?? '')
  return { pwdId: match[1], passcode: query.get('pwd') ?? '' }
}

/** A file-info response supplies identity/parent only in the retained client.
 * Re-read the live parent listing for metadata instead of inventing size=0. */
export function createQuarkDriveOpAdapter(client: QuarkCookieClient): DriveOpAdapter {
  const normalize = (item: Awaited<ReturnType<QuarkCookieClient['listItems']>>[number], parentId: string): DriveOpItem => {
    const isDirectory = item.dir === true || item.file_type === 0
    const rawSize = item.size
    const size = isDirectory && rawSize == null ? 0 : Number(rawSize)
    const validSize = (isDirectory && rawSize == null) || typeof rawSize === 'number' || (typeof rawSize === 'string' && /^\d+$/.test(rawSize.trim()))
    if (!item.fid || !item.file_name || !validSize || !Number.isSafeInteger(size) || size < 0) {
      throw new Error('夸克文件元数据不完整，无法安全检查文件状态')
    }
    return { id: item.fid, parentId, name: item.file_name, isDirectory, size }
  }
  return {
    list: async directoryId => {
      const items = await client.listItems({ directoryId, page: 1, size: 100 })
      return items.map(item => normalize(item, directoryId))
    },
    stat: async fileId => {
      const info = await client.getFileInfo(fileId)
      if (info.fid !== fileId || !info.pdir_fid) throw new Error('夸克文件身份信息不完整，无法安全检查文件状态')
      const seenPages = new Set<string>()
      for (let page = 1; page <= 100; page++) {
        const items = await client.listItems({ directoryId: info.pdir_fid, page, size: 100 })
        const found = items.find(item => item.fid === fileId)
        if (found) return normalize(found, info.pdir_fid)
        if (items.length < 100) return null
        const signature = JSON.stringify(items.map(item => item.fid))
        if (seenPages.has(signature)) throw new Error('夸克目录分页未推进，无法安全检查文件状态')
        seenPages.add(signature)
      }
      throw new Error('夸克目录过大，无法完成安全文件状态检查')
    },
    mkdir: (parentId, name) => client.createFolder({ parentId, name }),
    rename: (fileId, newName) => client.renameFile({ fid: fileId, name: newName }),
    move: (fileIds, targetDirectoryId) => client.moveFiles({ fids: fileIds, to: targetDirectoryId }),
    trash: fileIds => client.deleteFiles(fileIds),
    space: () => client.getSpace(),
    inspectShare: async (url, password, folderId) => {
      const parsed = parseQuarkShareUrl(url)
      if (!parsed) throw new Error('请提供有效的夸克分享链接 (pan.quark.cn/s/...)')
      const stoken = await client.getShareToken({
        pwd_id: parsed.pwdId,
        passcode: password || parsed.passcode,
      })
      const items = await client.listShareDetail({
        pwd_id: parsed.pwdId,
        stoken,
        pdirFid: folderId || '0',
      })
      return items.map(item => ({
        id: String(item.fid || ''),
        name: String(item.file_name || ''),
        isDirectory: item.dir === true || item.file_type === 0,
        size: Number(item.size || 0),
      }))
    },
  }
}

async function resolveAdapter(
  platform: string,
  userId: string,
  driveId: string,
): Promise<DriveOpAdapter> {
  if (platform === 'quark') return createQuarkDriveOpAdapter(new QuarkCookieClient({ cookie: 'native-account' }))

  if (platform === 'guangya') {
    const client = new GuangYaClient({ accessToken: 'native-account', refreshToken: '' })
    const toItem = (item: Awaited<ReturnType<GuangYaClient['listFiles']>>[number], fallbackParentId: string): DriveOpItem => ({
      id: item.fileId,
      parentId: item.parentId || fallbackParentId,
      name: item.fileName,
      isDirectory: item.resType === 2,
      size: item.fileSize,
    })
    return {
      list: async directoryId => {
        const dirId = providerFolderId('guangya', directoryId)
        const items = await client.listFiles(dirId)
        return items.map(item => toItem(item, dirId))
      },
      stat: async (fileId, folderId) => {
        const dirId = providerFolderId('guangya', folderId || '')
        const items = await client.listFiles(dirId)
        const found = items.find(item => item.fileId === fileId)
        return found ? toItem(found, dirId) : null
      },
      mkdir: (parentId, name) => client.createDir(parentId, name),
      rename: (fileId, newName) => client.renameFile(fileId, newName),
      move: (fileIds, targetDirectoryId) => guangyaMoveFilesAndWait(fileIds, targetDirectoryId),
      trash: fileIds => guangyaDeleteFilesAndWait(fileIds),
      space: () => client.getSpace(),
      inspectShare: async (url, password, folderId) => {
        const parsed = parseGuangYaShareUrl(url)
        if (!parsed) throw new Error('请提供有效的光鸭分享链接 (guangyapan.com/s/...)')
        const accessToken = await client.getShareAccessToken(
          parsed.shareId,
          password || parsed.code,
        )
        const items = await client.listShareFiles(accessToken, folderId || '')
        return items.map(item => ({
          id: item.fileId,
          parentId: item.parentId,
          name: item.fileName,
          isDirectory: item.resType === 2,
          size: item.fileSize,
        }))
      },
    }
  }

  if ((BOXPLAYER_HOSTED_PLATFORMS as readonly string[]).includes(platform)) {
    const client = await createBoxPlayerDriveClient({ platform, userId, driveId })
    return {
      list: directoryId => client.listFiles(directoryId),
      mkdir: (parentId, name) => client.createDirectory(parentId, name),
      rename: (fileId, newName) => client.renameFile(fileId, newName),
      move: (fileIds, targetDirectoryId) => client.moveFiles(fileIds, targetDirectoryId),
      trash: fileIds => client.trashFiles(fileIds),
    }
  }

  throw new Error(`${platform} 暂未接入无界面 DriveOperator`)
}

export async function executeDriveOperator(
  req: DriveOpRequest,
  adapterOverride?: DriveOpAdapter,
): Promise<DriveOpResult> {
  if (!SUPPORTED_OPS.has(req.op)) {
    throw new Error(`Unsupported driveOp: ${String(req.op)}`)
  }
  const platform = normalizeBoxPlayerPlatform(requireNonEmpty(req.platform, 'platform'))
  const userId = requireNonEmpty(req.userId, 'userId')
  const driveId = requireNonEmpty(req.driveId, 'driveId')

  if (READONLY_PLATFORMS.has(platform) && !READONLY_OPS.has(req.op)) {
    throw new Error(`${platform} 仅支持只读操作，禁止执行 ${req.op}`)
  }

  try {
    const run = async () => {
      const adapter = adapterOverride ?? (await resolveAdapter(platform, userId, driveId))
      switch (req.op) {
        case 'list': {
          const dirId = providerFolderId(platform, req.folderId || '0')
          const items = await adapter.list(dirId)
          return { op: 'list' as const, platform, ok: true, items }
        }
        case 'stat': {
          const targetId = requireNonEmpty(req.fileId, 'fileId')
          if (adapter.stat) {
            const direct = await adapter.stat(targetId, req.folderId)
            return {
              op: 'stat' as const,
              platform,
              ok: direct !== null,
              items: direct ? [direct] : [],
            }
          }
          const dirId = providerFolderId(platform, req.folderId || '0')
          const found = (await adapter.list(dirId)).filter(item => item.id === targetId)
          return { op: 'stat' as const, platform, ok: found.length > 0, items: found }
        }
        case 'space': {
          const space = adapter.space ? await adapter.space() : null
          return { op: 'space' as const, platform, ok: true, space }
        }
        case 'inspectShare': {
          const shareUrl = requireNonEmpty(req.shareUrl, 'shareUrl')
          if (!adapter.inspectShare) {
            throw new Error(`${platform} 暂不支持无界面分享目录树预览`)
          }
          try {
            const items = await adapter.inspectShare(
              shareUrl,
              typeof req.sharePassword === 'string' ? req.sharePassword : '',
              req.folderId,
            )
            return { op: 'inspectShare' as const, platform, ok: true, items }
          } catch (shareError) {
            const dead = classifyDeadShareError(platform, shareError)
            if (dead) {
              return {
                op: 'inspectShare' as const,
                platform,
                ok: false,
                items: [],
                shareStatus: dead.shareStatus,
                shareReason: dead.shareReason,
              }
            }
            throw shareError
          }
        }
        case 'mkdir': {
          const parentId = providerFolderId(platform, req.folderId || '0')
          const name = requireNonEmpty(req.name, 'name')
          const createdId = await adapter.mkdir(parentId, name)
          return { op: 'mkdir' as const, platform, ok: true, createdId }
        }
        case 'rename': {
          const fileId = requireNonEmpty(req.fileId, 'fileId')
          const name = requireNonEmpty(req.name, 'name')
          await adapter.rename(fileId, name)
          return { op: 'rename' as const, platform, ok: true, affectedIds: [fileId] }
        }
        case 'move': {
          const ids = Array.isArray(req.fileIds)
            ? req.fileIds.filter(id => typeof id === 'string' && id.trim())
            : []
          if (!ids.length) throw new Error('Invalid fileIds')
          const targetDirectoryId = providerFolderId(
            platform,
            requireNonEmpty(req.targetDirectoryId, 'targetDirectoryId'),
          )
          await adapter.move(ids, targetDirectoryId)
          return { op: 'move' as const, platform, ok: true, affectedIds: ids }
        }
        case 'trash': {
          const ids = Array.isArray(req.fileIds)
            ? req.fileIds.filter(id => typeof id === 'string' && id.trim())
            : []
          if (!ids.length) throw new Error('Invalid fileIds')
          await adapter.trash(ids)
          return { op: 'trash' as const, platform, ok: true, affectedIds: ids }
        }
      }
    }

    if (adapterOverride) {
      return await run()
    }
    return await runInNativeDriveScope(
      {
        platform,
        userId,
        driveId,
        folderId: req.folderId || '0',
        accountIdentity: req.accountIdentity,
      },
      run,
    )
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new Error(sanitizeDriveError(msg))
  }
}
