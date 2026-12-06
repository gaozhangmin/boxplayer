import { sortMediaBrowseItems, type MediaBrowseSort, type MediaBrowseSortValues } from './mediaBrowseSort'

export interface MediaBrowseOrderMessage {
  keys: MediaBrowseSortValues[]
  sort: MediaBrowseSort
  descending?: boolean
}

self.addEventListener('message', ({ data }: MessageEvent<MediaBrowseOrderMessage>) => {
  const indices = data.keys.map((_, index) => index)
  const sorted = sortMediaBrowseItems(indices, index => data.keys[index]!, data.sort, data.descending)
  const order = Uint32Array.from(sorted)
  self.postMessage(order, { transfer: [order.buffer] })
})
