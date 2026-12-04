import type { Account } from '../sources/contracts'
import { SourceHttpError } from '../sources/transport'
import { serverDetail, ServerItemNotFoundError } from './workspace'

export function parseMediaDeepLink(value: string) {
  let url: URL
  try { url = new URL(value) } catch { return }
  if (url.protocol !== 'boxplayer:' || url.host !== 'media' || url.username || url.password || url.hash ||
      (url.pathname !== '' && url.pathname !== '/')) return
  const keys = ['sourceId', 'itemId', 'title', 'autoplay']
  if ([...url.searchParams.keys()].some(key => !keys.includes(key) || url.searchParams.getAll(key).length !== 1)) return
  const sourceId = url.searchParams.get('sourceId') || ''
  const itemId = url.searchParams.get('itemId') || ''
  const title = url.searchParams.get('title')?.trim() || ''
  const autoplay = url.searchParams.get('autoplay') ?? '0'
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sourceId) || !/^[A-Za-z0-9_-]{1,256}$/.test(itemId) ||
      title.length > 256 || !/^[01]$/.test(autoplay)) return
  return { sourceId, itemId, title, autoplay: autoplay === '1' }
}

export async function resolveMediaDeepLink(account: Account, link: NonNullable<ReturnType<typeof parseMediaDeepLink>>) {
  if (account.id !== link.sourceId) throw new Error('链接的服务器账号不匹配')
  try {
    const item = await serverDetail(account, link.itemId)
    if (item.id !== link.itemId) throw new Error('服务器返回了其他媒体条目')
    return { kind: 'detail' as const, item, autoplay: link.autoplay && item.playable }
  } catch (error) {
    const missing = error instanceof ServerItemNotFoundError || (error instanceof SourceHttpError && error.status === 404)
    if (missing && link.title) return { kind: 'search' as const, query: link.title }
    throw error
  }
}
