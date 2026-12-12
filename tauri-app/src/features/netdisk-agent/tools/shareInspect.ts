import { ApiGetShareAnonymous, ApiGetShareToken, ApiShareFileList } from '@/features/files/drive/electron/providers/aliImport'
import { asAppError, nativeCall } from '@/platform/native'
import { useFileSourcesStore } from '@/stores/fileSources'

export interface ShareTreeItem {
  id: string
  name: string
  isDir: boolean
  size: number
}

export interface ShareInspectReport {
  platform: 'quark' | 'guangya' | 'aliyun' | 'pikpak' | 'unknown'
  shareId: string
  /** null means the check could not establish validity, not a dead share. */
  alive: boolean | null
  title?: string
  folderId: string
  items: ShareTreeItem[]
  videoCount: number
  subtitleCount: number
  totalSizeBytes: number
  note?: string
}

const VIDEO_EXT = /\.(mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|m2ts|rmvb)$/i
const SUB_EXT = /\.(srt|ass|ssa|vtt|sub)$/i

export function parseShareLinkPlatform(url: string): {
  platform: ShareInspectReport['platform']
  shareId: string
  passcode: string
} {
  const clean = url.trim()
  let passcode = ''
  const pwdMatch = clean.match(/(?:pwd|code|password)=([A-Za-z0-9]+)/i) || clean.match(/提取码[:：\s]*([A-Za-z0-9]{4,8})/)
  if (pwdMatch?.[1]) passcode = pwdMatch[1]

  const quarkMatch = clean.match(/pan\.quark\.cn\/s\/([0-9a-zA-Z]+)/) || clean.match(/drive\.uc\.cn\/s\/([0-9a-zA-Z]+)/)
  if (quarkMatch?.[1]) return { platform: 'quark', shareId: quarkMatch[1], passcode }

  const guangyaMatch = clean.match(/guangyapan\.com\/s\/([^?#/\s]+)/)
  if (guangyaMatch?.[1]) return { platform: 'guangya', shareId: guangyaMatch[1], passcode }

  const aliMatch = clean.match(/(?:aliyundrive\.com|alipan\.com)\/s\/([A-Za-z0-9]+)/)
  if (aliMatch?.[1]) return { platform: 'aliyun', shareId: aliMatch[1], passcode }

  const pikpakMatch = clean.match(/mypikpak\.com\/s\/([^?#/\s]+)/)
  if (pikpakMatch?.[1]) return { platform: 'pikpak', shareId: pikpakMatch[1], passcode }

  return { platform: 'unknown', shareId: '', passcode }
}

function summarizeTree(
  platform: ShareInspectReport['platform'],
  shareId: string,
  folderId: string,
  items: ShareTreeItem[],
  title?: string,
  note?: string,
): ShareInspectReport {
  let videoCount = 0
  let subtitleCount = 0
  let totalSizeBytes = 0
  for (const item of items) {
    if (!item.isDir) {
      totalSizeBytes += Math.max(0, Number(item.size) || 0)
      if (VIDEO_EXT.test(item.name)) videoCount += 1
      else if (SUB_EXT.test(item.name)) subtitleCount += 1
    }
  }
  return {
    platform,
    shareId,
    alive: true,
    title,
    folderId,
    items,
    videoCount,
    subtitleCount,
    totalSizeBytes,
    note,
  }
}

// These are exact provider outcomes exposed by aliImport, not keyword guesses.
function invalidShareReason(value: string): string | undefined {
  if (value === 'ShareLink.Cancelled' || value === '分享链接被取消分享了') return '分享链接已被取消'
  if (value === 'ShareLink.Expired' || value === '分享链接过期失效了') return '分享链接已过期'
}

export async function inspectShareLinkTree(input: {
  url: string
  password?: string
  folderId?: string
  preferredSourceId?: string
}): Promise<ShareInspectReport> {
  const parsed = parseShareLinkPlatform(input.url)
  const password = input.password?.trim() || parsed.passcode
  const folderId = input.folderId || (parsed.platform === 'aliyun' ? 'root' : '')
  const failed = (alive: false | null, note: string, title?: string): ShareInspectReport => ({
    platform: parsed.platform, shareId: parsed.shareId, alive, folderId, title,
    items: [], videoCount: 0, subtitleCount: 0, totalSizeBytes: 0, note,
  })
  if (parsed.platform === 'unknown' || !parsed.shareId) {
    return failed(null, '暂无法识别该分享链接格式（支持阿里云盘、夸克、光鸭分享链接）')
  }

  try {
    if (parsed.platform === 'aliyun') {
      const anon = await ApiGetShareAnonymous(parsed.shareId, password)
      const token = await ApiGetShareToken(parsed.shareId, password)
      if (!token || token.startsWith('，')) {
        const reason = token.replace(/^，/, '')
        const invalid = invalidShareReason(reason)
        return failed(invalid ? false : null, invalid || reason || '未取得分享访问令牌，暂无法确认分享状态', anon.shareinfo?.share_name)
      }
      const resp = await ApiShareFileList(parsed.shareId, token, folderId)
      // The retained Ali helper returns next_marker on failed pages, including
      // after partial reads. Such a response is not a successful empty tree.
      if (!resp || !Array.isArray(resp.items) || typeof resp.next_marker !== 'string' || resp.next_marker) {
        const invalid = resp && typeof resp.next_marker === 'string' ? invalidShareReason(resp.next_marker) : undefined
        return failed(invalid ? false : null, invalid || '未能完整读取分享目录，暂无法确认分享状态', anon.shareinfo?.share_name)
      }
      return summarizeTree('aliyun', parsed.shareId, folderId, resp.items.map(item => ({
        id: item.file_id, name: item.name, isDir: item.isDir, size: Number(item.size || 0),
      })), anon.shareinfo?.share_name)
    }

    if (parsed.platform === 'quark' || parsed.platform === 'guangya') {
      const sources = useFileSourcesStore()
      const explicitlySelected = input.preferredSourceId !== undefined
      const account = explicitlySelected
        ? sources.accounts.find(a => a.id === input.preferredSourceId)
        : sources.accounts.find(a => a.providerId === parsed.platform)
      if (explicitlySelected && !account) return failed(null, '指定的分享检查账号不存在或已移除，请重新选择账号')
      if (account && account.providerId !== parsed.platform) return failed(null, '指定账号与分享链接的网盘类型不匹配，请选择对应账号')
      if (!account) return failed(null, `需要至少登录一个 ${parsed.platform === 'quark' ? '夸克' : '光鸭'} 账号以检查该分享链接`)
      const res = await nativeCall<{
        ok: boolean
        items?: Array<{ id: string; name: string; isDirectory: boolean; size: number }>
        shareStatus?: 'expired' | 'cancelled' | 'not_found'
        shareReason?: string
      }>('boxplayer_request', {
        method: 'driveOp',
        args: {
          op: 'inspectShare', platform: parsed.platform, userId: account.id, driveId: account.id,
          shareUrl: input.url.trim(), sharePassword: password, folderId,
        },
      })
      if (res && res.ok === false && (res.shareStatus === 'expired' || res.shareStatus === 'cancelled' || res.shareStatus === 'not_found')) {
        const fallbackReason = res.shareStatus === 'cancelled'
          ? '分享链接已被取消'
          : res.shareStatus === 'not_found'
            ? '分享链接不存在'
            : '分享链接已过期'
        return failed(false, typeof res.shareReason === 'string' && res.shareReason.trim() ? res.shareReason.trim() : fallbackReason)
      }
      if (!res || res.ok !== true || !Array.isArray(res.items)) return failed(null, '分享目录响应未确认，暂无法确认分享状态')
      return summarizeTree(parsed.platform, parsed.shareId, folderId, res.items.map(item => ({
        id: item.id, name: item.name, isDir: item.isDirectory, size: Number(item.size || 0),
      })))
    }
    return failed(null, 'PikPak 分享树预览请先打开对应来源的「导入分享」查看')
  } catch (cause) {
    const error = asAppError(cause)
    // Only a provider's explicit cancellation/expiry code proves a dead share.
    // Auth/network/HTTP errors, wrong passwords and opaque sidecar failures do not.
    const invalid = invalidShareReason(error.code)
    const message = error.message && error.message !== '[object Object]' && error.message !== '操作失败，请稍后重试' ? error.message : '分享检查失败，请稍后重试'
    return failed(invalid ? false : null, invalid || message)
  }
}
