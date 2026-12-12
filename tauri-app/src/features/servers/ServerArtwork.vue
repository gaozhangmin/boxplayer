<script lang="ts">
const visibilityCallbacks = new Map<Element, (entry: IntersectionObserverEntry) => void>()
let artworkObserver: IntersectionObserver | undefined

function observeArtwork(target: Element, callback: (entry: IntersectionObserverEntry) => void) {
  const observer = artworkObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) visibilityCallbacks.get(entry.target)?.(entry)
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
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, useTemplateRef, watch } from 'vue'
import type { Account } from '../sources/contracts'
import { isLocalCoverData } from './cover'
import { serverArtwork, type ArtworkDimensions } from '../sources/serverMetadata'
import type { HomeArtworkSource } from './homeArtwork'
const props = defineProps<{ account?: Account; path?: string; alt?: string; folderFallback?: boolean; deferUntilVisible?: boolean; fitToCard?: boolean; homeSource?: HomeArtworkSource; readArtwork?: HomeArtworkSource['read'] }>()
const artwork = useTemplateRef<HTMLElement>('artwork')
const slots = defineSlots<{ fallback?: () => unknown }>()
const active = ref(true)
const visible = ref(false)
let cardRect: DOMRectReadOnly | undefined

function preferredRendition(account: Account, path: string): ArtworkDimensions | undefined {
  if ((!props.homeSource && !props.fitToCard) || !cardRect || !/^(?:emby|jellyfin)$/.test(account.providerId) ||
      !/^Items\/[^/]+\/Images\/(?:Primary|Backdrop|Thumb)\?maxWidth=/.test(path)) return
  const scale = window.devicePixelRatio || 1
  const bucket = (value: number) => Math.ceil(value * scale / 32) * 32
  const width = bucket(cardRect.width), height = bucket(cardRect.height)
  if (width > 0 && height > 0 && width <= 1920 && height <= 1920) return {width, height}
}
const observesVisibility = computed(() => props.deferUntilVisible && !slots.fallback && typeof IntersectionObserver !== 'undefined')
// The card's image box stays mounted as the placeholder and image replace each other.
watch(() => active.value && observesVisibility.value ? artwork.value?.parentElement : undefined, (element, _, onCleanup) => {
  if (!element) return
  const stop = observeArtwork(element, entry => {
    if (props.homeSource || props.fitToCard) cardRect = entry.boundingClientRect
    visible.value = entry.isIntersecting
  })
  onCleanup(() => {
    stop()
    cardRect = undefined
    visible.value = false
  })
}, { flush: 'post' })

const url = ref('')
let releaseArtwork: (() => void) | undefined
function clear() {
  releaseArtwork?.()
  releaseArtwork = undefined
  url.value = ''
}
onActivated(() => { active.value = true })
onDeactivated(() => {
  active.value = false
  if (props.homeSource || releaseArtwork) clear()
})

const identity = computed((previous?: readonly unknown[]) => {
  const { account = props.account, path = props.path, read = props.readArtwork } = props.homeSource ?? {}
  const source = [account?.id, account?.baseUrl, account?.userId, account?.providerId, path, read]
  return previous && source.every((part, index) => part === previous[index]) ? previous : source
})
const canRead = computed(() => !observesVisibility.value || visible.value)
watch([identity, canRead, active, () => props.homeSource?.revision], async ([source, inView, shown], [previous], onCleanup) => {
  if (source !== previous) clear()
  if (!shown || url.value) return
  const account = props.homeSource?.account ?? props.account
  const path = props.homeSource?.path ?? props.path
  const read = props.homeSource?.read ?? props.readArtwork
  if (!account || (path && isLocalCoverData(path))) {
    url.value = path || ''
    return
  }
  if (!inView || !path || path.startsWith('data:') || /(?:[?&])(?:api_key|token|x-plex-token|authorization)=/i.test(path)) return
  const controller = new AbortController()
  let pending = true
  onCleanup(() => { if (pending) controller.abort() })
  try {
    const load = read ?? serverArtwork
    const rendition = preferredRendition(account, path)
    const value = rendition
      ? await load(account, path, controller.signal, rendition)
      : await load(account, path, controller.signal)
    if (controller.signal.aborted || !active.value) {
      if (read) controller.abort()
      else URL.revokeObjectURL(value)
    } else {
      releaseArtwork = read ? () => controller.abort() : () => URL.revokeObjectURL(value)
      url.value = value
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
  <img v-if="url" ref="artwork" :src="url" :alt="alt || ''" loading="lazy" decoding="async" @error="clear" />
  <span v-else-if="homeSource" ref="artwork" hidden />
  <span v-else-if="!$slots.fallback" ref="artwork" class="server-art-fallback" role="img" :aria-label="alt || '暂无封面'"><Folder v-if="folderFallback" :size="56" aria-hidden="true"/><MediaPosterPlaceholder v-else/></span>
  <slot v-else name="fallback" />
</template>
<style scoped>
.server-art-fallback { display:grid; place-items:center; width:100%; height:100%; background:var(--secondary); color:var(--primary,#34a86f); font-size:32px }
img { width:100%; height:100%; object-fit:cover }
</style>
