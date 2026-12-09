import type { Account } from '../sources/contracts'
import { browseServer, serverHomeStatistics, type BrowseRoute, type ServerItem } from './workspace'

const maxRequests = 6
const maxDirectoryRequests = 4
const maxRequestsPerAccount = 2
const requestTimeoutMs = 12_000

export const homePreviewOutOfView = Symbol('Home preview left the viewport')
const homeStatisticsYielded = Symbol('Home statistics yielded to a visible shelf')
type HomeRequestPriority = 'visible' | 'background' | 'prefetch' | 'idle' | 'offscreen'
type EligibleJob = { index: number; lastStarted: number }

async function readHome<T>(read: (signal: AbortSignal) => Promise<T>, session: AbortSignal) {
  const request = new AbortController()
  const cancel = () => request.abort(session.reason)
  session.throwIfAborted()
  session.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(() => request.abort(new Error('服务器请求超时，可以重试')), requestTimeoutMs)
  try {
    const aborted = new Promise<never>((_, reject) => {
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
    })
    return await Promise.race([read(request.signal), aborted])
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
  const lastStartedByAccount = new Map<string, number>()
  let startOrder = 0
  let active = 0, activeDirectories = 0
  let preferVisible = true
  let checkingViewport = false
  let releasingJob: Job | undefined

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
      releaseForVisibleShelf()
    })
  }

  function releaseForVisibleShelf() {
    if (session.aborted || releasingJob) return
    for (const next of pending) {
      if (next.directory || next.priority() !== 'visible') continue
      const accountFull = (activeByAccount.get(next.accountId) ?? 0) >= maxRequestsPerAccount
      if (!accountFull && active < maxRequests) continue
      let prefetch: Job | undefined
      let offscreen: Job | undefined
      let idle: Job | undefined
      for (const job of running) {
        if (job.directory || (accountFull && job.accountId !== next.accountId)) continue
        const priority = job.priority()
        if (priority === 'idle') {
          idle = job
          break
        }
        if (priority === 'offscreen') offscreen ??= job
        if (priority === 'prefetch') prefetch ??= job
      }
      const job = idle ?? offscreen ?? prefetch
      if (job) {
        releasingJob = job
        job.cancel(idle ? homeStatisticsYielded : homePreviewOutOfView)
        return
      }
    }
  }

  function dispatch() {
    while (!session.aborted && active < maxRequests) {
      const eligible: Partial<Record<Exclude<HomeRequestPriority, 'offscreen'>, EligibleJob>> = {}
      for (let i = 0; i < pending.length; i++) {
        const job = pending[i]!
        const priority = job.priority()
        if (priority === 'offscreen') {
          pending.splice(i--, 1)
          job.cancel(homePreviewOutOfView)
          continue
        }
        const accountActive = activeByAccount.get(job.accountId) ?? 0
        if (accountActive >= maxRequestsPerAccount ||
            (job.directory && activeDirectories >= maxDirectoryRequests)) continue
        // During discovery, leave the final slot available for a first read
        // from another account or a preview with viewport demand.
        if (active === maxRequests - 1 && activeDirectories > 0 &&
            accountActive > 0 && !job.directory && priority === 'background') continue
        // Within each priority, give the next slot to the account that waited
        // longest since its last start. Keep FIFO within the same account.
        const lastStarted = lastStartedByAccount.get(job.accountId) ?? 0
        const current = eligible[priority]
        if (!current || lastStarted < current.lastStarted) eligible[priority] = { index: i, lastStarted }
      }
      const useVisible = !!eligible.visible && (preferVisible || !eligible.background)
      const next = useVisible ? eligible.visible : eligible.background ?? eligible.prefetch ?? eligible.idle
      if (!next) return
      const job = pending.splice(next.index, 1)[0]!
      preferVisible = !useVisible
      running.add(job)
      active++
      if (job.directory) activeDirectories++
      activeByAccount.set(job.accountId, (activeByAccount.get(job.accountId) ?? 0) + 1)
      lastStartedByAccount.set(job.accountId, ++startOrder)
      void job.run().finally(() => {
        running.delete(job)
        active--
        if (job.directory) activeDirectories--
        const remaining = (activeByAccount.get(job.accountId) ?? 1) - 1
        if (remaining) activeByAccount.set(job.accountId, remaining)
        else activeByAccount.delete(job.accountId)
        if (releasingJob === job) {
          releasingJob = undefined
          preferVisible = true
        }
        dispatch()
        prioritiesChanged()
      })
    }
  }

  function enqueue<T>(accountId: string, directory: boolean, priority: () => HomeRequestPriority, read: (signal: AbortSignal) => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      session.throwIfAborted()
      const controller = new AbortController()
      pending.push({
        accountId,
        directory,
        priority,
        run: () => readHome(read, controller.signal).then(resolve, reject),
        cancel(reason) {
          controller.abort(reason)
          reject(reason)
        },
      })
      dispatch()
      prioritiesChanged()
    })
  }

  function request(account: Account, route: BrowseRoute, limit: number, priority: () => HomeRequestPriority = () => 'background') {
    return enqueue(account.id, route.kind === 'root', priority, signal => browseServer(account, route, { limit, signal }))
  }

  async function statistics(account: Account, libraries: ServerItem[]) {
    while (true) {
      try {
        return await enqueue(account.id, false, () => 'idle', signal => serverHomeStatistics(account, libraries, signal))
      } catch (cause) {
        if (cause !== homeStatisticsYielded) throw cause
      }
    }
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

  return Object.assign(request, { cancelAccount, prioritiesChanged, statistics })
}
