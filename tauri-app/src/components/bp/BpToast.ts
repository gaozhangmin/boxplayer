import { toast, type ExternalToast } from 'vue-sonner'
import { asAppError } from '@/platform/native'

export type BpToastHandle = string | number | { close?: () => void } | undefined
type ToastMethod = (message: string, options?: ExternalToast) => BpToastHandle

function mountHeadlessNotice(message: string, duration: number) {
  if (typeof document === 'undefined' || !document.body) return
  if (document.querySelector('[data-sonner-toaster]')) return
  const host = document.createElement('div')
  host.className = 'bp-toast-fallback'
  host.setAttribute('role', 'status')
  host.textContent = message
  document.body.appendChild(host)
  if (Number.isFinite(duration) && duration > 0) {
    setTimeout(() => host.remove(), duration)
  }
}

function formatToastMessage(message: unknown): string {
  if (typeof message === 'string') return message === '[object Object]' ? '操作失败，请稍后重试' : message
  return asAppError(message).message
}

function invokeToast(
  kind: 'success' | 'error' | 'warning' | 'info' | 'loading',
  message: string,
  options?: ExternalToast,
): BpToastHandle {
  const normalized = formatToastMessage(message)
  const api = toast as unknown as Record<string, ToastMethod | undefined>
  const fn = api[kind]
  const duration = typeof options?.duration === 'number' ? options.duration : kind === 'error' ? 4000 : 3000
  const merged: ExternalToast = {
    position: 'bottom-right',
    duration,
    ...options,
  }
  mountHeadlessNotice(normalized, duration)
  if (typeof fn === 'function') {
    return fn(normalized, merged)
  }
  if (typeof api.error === 'function' && kind === 'error') {
    return api.error(normalized, merged)
  }
  if (typeof toast === 'function') {
    return (toast as unknown as ToastMethod)(normalized, merged)
  }
  return undefined
}

export const bpToast = {
  success: (message: string, options?: ExternalToast): BpToastHandle => invokeToast('success', message, options),
  error: (message: string, options?: ExternalToast): BpToastHandle => invokeToast('error', message, options),
  warning: (message: string, options?: ExternalToast): BpToastHandle => invokeToast('warning', message, options),
  info: (message: string, options?: ExternalToast): BpToastHandle => invokeToast('info', message, options),
  loading: (message: string, options?: ExternalToast): BpToastHandle => invokeToast('loading', message, options),
  dismiss: (id?: string | number) => {
    const api = toast as unknown as { dismiss?: (id?: string | number) => void }
    api.dismiss?.(id)
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.bp-toast-fallback').forEach((node) => node.remove())
    }
  },
}

export type BpToastAdapter = typeof bpToast
