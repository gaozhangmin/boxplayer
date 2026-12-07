<script lang="ts">
const retainedOffscreenShelves = new Set<() => void>()
const offscreenShelfLimit = 2
</script>

<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref } from 'vue'
const props = defineProps<{ landscape?: boolean; reserveHeight?: boolean; snapshot: { height?: number; scrollLeft?: number } }>()
const emit = defineEmits<{ (event: 'visible', visible: boolean): void }>()
const host = ref<HTMLElement>()
const mounted = ref(false)
const height = ref(props.snapshot.height ?? (props.landscape ? 260 : 340))
function saveScroll() {
  const row = host.value?.querySelector('.horizontal-row')
  if (row) props.snapshot.scrollLeft = row.scrollLeft
}
function measureHeight() {
  const element = host.value
  if (!mounted.value || props.reserveHeight || !element?.firstElementChild) return
  const measured = element.getBoundingClientRect().height
  if (measured > 0) props.snapshot.height = height.value = measured
}
let visible = false
let observer: IntersectionObserver | undefined
let resize: ResizeObserver | undefined

function evict() {
  saveScroll()
  measureHeight()
  mounted.value = false
}

function keepMounted() {
  retainedOffscreenShelves.delete(evict)
}

function retainOffscreen() {
  if (visible || !mounted.value || !host.value || host.value.contains(document.activeElement)) return
  retainedOffscreenShelves.add(evict)
  if (retainedOffscreenShelves.size <= offscreenShelfLimit) return
  const oldest = retainedOffscreenShelves.values().next().value!
  retainedOffscreenShelves.delete(oldest)
  oldest()
}

function onFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && host.value?.contains(event.relatedTarget)) return
  void nextTick(retainOffscreen)
}

onMounted(() => {
  observer = new IntersectionObserver(async entries => {
    const nextVisible = entries.some(entry => entry.isIntersecting)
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
      await nextTick()
      const row = host.value?.querySelector('.horizontal-row')
      if (row) row.scrollLeft = props.snapshot.scrollLeft ?? 0
    }
  }, { root: host.value?.closest('.unified-home') || null, rootMargin: '700px 0px' })
  if (host.value) observer.observe(host.value)
  // The measured wrapper includes the row's bottom margin.
  resize = new ResizeObserver(measureHeight)
  if (host.value) resize.observe(host.value)
})
onBeforeUnmount(() => { keepMounted(); saveScroll(); observer?.disconnect(); resize?.disconnect(); emit('visible', false) })
</script>
<template><div ref="host" class="home-shelf-viewport" :style="!mounted ? { height: height + 'px' } : reserveHeight ? { minHeight: height + 'px' } : undefined" @focusin="keepMounted" @focusout="onFocusOut"><slot v-if="mounted" /></div></template>
<style scoped>
/* Keep the shelf margin inside its measured placeholder rather than allowing
   it to collapse through the wrapper when content is mounted. */
.home-shelf-viewport { display: flow-root; min-width: 0; max-width: 100%; }
</style>
