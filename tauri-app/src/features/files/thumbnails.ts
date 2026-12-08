import { nativeCall } from '@/platform/native'

const cache = new Map<string, string | null>()
const cacheLimit = 128
const characterBudget = 8 * 1024 * 1024
let cachedCharacters = 0

function remember(key: string, value: string | null) {
  cachedCharacters -= cache.get(key)?.length ?? 0
  cache.delete(key)
  cache.set(key, value)
  cachedCharacters += value?.length ?? 0
  while (cache.size > cacheLimit || cachedCharacters > characterBudget) {
    const oldest = cache.keys().next().value!
    cachedCharacters -= cache.get(oldest)?.length ?? 0
    cache.delete(oldest)
  }
}

function createPreviewQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const pending = tail.then(work)
    tail = pending.catch(() => null)
    return pending
  }
}

// Keep both local commands serialized across view changes. Remote artwork and
// frame extraction have their own queue because either can wait on a provider.
export const serializeLocalPreview = createPreviewQueue()
const serializeRemotePreview = createPreviewQueue()

export async function fileThumbnail(
  sourceId: string,
  relativePath: string,
  local: boolean,
  active: () => boolean,
): Promise<string | null> {
  const key = JSON.stringify([local, sourceId, relativePath])
  if (cache.has(key)) return cache.get(key)!
  const serialize = local ? serializeLocalPreview : serializeRemotePreview
  return serialize(async () => {
    if (!active()) return null
    if (cache.has(key)) return cache.get(key)!
    try {
      const result = local
        ? await nativeCall<string | null>('local_thumbnail', { sourceId, relativePath })
        : await nativeCall<string | null>('source_thumbnail', { sourceId, fileId: relativePath, local: false })
      const image = typeof result === 'string' && result.startsWith('data:image/png;base64,') ? result : null
      remember(key, image)
      return image
    } catch {
      return null
    }
  })
}

export const localThumbnail = (sourceId: string, path: string, active: () => boolean) =>
  fileThumbnail(sourceId, path, true, active)
export const remoteThumbnail = (sourceId: string, path: string, active: () => boolean) =>
  fileThumbnail(sourceId, path, false, active)

export async function sourceArtwork(
  sourceId: string,
  fileId: string,
  thumbnail: string,
  active: () => boolean,
): Promise<string | null> {
  const key = JSON.stringify(['artwork', sourceId, fileId, thumbnail])
  if (cache.has(key)) return cache.get(key)!
  return serializeRemotePreview(async () => {
    if (!active()) return null
    if (cache.has(key)) return cache.get(key)!
    try {
      const value = await nativeCall<string>('source_artwork', { sourceId, fileId, thumbnail: thumbnail || null })
      if (!/^data:image\/(png|jpeg|webp);base64,/.test(value) || value.length > 12 * 1024 * 1024) return null
      remember(key, value)
      return value
    } catch {
      return null
    }
  })
}
