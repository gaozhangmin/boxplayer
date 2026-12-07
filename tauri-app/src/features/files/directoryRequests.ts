import type { Account } from '@/features/sources/contracts'

export function directoryConnectionKey(account?: Account) {
  return account && JSON.stringify([account.providerId, account.baseUrl, account.userId, account.deviceId, account.authOrigins])
}

export function createDirectoryRequests() {
  let active: AbortController | undefined
  function cancel() {
    const previous = active
    active = undefined
    previous?.abort()
  }
  return {
    cancel,
    start() {
      cancel()
      active = new AbortController()
      return active.signal
    },
    finish(signal: AbortSignal) {
      if (active?.signal === signal) active = undefined
    },
  }
}
