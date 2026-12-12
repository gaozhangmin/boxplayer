import { ref } from 'vue'
import { asAppError, isNative } from '@/platform/native'

/** Errors from an explicit user action belong beside its controls, not in an unhandled promise. */
export function useAgentActionFeedback() {
  const actionError = ref('')
  let latest = 0
  async function reportAction(label: string, action: () => Promise<unknown>) {
    const sequence = ++latest
    actionError.value = ''
    try { await action() }
    catch (cause) {
      if (sequence !== latest) return
      actionError.value = isNative()
        ? `${label}失败：${asAppError(cause).message}。请重试。`
        : `${label}需要桌面服务。请在 BoxPlayer 桌面应用中重试。`
    }
  }
  return { actionError, reportAction }
}
