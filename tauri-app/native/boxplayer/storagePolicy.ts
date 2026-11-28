import {normalizeBoxPlayerPlatform} from './driveIdentity'
/** The boxplayer storage brand for a BoxPlayer drive platform. */
export function storageBrandForPlatform(platform: string): string {
  const normalized = normalizeBoxPlayerPlatform(platform)
  if (normalized === '115') return 'pan115'
  if (['quark', 'guangya', 'cloud123', 'aliyun', 'pikpak'].includes(normalized)) return normalized
  throw new Error(`${platform} 暂不支持 AI 媒体获取`)
}

export interface BoxPlayerPlatformCapability {
  platform: string
  brand: string
  label: string
  status: 'enabled' | 'deferred'
  reason?: string
}

/** Evaluated drive readiness matrix for MediaScout / Netdisk Agent (`NA-P1.5`). */
export const BOXPLAYER_PLATFORM_MATRIX: readonly BoxPlayerPlatformCapability[] = [
  { platform: '115', brand: 'pan115', label: '115 网盘', status: 'enabled' },
  { platform: 'quark', brand: 'quark', label: '夸克网盘', status: 'enabled' },
  { platform: 'guangya', brand: 'guangya', label: '光鸭云盘', status: 'enabled' },
  { platform: 'cloud123', brand: 'cloud123', label: '123 云盘（离线下载）', status: 'enabled' },
  { platform: 'aliyun', brand: 'aliyun', label: '阿里云盘', status: 'enabled' },
  { platform: 'pikpak', brand: 'pikpak', label: 'PikPak', status: 'enabled' },
  {
    platform: '189',
    brand: 'tianyi',
    label: '天翼云盘',
    status: 'deferred',
    reason: '上游 TianyiClient 已存在，但需结合 cloud189.rs 会话令牌与 18 位 int64 ID 真号实测后再开放',
  },
]

export function isBoxPlayerPlatformSupported(platform: string): boolean {
  try {
    storageBrandForPlatform(platform)
    return true
  } catch {
    return false
  }
}

