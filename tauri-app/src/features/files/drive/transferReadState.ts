import { onMounted, onUnmounted, reactive, watch } from 'vue'
import { asAppError } from '@/platform/native'
import { t } from '@/features/files/electron/i18n'

export const transferReadState = () => reactive({
  hasRead: false, pending: false, confirmedRefresh: false, problem: '', notice: '',
})
export type TransferReadState = ReturnType<typeof transferReadState>

export function transferReadMessage(cause: unknown) {
  const detail = asAppError(cause).message
  return typeof detail === 'string' && detail && detail !== '[object Object]' ? detail : t('transfer.readUnknown')
}

export function transferReadOK(state?: TransferReadState) {
  if (state) { state.hasRead = true; state.problem = ''; state.confirmedRefresh = false }
}

// A new sample begins after the previous read settles, not on a fixed interval.
// After a hard read failure, wait for an explicit retry or a return to this tab.
export function useVisibleTransferReads(
  active: () => boolean, realtime: boolean, state: TransferReadState,
  read: (fresh: boolean) => Promise<unknown>, invalidate: () => void,
) {
  let enabled = false, generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: Promise<unknown> | undefined

  function schedule(epoch: number) {
    if (realtime && enabled && generation === epoch && !state.problem) {
      clearTimeout(timer); timer = setTimeout(() => { void sample(false) }, 1000)
    }
  }
  function sample(fresh: boolean): Promise<unknown> {
    if (!enabled) return Promise.resolve()
    if (current) return current
    const epoch = generation
    // A foreground action (such as drilling into an upload group) owns its read.
    if (state.pending) { schedule(epoch); return Promise.resolve() }
    clearTimeout(timer)
    const job = read(fresh).finally(() => {
      if (epoch !== generation) return
      current = undefined
      schedule(epoch)
    })
    current = job
    return job
  }
  function sync() {
    const next = active() && document.visibilityState !== 'hidden'
    if (next === enabled) return
    enabled = next; generation++; clearTimeout(timer); current = undefined
    invalidate(); state.pending = false
    if (next) void sample(true)
  }
  onMounted(() => { watch(active, sync); document.addEventListener('visibilitychange', sync); sync() })
  onUnmounted(() => {
    enabled = false; generation++; clearTimeout(timer); invalidate()
    document.removeEventListener('visibilitychange', sync)
  })
  return () => sample(true)
}
