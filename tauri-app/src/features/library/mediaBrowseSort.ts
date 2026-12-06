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

export function sortMediaBrowseItems<T>(
  items: readonly T[],
  values: (item: T) => MediaBrowseSortValues,
  sort: MediaBrowseSort,
  descending = sort === 'addedAt' || sort === 'premiereDate',
): T[] {
  const direction = descending ? -1 : 1
  const ranks = items.map(item => {
    const { title, fileName, addedAt, premiereDate } = values(item)
    const date = sort === 'addedAt' ? addedAt : sort === 'premiereDate' ? premiereDate : undefined
    const time = date === undefined || date === '' ? 0 : new Date(date).getTime() || 0
    return { item, title, fileName: fileName || title, time }
  })

  if (sort === 'fileName') {
    ranks.sort((a, b) => (compareText(a.fileName, b.fileName) || compareText(a.title, b.title)) * direction)
  } else if (sort === 'title') {
    ranks.sort((a, b) => compareText(a.title, b.title) * direction)
  } else {
    ranks.sort((a, b) => (a.time - b.time) * direction || compareText(a.title, b.title))
  }
  return ranks.map(rank => rank.item)
}
