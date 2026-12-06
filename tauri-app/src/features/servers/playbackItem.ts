import type { VideoItem } from '../library/catalog'
import type { Account } from '../sources/contracts'
import type { ServerItem } from './workspace'

export function serverPlaybackItem(item: ServerItem, account: Account): VideoItem {
  const { resumePosition: position, duration } = item
  const serverResume = position !== undefined && Number.isFinite(position) && position > 0
    && duration !== undefined && Number.isFinite(duration) && duration > position
    ? { position, duration }
    : undefined
  return {
    id: JSON.stringify([account.id, item.id]),
    sourceId: account.id,
    fileId: item.id,
    fileName: item.name,
    name: item.name,
    type: item.kind === 'movie' ? 'movie' : 'tv',
    local: false,
    addedAt: '',
    genres: item.genres || [],
    size: item.size,
    year: item.year,
    watched: item.watched,
    favorite: item.favorite,
    serverResume,
  }
}
