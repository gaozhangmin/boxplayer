import type { VideoItem } from '@/features/library/catalog'
import type { Account } from '@/features/sources/contracts'
import { driver } from '@/features/sources/drivers'
import { useFileSourcesStore } from '@/stores/fileSources'
import { isSubtitleSibling, listSubtitleFolder, matchingSubtitles, networkSidecarParent, type SubtitleSibling } from './subtitleCandidates'

const serverProviders = ['plex', 'emby', 'jellyfin']
export interface SubtitleDiscoveryHint {
  parent: string
  fileName: string
}

export interface QueueSubtitleRequest {
  requestId: string
  queueId: string
  accountId: string
  fileId: string
  hint: SubtitleDiscoveryHint
}

export function catalogQueueEntries(items: VideoItem[]) {
  const accounts = new Map(useFileSourcesStore().accounts.map(account => [account.id, account]))
  return items.map(item => {
    const account = accounts.get(item.sourceId)
    const subtitleDiscovery = !item.local && account && !serverProviders.includes(account.providerId)
      ? {
          parent: networkSidecarParent(account.providerId, item.fileId) ?? item.folderPath ?? '',
          fileName: item.fileName,
        }
      : undefined
    return {
      sourceId: item.sourceId,
      fileId: item.fileId,
      title: item.seriesName ? `${item.seriesName} · ${item.name}` : item.name,
      local: item.local,
      tracks: item.tracks,
      ...(item.serverResume ? { serverResume: item.serverResume } : {}),
      ...(subtitleDiscovery ? { subtitleDiscovery } : {}),
    }
  })
}

export function createQueueSubtitleLookup() {
  const folders = new Map<string, Promise<SubtitleSibling[]>>()
  let activeQueue = ''
  return async function lookup(account: Account, request: QueueSubtitleRequest) {
    if (account.id !== request.accountId || serverProviders.includes(account.providerId)) return []
    if (request.queueId !== activeQueue) {
      folders.clear()
      activeQueue = request.queueId
    }
    const networkParent = networkSidecarParent(account.providerId, request.fileId)
    const parent = networkParent ?? request.hint.parent
    const key = JSON.stringify([account.id, account.providerId, account.baseUrl, parent])
    let listing = folders.get(key)
    if (!listing) {
      const cachedQueue = activeQueue
      const pending = listSubtitleFolder(cursor => driver(account).list(account, parent, cursor))
        .then(rows => rows.filter(isSubtitleSibling))
        .catch(() => {
          if (activeQueue === cachedQueue && folders.get(key) === pending) folders.delete(key)
          return []
        })
      if (folders.size >= 32) folders.delete(folders.keys().next().value!)
      folders.set(key, pending)
      listing = pending
    }
    const rows = await listing
    return matchingSubtitles(
      request.hint.fileName,
      networkParent === undefined ? rows : rows.filter(row => networkSidecarParent(account.providerId, row.id) === networkParent),
    )
  }
}
