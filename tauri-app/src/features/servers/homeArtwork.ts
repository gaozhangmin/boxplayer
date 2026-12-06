import type { Account } from '../sources/contracts'
import { serverArtwork } from '../sources/serverMetadata'

export function homeArtworkKey(account: Account, path: string) {
  return JSON.stringify([account.id, account.providerId, account.baseUrl, account.userId, path])
}

export function createHomeArtwork() {
  const completed = new Map<string, string>()
  const pending = new Map<string, { controller: AbortController; result: Promise<string>; readers: number }>()

  function start(account: Account, path: string, key: string) {
    const controller = new AbortController()
    const entry = { controller, readers: 0, result: serverArtwork(account, path, controller.signal).then(url => {
      if (controller.signal.aborted) {
        URL.revokeObjectURL(url)
        throw controller.signal.reason
      }
      completed.set(key, url)
      return url
    }).finally(() => {
      if (pending.get(key) === entry) pending.delete(key)
    }) }
    pending.set(key, entry)
    return entry
  }

  async function read(account: Account, path: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const key = homeArtworkKey(account, path)
    const url = completed.get(key)
    if (url) return url
    const entry = pending.get(key) ?? start(account, path, key)
    entry.readers++
    const release = () => {
      entry.readers--
      if (entry.readers === 0 && pending.get(key) === entry) {
        pending.delete(key)
        entry.controller.abort()
      }
    }
    signal.addEventListener('abort', release, { once: true })
    try {
      return await entry.result
    } finally {
      signal.removeEventListener('abort', release)
      if (!signal.aborted) release()
    }
  }

  function retain(keys: () => Set<string>) {
    if (!completed.size && !pending.size) return
    const retained = keys()
    for (const [key, entry] of pending) {
      if (retained.has(key)) continue
      pending.delete(key)
      entry.controller.abort()
    }
    for (const [key, url] of completed) {
      if (retained.has(key)) continue
      completed.delete(key)
      URL.revokeObjectURL(url)
    }
  }

  function cancelPending() {
    for (const entry of pending.values()) entry.controller.abort()
    pending.clear()
  }

  return { read, retain, cancelPending }
}

export interface HomeArtworkSource {
  account: Account
  path: string
  revision: number
  /** The page owns and revokes returned Blob URLs. */
  read: ReturnType<typeof createHomeArtwork>['read']
}
