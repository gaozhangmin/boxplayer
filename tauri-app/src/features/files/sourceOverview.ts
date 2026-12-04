export type SourceCategory = 'cloud' | 'network' | 'server' | 'local'
export type SourceFilter = 'all' | SourceCategory

export function sourceCategory(provider: string | undefined, local: boolean): SourceCategory {
  if (local) return 'local'
  if (['emby', 'jellyfin', 'plex'].includes(provider || '')) return 'server'
  if (['webdav', 'smb', 'nfs', 'ftp', 'alist'].includes(provider || '')) return 'network'
  return 'cloud'
}

export function filterSourceOverview<T extends { category: SourceCategory; favorite: boolean }>(
  cards: T[], filter: SourceFilter,
): { connections: T[]; favorites: T[] } {
  const visible = cards.filter(card => filter === 'all' || card.category === filter)
  return {
    connections: visible.filter(card => !card.favorite),
    favorites: visible.filter(card => card.favorite),
  }
}

/** Replace only the visible group's slots, retaining hidden sources and other groups. */
export function mergeVisibleSourceOrder(all: string[], visible: string[], reordered: string[]): string[] {
  const keys = new Set(visible)
  let index = 0
  return all.map(key => keys.has(key) ? reordered[index++] : key)
}

/** Cloud accounts live in the dedicated Cloud sidebar; their folder shortcuts remain here. */
export function filesOverviewCards<T extends {category:SourceCategory;favorite:boolean}>(cards:T[]):T[] {
  return cards.filter(card => card.category !== 'cloud' || card.favorite)
}
