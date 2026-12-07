import { computed, onMounted, onUnmounted, ref } from 'vue'

export const FILE_PREVIEW_MARGIN_PX = 200

let sharedObserver: ReturnType<typeof createPreviewObserver> | undefined

function createPreviewObserver() {
  const callbacks = new Map<Element, (isNear: boolean) => void>()
  const observer = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      callbacks.get(target)?.(isIntersecting)
    }
  }, { rootMargin: FILE_PREVIEW_MARGIN_PX + 'px' })

  function remove(target: Element) {
    if (!callbacks.delete(target)) return
    observer.unobserve(target)
    if (callbacks.size === 0) sharedObserver = undefined
  }

  return {
    observe(target: Element, update: (isNear: boolean) => void) {
      callbacks.set(target, update)
      observer.observe(target)
      return () => remove(target)
    },
  }
}

export function useFilePreviewVisibility(deferArtwork: () => boolean | undefined) {
  const root = ref<HTMLElement>()
  const nearViewport = ref(false)
  const visited = ref(false)
  const focused = ref(false)
  const inRange = computed(() => nearViewport.value || focused.value)
  const showArtwork = computed(() => !deferArtwork() || inRange.value)
  const loadPreview = computed(() => inRange.value || !deferArtwork() && visited.value)
  let stop: (() => void) | undefined

  onMounted(() => {
    if (!root.value) return
    sharedObserver ??= createPreviewObserver()
    stop = sharedObserver.observe(root.value, (isNear) => {
      nearViewport.value = isNear
      if (isNear) visited.value = true
    })
  })
  onUnmounted(() => stop?.())

  function focusIn() { focused.value = true }
  function focusOut(event: FocusEvent) {
    if (event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget)) return
    focused.value = false
  }

  return { root, showArtwork, loadPreview, focusIn, focusOut }
}
