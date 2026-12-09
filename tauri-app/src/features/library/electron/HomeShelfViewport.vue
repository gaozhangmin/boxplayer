<script lang="ts">
const retainedOffscreenShelves = new Set<() => void>()
const offscreenShelfLimit = 2

function evictExcessOffscreenShelves() {
  while (retainedOffscreenShelves.size > offscreenShelfLimit) {
    const oldest = retainedOffscreenShelves.values().next().value!
    retainedOffscreenShelves.delete(oldest)
    oldest()
  }
}

type VisibilityHandler = (visible: boolean) => void
type VisibilityGroups = Map<Element | null, {
  observer: IntersectionObserver
  targets: Map<Element, VisibilityHandler>
}>
const nearbyObservers: VisibilityGroups = new Map()
const viewportObservers: VisibilityGroups = new Map()

function observeShelfVisibility(element: Element, handler: VisibilityHandler, viewportOnly = false) {
  const groups = viewportOnly ? viewportObservers : nearbyObservers
  const root = element.closest('.unified-home')
  let group = groups.get(root)
  if (!group) {
    const targets = new Map<Element, VisibilityHandler>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) targets.get(entry.target)?.(entry.isIntersecting)
      // A retained shelf may reenter later in the same scroll batch.
      if (!viewportOnly) evictExcessOffscreenShelves()
    }, { root, rootMargin: viewportOnly ? '0px' : '700px 0px' })
    group = { observer, targets }
    groups.set(root, group)
  }
  const { observer, targets } = group
  targets.set(element, handler)
  observer.observe(element)
  return () => {
    targets.delete(element)
    observer.unobserve(element)
    if (!targets.size) {
      observer.disconnect()
      groups.delete(root)
    }
  }
}

type SizeHandler = (height: number) => void
let sizeObservation: { observer: ResizeObserver; targets: Map<Element, SizeHandler> } | undefined
function observeShelfSize(element: Element, onHeight: SizeHandler) {
  if (!sizeObservation) {
    const targets = new Map<Element, SizeHandler>()
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        targets.get(entry.target)?.(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height)
      }
    })
    sizeObservation = { observer, targets }
  }
  const { observer, targets } = sizeObservation
  targets.set(element, onHeight)
  observer.observe(element, { box: 'border-box' })
  return () => {
    targets.delete(element)
    observer.unobserve(element)
    if (!targets.size) {
      observer.disconnect()
      sizeObservation = undefined
    }
  }
}
</script>

<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref } from 'vue'
const props = defineProps<{ reportViewport?: boolean; landscape?: boolean; reserveHeight?: boolean; snapshot: { height?: number; scrollLeft?: number } }>()
const emit = defineEmits<{ visible: [visible: boolean]; inViewport: [visible: boolean] }>()
const host = ref<HTMLElement>()
const mounted = ref(false)
const height = ref(props.snapshot.height ?? (props.landscape ? 260 : 340))
function saveScroll() {
  const row = host.value?.querySelector('.horizontal-row')
  if (row) props.snapshot.scrollLeft = row.scrollLeft
}
function measureHeight(observedHeight?: number) {
  const element = host.value
  if (!mounted.value || props.reserveHeight || !element?.firstElementChild) return
  const measured = observedHeight ?? element.getBoundingClientRect().height
  if (measured > 0) props.snapshot.height = height.value = measured
}
let visible = false
let stopVisibility: (() => void) | undefined
let stopViewport: (() => void) | undefined
let stopSize: (() => void) | undefined

function evict() {
  saveScroll()
  measureHeight()
  stopSize?.()
  stopSize = undefined
  mounted.value = false
}

function keepMounted() {
  retainedOffscreenShelves.delete(evict)
}

function retainOffscreen() {
  if (visible || !mounted.value || !host.value || host.value.contains(document.activeElement)) return
  retainedOffscreenShelves.add(evict)
}

function onFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && host.value?.contains(event.relatedTarget)) return
  void nextTick(() => {
    retainOffscreen()
    evictExcessOffscreenShelves()
  })
}

onMounted(() => {
  const element = host.value
  if (!element) return
  if (props.reportViewport) {
    stopViewport = observeShelfVisibility(element, visible => emit('inViewport', visible), true)
  }
  stopVisibility = observeShelfVisibility(element, async nextVisible => {
    if (nextVisible === visible) return
    visible = nextVisible
    emit('visible', visible)
    if (!visible) {
      retainOffscreen()
      return
    }
    keepMounted()
    if (!mounted.value) {
      mounted.value = true
      // The wrapper includes the row's bottom margin. Placeholders keep their
      // last measured height without receiving resize notifications.
      stopSize = observeShelfSize(element, measureHeight)
      await nextTick()
      const row = element.querySelector('.horizontal-row')
      if (row) row.scrollLeft = props.snapshot.scrollLeft ?? 0
    }
  })
})
onBeforeUnmount(() => {
  keepMounted()
  saveScroll()
  stopVisibility?.()
  stopViewport?.()
  stopSize?.()
  emit('visible', false)
  if (stopViewport) emit('inViewport', false)
})
</script>
<template><div ref="host" class="home-shelf-viewport" :style="!mounted ? { height: height + 'px' } : reserveHeight ? { minHeight: height + 'px' } : undefined" @focusin="keepMounted" @focusout="onFocusOut"><slot v-if="mounted" /></div></template>
<style scoped>
/* Keep the shelf margin inside its measured placeholder rather than allowing
   it to collapse through the wrapper when content is mounted. */
.home-shelf-viewport { display: flow-root; min-width: 0; max-width: 100%; }
</style>
