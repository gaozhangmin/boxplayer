<script lang="ts">
const visibilityCallbacks = new Map<Element, (visible: boolean) => void>()
let artworkObserver: IntersectionObserver | undefined

function observeArtwork(target: Element, callback: (visible: boolean) => void) {
  const observer = artworkObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) visibilityCallbacks.get(entry.target)?.(entry.isIntersecting)
  }, { rootMargin: '160px 0px' })
  visibilityCallbacks.set(target, callback)
  observer.observe(target)
  return () => {
    visibilityCallbacks.delete(target)
    observer.unobserve(target)
    if (visibilityCallbacks.size === 0) {
      observer.disconnect()
      artworkObserver = undefined
    }
  }
}
</script>

<script setup lang="ts">
import MediaPosterPlaceholder from '../library/electron/MediaPosterPlaceholder.vue'
import { Folder } from 'lucide-vue-next'
import { computed, ref, useTemplateRef, watch, onBeforeUnmount } from 'vue'
import type { Account } from '../sources/contracts'
import { isLocalCoverData } from './cover'
import { serverArtwork } from '../sources/serverMetadata'
const props = defineProps<{ account?: Account; path?: string; alt?: string; folderFallback?: boolean; deferUntilVisible?: boolean }>()
const artwork = useTemplateRef<HTMLElement>('artwork')
const slots = defineSlots<{ fallback?: () => unknown }>()
const visible = ref(false)
const observesVisibility = computed(() => props.deferUntilVisible && !slots.fallback && typeof IntersectionObserver !== 'undefined')
// The card's image box stays mounted as the placeholder and image replace each other.
watch(() => observesVisibility.value ? artwork.value?.parentElement : undefined, (element, _, onCleanup) => {
  if (!element) return
  const stop = observeArtwork(element, inView => { visible.value = inView })
  onCleanup(() => {
    stop()
    visible.value = false
  })
}, { flush: 'post' })

const url = ref('')
let ownsBlob = false
function clear() {
  if (ownsBlob && url.value.startsWith('blob:')) URL.revokeObjectURL(url.value)
  url.value = ''
  ownsBlob = false
}

const identity = computed((previous?: (string | undefined)[]) => {
  const source = [props.account?.id, props.account?.baseUrl, props.account?.userId, props.account?.providerId, props.path]
  return previous && source.every((part, index) => part === previous[index]) ? previous : source
})
const canRead = computed(() => !observesVisibility.value || visible.value)
watch([identity, canRead], async ([source, inView], [previous], onCleanup) => {
  if (source !== previous) clear()
  if (url.value) return
  const { account, path } = props
  if (!account || (path && isLocalCoverData(path))) {
    url.value = path || ''
    return
  }
  if (!inView || !path || path.startsWith('data:') || /(?:[?&])(?:api_key|token|x-plex-token|authorization)=/i.test(path)) return
  const controller = new AbortController()
  let pending = true
  onCleanup(() => { if (pending) controller.abort() })
  try {
    const value = await serverArtwork(account, path, controller.signal)
    if (controller.signal.aborted) URL.revokeObjectURL(value)
    else {
      url.value = value
      ownsBlob = true
    }
  } catch {
    // Keep the accessible fallback when the artwork is unavailable.
  } finally {
    pending = false
  }
}, { immediate: true })
onBeforeUnmount(clear)
</script>
<template>
  <img v-if="url" ref="artwork" :src="url" :alt="alt || ''" loading="lazy" @error="clear" />
  <span v-else-if="!$slots.fallback" ref="artwork" class="server-art-fallback" role="img" :aria-label="alt || '暂无封面'"><Folder v-if="folderFallback" :size="56" aria-hidden="true"/><MediaPosterPlaceholder v-else/></span>
  <slot v-else name="fallback" />
</template>
<style scoped>
.server-art-fallback { display:grid; place-items:center; width:100%; height:100%; background:var(--secondary); color:var(--primary,#34a86f); font-size:32px }
img { width:100%; height:100%; object-fit:cover }
</style>
