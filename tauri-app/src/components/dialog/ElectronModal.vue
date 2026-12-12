<script setup lang="ts">
import {nextTick,onMounted,onUnmounted,ref,watch} from 'vue'
import {X} from 'lucide-vue-next'
import {t} from '@/features/files/electron/i18n'
const props=withDefaults(defineProps<{title?:string;label?:string;width?:number;closable?:boolean;busy?:boolean;dismissWhileBusy?:boolean}>(),{width:520,closable:true})
const canDismiss=()=>!props.busy||props.dismissWhileBusy
const emit=defineEmits<{close:[]}>(),panel=ref<HTMLElement>();let previous:HTMLElement|null=null
const focusableSelector = 'button, input, select, textarea, a[href], summary, [contenteditable="true"], [tabindex]'
const initialEditorSelector = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea'

function tabbables(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>(focusableSelector)]
    .filter(item => item.tabIndex >= 0 && !item.matches(':disabled, input[type="hidden"]')
      && !item.closest('[hidden], [inert], [aria-hidden="true"]')
      && getComputedStyle(item).visibility !== 'hidden'
      && visibleWithin(item, container))
    .sort((a,b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity))
}
function visibleWithin(item: HTMLElement, container: HTMLElement) {
  for (let node: HTMLElement | null = item; node; node = node.parentElement) {
    if (getComputedStyle(node).display === 'none') return false
    if (node === container) break
  }
  return true
}
function focusInitial() {
  const container = panel.value
  if (!container) return
  const items = tabbables(container)
  ;(items.find(item => item.matches(initialEditorSelector)) || items[0] || container).focus({ preventScroll: true })
}
function key(event: KeyboardEvent) {
  const container = panel.value
  if (!container || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (canDismiss()) emit('close')
  } else if (event.key === 'Tab') {
    const items = tabbables(container)
    const index = items.indexOf(container.ownerDocument.activeElement as HTMLElement)
    if (index === -1 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
      event.preventDefault()
      const target = (event.shiftKey ? items.at(-1) : items[0]) || container
      target.focus({ preventScroll: true })
    }
  }
}
onMounted(() => {
  previous = panel.value?.ownerDocument.activeElement as HTMLElement | null
  focusInitial()
})
watch(() => props.busy, async () => {
  const container = panel.value
  if (!container) return
  const doc = container.ownerDocument
  const active = doc.activeElement
  if (active !== container && !container.contains(active)) return
  await nextTick()
  // Disabled form fields can hand focus to the document. Keep it inside the
  // modal, but never steal it from another active element or a nested dialog.
  if (panel.value === container && (doc.activeElement === doc.body || doc.activeElement === container
    || (container.contains(doc.activeElement) && doc.activeElement?.matches(':disabled')))) focusInitial()
}, { flush: 'pre' })
onUnmounted(() => {
  if (previous?.isConnected) previous.focus({ preventScroll: true })
})
</script>
<template><div class="electron-modal-mask" @click.self="canDismiss()&&emit('close')" @keydown="key"><section @click.stop ref="panel" class="electron-modal" role="dialog" aria-modal="true" :aria-label="label||title" :aria-busy="busy || undefined" tabindex="-1" :style="{width:width+'px'}"><header v-if="title" class="electron-modal-header"><strong>{{title}}</strong><button v-if="closable" type="button" :aria-label="t('common.close')" :disabled="!canDismiss()" @click="emit('close')"><X :size="16"/></button></header><div class="electron-modal-body"><slot/></div><footer v-if="$slots.footer" class="electron-modal-footer"><slot name="footer"/></footer></section></div></template>
<style scoped>
.electron-modal-mask{position:fixed;inset:0;z-index:var(--bp-z-modal,1000);background:var(--bp-surface-scrim,rgba(0,0,0,0.38));display:grid;place-items:center;padding:var(--bp-space-4,16px)}.electron-modal{max-width:calc(100vw - 32px);max-height:calc(100vh - 32px);overflow:auto;background:var(--bp-surface-overlay,var(--background));border:var(--bp-stroke-hairline,1px) solid var(--bp-border-subtle,var(--control-border));border-radius:var(--bp-radius-lg,16px);color:var(--bp-text-primary,var(--foreground));box-shadow:var(--bp-elevation-overlay,0 12px 36px rgba(0,0,0,0.22))}.electron-modal-header{min-height:52px;border-bottom:var(--bp-stroke-hairline,1px) solid var(--bp-border-subtle,var(--border));padding:var(--bp-space-4,16px) var(--bp-space-6,24px);display:flex;align-items:center;justify-content:space-between;font-size:var(--bp-type-section-title-size,17px);font-weight:var(--bp-weight-semibold,600)}.electron-modal-header button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:var(--bp-radius-sm,8px);background:transparent;border:0;padding:4px;color:var(--bp-text-secondary,var(--muted-text));cursor:pointer}.electron-modal-header button:hover:not(:disabled){background:var(--bp-surface-hover);color:var(--bp-text-primary)}.electron-modal-body{padding:var(--bp-space-5,20px) var(--bp-space-6,24px)}.electron-modal-footer{border-top:var(--bp-stroke-hairline,1px) solid var(--bp-border-subtle,var(--border));padding:var(--bp-space-3,12px) var(--bp-space-6,24px) var(--bp-space-5,20px);display:flex;gap:var(--bp-space-2,8px);justify-content:flex-end}.electron-modal-footer :deep(button){height:var(--bp-btn-md,34px);padding:0 14px;border-radius:var(--bp-radius-sm,8px);border:1px solid var(--bp-border-subtle);background:var(--bp-surface-subtle);color:var(--bp-text-primary);font-size:var(--bp-type-body-strong-size,14px);font-weight:var(--bp-weight-semibold,600)}.electron-modal-footer :deep(button:hover:not(:disabled)){background:var(--bp-surface-hover)}.electron-modal-footer :deep(button.primary){background:var(--bp-brand-primary);border-color:var(--bp-brand-primary);color:var(--bp-brand-on-primary)}.electron-modal-footer :deep(button.primary:hover:not(:disabled)){background:var(--bp-brand-primary-hover)}
</style>
