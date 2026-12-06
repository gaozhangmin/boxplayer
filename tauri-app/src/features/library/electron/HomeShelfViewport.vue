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
let visible = false
let observer: IntersectionObserver | undefined
let resize: ResizeObserver | undefined
onMounted(() => {
  observer = new IntersectionObserver(async entries => {
    const nextVisible = entries.some(entry => entry.isIntersecting)
    if (nextVisible === visible) return
    visible = nextVisible
    emit('visible', visible)
    // Keep the measured row in the layout after its first appearance.
    // Swapping it back to a placeholder can move the scroll boundary.
    if (visible && !mounted.value) {
      mounted.value = true
      await nextTick()
      const row = host.value?.querySelector('.horizontal-row')
      if (row) row.scrollLeft = props.snapshot.scrollLeft ?? 0
    }
  }, { root: host.value?.closest('.unified-home') || null, rootMargin: '700px 0px' })
  if (host.value) observer.observe(host.value)
  resize = new ResizeObserver(() => {
    // Measure the natural mounted height, including the row's bottom margin.
    // A minimum height here would prevent shorter shelves from ever shrinking.
    const measured = !props.reserveHeight && host.value?.firstElementChild ? host.value.getBoundingClientRect().height : 0
    if (measured > 0) props.snapshot.height = height.value = measured
  })
  if (host.value) resize.observe(host.value)
})
onBeforeUnmount(() => { saveScroll(); observer?.disconnect(); resize?.disconnect(); emit('visible', false) })
</script>
<template><div ref="host" class="home-shelf-viewport" :style="!mounted ? { height: height + 'px' } : reserveHeight ? { minHeight: height + 'px' } : undefined"><slot v-if="mounted" /></div></template>
<style scoped>
/* Keep the shelf margin inside its measured placeholder rather than allowing
   it to collapse through the wrapper when content is mounted. */
.home-shelf-viewport { display: flow-root; min-width: 0; max-width: 100%; }
</style>
