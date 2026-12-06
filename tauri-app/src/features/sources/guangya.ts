import type { SourceDriver } from './contracts'
import { json, type JsonRequestOptions } from './transport'

const api = 'https://api.guangyapan.com'
const GUANGYA_WEB_SIZE_LIMIT_CODE = 254
type Item = Record<string, unknown>
class GuangyaApiError extends Error {
  constructor(readonly code: number | undefined, message: string) {
    super(message)
  }
}
function object(value: unknown): Item {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Item : {}
}
function result(value: unknown): Item {
  const envelope = object(value)
  const rawCode = envelope.code
  const numericCode = rawCode !== undefined && rawCode !== null && rawCode !== '' ? Number(rawCode) : 0
  if ((Number.isFinite(numericCode) && numericCode !== 0) || envelope.success === false) {
    const msg = String(envelope.msg || envelope.message || '').trim().slice(0, 80)
    const code = Number.isFinite(numericCode) && numericCode !== 0 ? numericCode : undefined
    const detail = [code !== undefined ? `code=${code}` : '', msg].filter(Boolean).join(' ')
    throw new GuangyaApiError(code, detail ? `光鸭云盘请求失败（${detail}），请检查账号或来源权限` : '光鸭云盘请求失败，请检查账号或来源权限')
  }
  return object(envelope.data ?? envelope)
}
function extractDownloadUrl(data: Item): URL {
  const raw = String(
    data.signedURL || data.signedUrl || data.url || data.downloadUrl || data.download_url || data.cdnUrl || data.cdn_url || ''
  ).trim()
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('光鸭云盘下载地址无效')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('光鸭云盘下载地址无效')
  }
  return url
}
async function resolveVodFallback(account: Parameters<SourceDriver['resolve']>[0], fileId: string, signal?: AbortSignal): Promise<URL | null> {
  // When get_res_download_url rejects large files for web non-VIP accounts (code=254),
  // resolve the file's gcid and request GuangYaPan's VOD playback URL instead.
  try {
    const requestOptions: JsonRequestOptions = signal ? [JSON.parse, {}, signal] : []
    const detail = result(await json(account, 'POST', api + '/userres/v1/file/get_file_detail', { fileId }, ...requestOptions))
    const info = object(detail.fileInfo ?? detail.file ?? detail.fileDetail ?? detail)
    const gcid = String(info.gcid || detail.gcid || '').trim()
    if (!gcid) return null
    const vod = result(await json(account, 'POST', api + '/userres/v1/file/get_vod_download_url', { fileId, gcid }, ...requestOptions))
    return extractDownloadUrl(vod)
  } catch {
    signal?.throwIfAborted()
    return null
  }
}
export const guangya: SourceDriver = {
  async search(account,query,cursor){const {searchGuangya}=await import('@/features/files/drive/guangyaSearch');return searchGuangya(account,query,cursor)},
  async list(account,parent,cursor){const {listGuangya}=await import('@/features/files/drive/guangyaListing');return listGuangya(account,parent,cursor)},
  async resolve(account, entry, signal) {
    if (account.providerId !== 'guangya' || entry.isDirectory || !entry.id) throw new Error('光鸭云盘文件无效')
    let url: URL
    try {
      const requestOptions: JsonRequestOptions = signal ? [JSON.parse, {}, signal] : []
      const data = result(await json(account, 'POST', api + '/nd.bizuserres.s/v1/get_res_download_url', { fileId: entry.id }, ...requestOptions))
      url = extractDownloadUrl(data)
    } catch (error) {
      if (error instanceof GuangyaApiError && error.code === GUANGYA_WEB_SIZE_LIMIT_CODE) {
        const fallback = await resolveVodFallback(account, entry.id, signal)
        if (fallback) {
          url = fallback
        } else {
          throw error
        }
      } else {
        throw error
      }
    }
    return { schemaVersion: 1, sourceId: account.id, accountId: account.id, fileId: entry.id, url: url.href, headers: { Referer: 'https://www.guangyapan.com/', Origin: 'https://www.guangyapan.com' } }
  },
}
