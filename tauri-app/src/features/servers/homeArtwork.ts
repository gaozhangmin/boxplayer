import type { Account } from '../sources/contracts'
import { serverArtwork, type ArtworkDimensions } from '../sources/serverMetadata'

interface ArtworkEntry {
  controller: AbortController
  readers: number
  result: Promise<string>
  url?: string
}

export function createHomeArtwork() {
  const entries = new Map<string, ArtworkEntry>()

  function start(account: Account, path: string, key: string, rendition?: ArtworkDimensions) {
    const controller = new AbortController()
    const load = rendition
      ? serverArtwork(account, path, controller.signal, rendition)
      : serverArtwork(account, path, controller.signal)
    const entry: ArtworkEntry = {
      controller,
      readers: 0,
      result: load.then(url => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(url)
          throw controller.signal.reason
        }
        entry.url = url
        return url
      }).catch(error => {
        if (entries.get(key) === entry) entries.delete(key)
        throw error
      }),
    }
    entries.set(key, entry)
    return entry
  }

  async function read(account: Account, path: string, signal: AbortSignal, rendition?: ArtworkDimensions) {
    signal.throwIfAborted()
    const key = JSON.stringify([account.id, account.providerId, account.baseUrl, account.userId, path, rendition?.width, rendition?.height])
    const entry = entries.get(key) ?? start(account, path, key, rendition)
    entry.readers++
    const release = () => {
      entry.readers--
      if (entry.readers !== 0 || entries.get(key) !== entry) return
      entries.delete(key)
      if (entry.url) URL.revokeObjectURL(entry.url)
      else entry.controller.abort()
    }
    signal.addEventListener('abort', release, { once: true })
    try {
      const url = await entry.result
      signal.throwIfAborted()
      return url
    } catch (error) {
      signal.removeEventListener('abort', release)
      if (!signal.aborted) release()
      throw error
    }
  }

  function cancelPending() {
    for (const [key, entry] of entries) {
      if (entry.url) continue
      entries.delete(key)
      entry.controller.abort()
    }
  }

  return { read, cancelPending }
}

export interface HomeArtworkSource {
  account: Account
  path: string
  revision: number
  /** Keep the signal active while rendering the URL. Aborting releases this consumer. */
  read: ReturnType<typeof createHomeArtwork>['read']
}
