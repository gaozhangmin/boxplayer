import type { Account } from '../sources/contracts'
import { browseServer, type BrowseRoute, type ServerPage } from './workspace'

const maxRequests = 6
const maxRequestsPerAccount = 2
const requestTimeoutMs = 12_000

async function browseHome(account: Account, route: BrowseRoute, limit: number, session: AbortSignal) {
  const request = new AbortController()
  const cancel = () => request.abort(session.reason)
  session.throwIfAborted()
  session.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(() => request.abort(new Error('服务器请求超时，可以重试')), requestTimeoutMs)
  try {
    const aborted = new Promise<never>((_, reject) => {
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
    })
    return await Promise.race([browseServer(account, route, { limit, signal: request.signal }), aborted])
  } finally {
    clearTimeout(timeout)
    session.removeEventListener('abort', cancel)
  }
}

export function createServerHomeRequestQueue(session: AbortSignal) {
  interface Job {
    accountId: string
    run: () => Promise<void>
    cancel: () => void
  }
  const pending: Job[] = []
  const activeByAccount = new Map<string, number>()
  let active = 0

  session.addEventListener('abort', () => {
    for (const job of pending.splice(0)) job.cancel()
  }, { once: true })

  function dispatch() {
    while (!session.aborted && active < maxRequests) {
      // A slow source may have more work queued, but cannot hold up jobs for another source.
      const index = pending.findIndex(job => (activeByAccount.get(job.accountId) ?? 0) < maxRequestsPerAccount)
      if (index < 0) return
      const job = pending.splice(index, 1)[0]!
      active++
      activeByAccount.set(job.accountId, (activeByAccount.get(job.accountId) ?? 0) + 1)
      void job.run().finally(() => {
        active--
        const remaining = (activeByAccount.get(job.accountId) ?? 1) - 1
        if (remaining) activeByAccount.set(job.accountId, remaining)
        else activeByAccount.delete(job.accountId)
        dispatch()
      })
    }
  }

  return (account: Account, route: BrowseRoute, limit: number) => new Promise<ServerPage>((resolve, reject) => {
    session.throwIfAborted()
    pending.push({
      accountId: account.id,
      run: () => browseHome(account, route, limit, session).then(resolve, reject),
      cancel: () => reject(session.reason),
    })
    dispatch()
  })
}
