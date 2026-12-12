import { nextTick, onScopeDispose, ref } from 'vue'
import { copyToClipboard } from './adapters/share'

type Kind = 'details' | 'link'
type Phase = 'idle' | 'pending' | 'copied' | 'manual'

/** Clipboard denial must not require generating a new public link. */
export function useMediaShareCopy() {
  const kind = ref<Kind>('details')
  const phase = ref<Phase>('idle')
  let revision = 0

  function reset() {
    revision++
    phase.value = 'idle'
  }
  onScopeDispose(reset)

  async function copy(requested: Kind, text: string, getField: () => HTMLTextAreaElement | null) {
    if (!text || phase.value === 'pending') return
    const token = ++revision
    const previous = document.activeElement
    kind.value = requested
    phase.value = 'pending'
    try {
      await copyToClipboard(text)
      if (token === revision) phase.value = 'copied'
    } catch {
      if (token !== revision) return
      phase.value = 'manual'
      await nextTick()
      const field = getField()
      if (token !== revision || document.activeElement !== previous || !field?.isConnected) return
      field.focus({ preventScroll: true })
      field.select()
    }
  }
  return { kind, phase, copy, reset }
}
