import type { ResolvedMedia, SourceDriver } from './contracts'
import { resolveNativeMedia } from './transport'
export const pikpak: SourceDriver = {
  async list(account,parent,cursor){const {listPikPak}=await import('@/features/files/drive/pikpakListing');return listPikPak(account,parent,cursor)},
  async resolve(account, entry, signal) {
    if (account.providerId !== 'pikpak' || entry.isDirectory || !entry.id) throw new Error('PikPak 文件无效')
    return resolveNativeMedia<ResolvedMedia>('resolve_protected_media', { accountId: account.id, fileId: entry.id }, signal)
  },
}
