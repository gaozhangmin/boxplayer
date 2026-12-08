import type { Account } from '../sources/contracts'
import { browseServer, type BrowseRoute, type ServerPage } from './workspace'

const maxRequests = 6
const maxDirectoryRequests = 4
const maxRequestsPerAccount = 2
const requestTimeoutMs = 12_000

export const homePreviewOutOfView = Symbol('Home preview left the viewport')
type HomeRequestPriority = 'visible' | 'background' | 'prefetch' | 'offscreen'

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
    directory: boolean
    priority: () => HomeRequestPriority
    run: () => Promise<void>
    cancel: (reason: unknown) => void
  }
  const pending: Job[] = []
  const running = new Set<Job>()
  const activeByAccount = new Map<string, number>()
  let active = 0, activeDirectories = 0
  let preferVisible = true
  let checkingViewport = false
  let releasingPreview: Job | undefined

  session.addEventListener('abort', () => {
    for (const job of pending.splice(0)) job.cancel(session.reason)
    for (const job of running) job.cancel(session.reason)
  }, { once: true })

  function prioritiesChanged() {
    if (session.aborted || checkingViewport || !pending.length) return
    checkingViewport = true
    // A single observer delivery can mark several shelves as entering or leaving.
    queueMicrotask(() => {
      checkingViewport = false
      dispatch()
      releaseOffscreenPreview()
    })
  }

  function releaseOffscreenPreview() {
    if (session.aborted || releasingPreview) return
    for (const next of pending) {
      if (next.directory || next.priority() !== 'visible') continue
      const accountFull = (activeByAccount.get(next.accountId) ?? 0) >= maxRequestsPerAccount
      if (!accountFull && active < maxRequests) continue
      let prefetch: Job | undefined
      let offscreen: Job | undefined
      for (const job of running) {
        if (job.directory || (accountFull && job.accountId !== next.accountId)) continue
        const priority = job.priority()
        if (priority === 'offscreen') {
          offscreen = job
          break
        }
        if (priority === 'prefetch') prefetch ??= job
      }
      const job = offscreen ?? prefetch
      if (job) {
        releasingPreview = job
        job.cancel(homePreviewOutOfView)
        return
      }
    }
  }

  function dispatch() {
    while (!session.aborted && active < maxRequests) {
      let visibleIndex = -1, backgroundIndex = -1, prefetchIndex = -1
      for (let i = 0; i < pending.length; i++) {
        const job = pending[i]!
        const priority = job.priority()
        if (priority === 'offscreen') {
          pending.splice(i--, 1)
          job.cancel(homePreviewOutOfView)
          continue
        }
        if ((activeByAccount.get(job.accountId) ?? 0) >= maxRequestsPerAccount ||
            (job.directory && activeDirectories >= maxDirectoryRequests)) continue
        if (priority === 'visible' && visibleIndex < 0) visibleIndex = i
        if (priority === 'background' && backgroundIndex < 0) backgroundIndex = i
        if (priority === 'prefetch' && prefetchIndex < 0) prefetchIndex = i
        if (visibleIndex >= 0 && backgroundIndex >= 0) break
      }
      const useVisible = visibleIndex >= 0 && (preferVisible || backgroundIndex < 0)
      const index = useVisible ? visibleIndex : backgroundIndex >= 0 ? backgroundIndex : prefetchIndex
      if (index < 0) return
      const job = pending.splice(index, 1)[0]!
      preferVisible = !useVisible
      running.add(job)
      active++
      if (job.directory) activeDirectories++
      activeByAccount.set(job.accountId, (activeByAccount.get(job.accountId) ?? 0) + 1)
      void job.run().finally(() => {
        running.delete(job)
        active--
        if (job.directory) activeDirectories--
        const remaining = (activeByAccount.get(job.accountId) ?? 1) - 1
        if (remaining) activeByAccount.set(job.accountId, remaining)
        else activeByAccount.delete(job.accountId)
        if (releasingPreview === job) {
          releasingPreview = undefined
          preferVisible = true
        }
        dispatch()
        prioritiesChanged()
      })
    }
  }

  function request(account: Account, route: BrowseRoute, limit: number, priority: () => HomeRequestPriority = () => 'background') {
    return new Promise<ServerPage>((resolve, reject) => {
      session.throwIfAborted()
      const controller = new AbortController()
      pending.push({
        accountId: account.id,
        directory: route.kind === 'root',
        priority,
        run: () => browseHome(account, route, limit, controller.signal).then(resolve, reject),
        cancel(reason) {
          controller.abort(reason)
          reject(reason)
        },
      })
      dispatch()
      prioritiesChanged()
    })
  }

  function cancelAccount(accountId: string) {
    const reason = new DOMException('Home source refreshed', 'AbortError')
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i]?.accountId === accountId) pending.splice(i, 1)[0]!.cancel(reason)
    }
    for (const job of running) {
      if (job.accountId === accountId) job.cancel(reason)
    }
    dispatch()
  }

  return Object.assign(request, { cancelAccount, prioritiesChanged })
}
