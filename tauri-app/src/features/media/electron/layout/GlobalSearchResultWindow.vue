<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { virtualCardRange } from '@/features/library/electron/virtualCardRange'

const props = defineProps<{ count: number; layout: 'files' | 'posters' | 'links'; split?: boolean }>()
const element = ref<HTMLElement>()
const isGrid = computed(() => props.layout !== 'files')
const columns = ref(1)
const stride = ref(82)
const gap = ref(0)
const top = ref(0)
const height = ref(600)
let scroller: HTMLElement | undefined
let observer: ResizeObserver | undefined
let frame: number | undefined

const range = computed(() => {
  const rows = Math.ceil(props.count / columns.value)
  if (top.value >= rows * stride.value) return { start: props.count, end: props.count, top: rows * stride.value, bottom: 0 }
  if (top.value + height.value <= 0) return { start: 0, end: 0, top: 0, bottom: rows * stride.value }
  return virtualCardRange(props.count, columns.value, stride.value, top.value, height.value + Math.min(0, top.value))
})
const windowStyle = computed(() => {
  const empty = range.value.start === range.value.end
  const trailingGap = props.count ? gap.value : 0
  return {
    gridTemplateColumns: isGrid.value ? `repeat(${columns.value}, minmax(0, 1fr))` : undefined,
    gridAutoRows: `${stride.value - gap.value}px`,
    paddingTop: `${range.value.top - (empty && range.value.top ? trailingGap : 0)}px`,
    paddingBottom: `${range.value.bottom - (empty && range.value.bottom ? trailingGap : 0)}px`,
  }
})

let layoutDirty = true
let measuredWidth = -1

function measure(measureLayout = false) {
  const grid = element.value
  if (!grid || !scroller) return
  const width = grid.clientWidth
  if (measureLayout || layoutDirty || width !== measuredWidth) {
    layoutDirty = false
    measuredWidth = width
    if (isGrid.value && width > 0) {
      const style = getComputedStyle(grid)
      const minimum = Number.parseFloat(style.getPropertyValue('--gs-grid-min')) || 140
      gap.value = Number.parseFloat(style.rowGap) || 0
      columns.value = Math.max(1, Math.floor((width + gap.value) / (minimum + gap.value)))
      const cardWidth = (width - (columns.value - 1) * gap.value) / columns.value
      const linkHeight = Number.parseFloat(style.getPropertyValue('--gs-link-height')) || 176
      // Posters need room for the 2:3 image, title, source line and border.
      stride.value = (props.layout === 'links' ? linkHeight : (cardWidth - 2) * 1.5 + 47) + gap.value
    }
    height.value = scroller.clientHeight || 600
  }
  const viewport = scroller.getBoundingClientRect()
  top.value = viewport.top + scroller.clientTop - grid.getBoundingClientRect().top
}

function scheduleMeasure(relayout = false) {
  if (relayout) layoutDirty = true
  if (frame !== undefined) return
  frame = requestAnimationFrame(() => {
    frame = undefined
    measure(false)
  })
}
const scheduleScrollMeasure = () => scheduleMeasure(false)
const scheduleLayoutMeasure = () => scheduleMeasure(true)

function observeViewport() {
  const grid = element.value
  scroller?.removeEventListener('scroll', scheduleScrollMeasure)
  observer?.disconnect()
  scroller = grid?.closest<HTMLElement>('.gs-split-left, .gs-split-right, .gs-page-body') ?? undefined
  if (!grid || !scroller) return
  layoutDirty = true
  scroller.addEventListener('scroll', scheduleScrollMeasure, { passive: true })
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(scheduleLayoutMeasure)
    for (const target of new Set([grid, scroller, grid.closest('.gs-section, .ph-group'), grid.closest('.gs-page-results, .ph-results-section')])) {
      if (target) observer.observe(target)
    }
  }
  measure(true)
}

function reveal(index: number, offset?: number) {
  if (!scroller || !element.value || index < 0 || index >= props.count) return
  measure(true)
  const row = Math.floor(index / columns.value) * stride.value
  if (offset !== undefined) scroller.scrollTop += row - top.value - offset
  else if (row < top.value) scroller.scrollTop += row - top.value
  else if (row + stride.value - gap.value > top.value + height.value) scroller.scrollTop += row + stride.value - gap.value - top.value - height.value
  measure(false)
}

onMounted(observeViewport)
watch(() => props.split, observeViewport, { flush: 'post' })
watch(() => props.layout, () => measure(true), { flush: 'post' })
onBeforeUnmount(() => {
  scroller?.removeEventListener('scroll', scheduleScrollMeasure)
  observer?.disconnect()
  if (frame !== undefined) cancelAnimationFrame(frame)
})
defineExpose({ reveal })
</script>

<template>
  <div ref="element" class="gs-result-window" :style="windowStyle">
    <slot :start="range.start" :end="range.end" />
  </div>
</template>

<style scoped>
.gs-result-window {
  display: grid;
}
</style>
