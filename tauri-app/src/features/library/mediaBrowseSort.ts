export type MediaBrowseSort = 'fileName' | 'addedAt' | 'premiereDate' | 'title'
export const mediaBrowseSortOrder: MediaBrowseSort[] = ['title', 'fileName', 'addedAt', 'premiereDate']
export function nextMediaBrowseSort(sort: MediaBrowseSort): MediaBrowseSort {
  return mediaBrowseSortOrder[(mediaBrowseSortOrder.indexOf(sort) + 1) % mediaBrowseSortOrder.length]
}

export interface MediaBrowseSortValues {
  fileName?: string
  title: string
  addedAt?: string | number | Date
  premiereDate?: string
}

const compareText = new Intl.Collator(undefined, { numeric: true }).compare

function parseSortTimestamp(date: string | number | Date | undefined): number {
  if (date === undefined || date === '') return 0
  if (typeof date === 'number') return Number.isFinite(date) ? date : 0
  if (typeof date === 'string') return Date.parse(date) || 0
  return date.getTime() || 0
}

export function sortMediaBrowseItems<T>(
  items: readonly T[],
  values: (item: T) => MediaBrowseSortValues,
  sort: MediaBrowseSort,
  descending = sort === 'addedAt' || sort === 'premiereDate',
): T[] {
  const direction = descending ? -1 : 1
  if (sort === 'title') {
    const ranks = items.map(item => ({ item, title: values(item).title }))
    ranks.sort((a, b) => compareText(a.title, b.title) * direction)
    return ranks.map(rank => rank.item)
  }
  if (sort === 'fileName') {
    const ranks = items.map(item => {
      const { title, fileName } = values(item)
      return { item, title, fileName: fileName || title }
    })
    ranks.sort((a, b) => (compareText(a.fileName, b.fileName) || compareText(a.title, b.title)) * direction)
    return ranks.map(rank => rank.item)
  }
  const ranks = items.map(item => {
    const { title, addedAt, premiereDate } = values(item)
    const time = parseSortTimestamp(sort === 'addedAt' ? addedAt : premiereDate)
    return { item, title, time }
  })
  ranks.sort((a, b) => (a.time - b.time) * direction || compareText(a.title, b.title))
  return ranks.map(rank => rank.item)
}
