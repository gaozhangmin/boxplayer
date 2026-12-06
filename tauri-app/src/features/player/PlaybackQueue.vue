<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { PlayerSnapshot } from '@/platform/contracts'

const props = defineProps<{ items?: PlayerSnapshot['queue']; currentIndex: number }>()
const emit = defineEmits<{ select: [index: number] }>()

const rowHeight = 32
const overscan = 3
const id = useId()
const optionId = (index: number) => `${id}-${index}`
const viewport = ref<HTMLElement>()
const height = ref(288)
const scrollTop = ref(0)
const activeIndex = ref(0)
const count = computed(() => props.items?.length ?? 0)
const start = computed(() => Math.max(0, Math.floor(scrollTop.value / rowHeight) - overscan))
const end = computed(() => Math.min(count.value, Math.ceil((scrollTop.value + height.value) / rowHeight) + overscan))
const rows = computed(() => props.items?.slice(start.value, end.value))
const activeOption = computed(() => activeIndex.value >= start.value && activeIndex.value < end.value
  ? optionId(activeIndex.value) : undefined)

function readViewport() {
  const element = viewport.value
  if (!element) return
  if (element.clientHeight > 0) height.value = element.clientHeight
  scrollTop.value = element.scrollTop
}

function reveal(index: number, center = false) {
  const element = viewport.value
  if (!element) return
  const top = index * rowHeight
  const currentTop = element.scrollTop
  const nextTop = center ? top - (height.value - rowHeight) / 2
    : Math.max(top + rowHeight - height.value, Math.min(top, currentTop))
  element.scrollTop = Math.max(0, Math.min(nextTop, count.value * rowHeight - height.value))
  scrollTop.value = element.scrollTop
}

function openAtCurrent() {
  readViewport()
  activeIndex.value = Math.max(0, Math.min(props.currentIndex, count.value - 1))
  reveal(activeIndex.value, true)
}

let observer: ResizeObserver | undefined
onMounted(() => {
  openAtCurrent()
  if (viewport.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(readViewport)
    observer.observe(viewport.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => props.items, openAtCurrent, { flush: 'post' })
watch(() => props.currentIndex, (current, previous) => {
  // Follow the current episode until the user scrolls away or moves keyboard focus.
  if (activeIndex.value !== previous || !activeOption.value || !props.items?.[current]) return
  activeIndex.value = current
  reveal(current)
}, { flush: 'post' })

function select(index: number) {
  activeIndex.value = index
  viewport.value?.focus({ preventScroll: true })
  emit('select', index)
}

function navigate(event: KeyboardEvent) {
  if (!count.value || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const page = Math.max(1, Math.floor(height.value / rowHeight))
  const index = activeOption.value ? activeIndex.value : Math.floor(scrollTop.value / rowHeight)
  let next: number
  switch (event.key) {
    case 'ArrowDown': next = index + 1; break
    case 'ArrowUp': next = index - 1; break
    case 'PageDown': next = index + page; break
    case 'PageUp': next = index - page; break
    case 'Home': next = 0; break
    case 'End': next = count.value - 1; break
    case 'Enter':
    case ' ':
      next = index
      if (!event.repeat) select(index)
      break
    default: return
  }
  event.preventDefault()
  event.stopPropagation()
  activeIndex.value = Math.max(0, Math.min(next, count.value - 1))
  reveal(activeIndex.value)
}
</script>

<template>
  <section class="electron-queue-popover" aria-label="播放队列">
    <h2 :id="id">播放队列</h2>
    <div ref="viewport" class="electron-queue-scroll" :role="count ? 'listbox' : undefined"
      :aria-labelledby="count ? id : undefined" :aria-activedescendant="activeOption" :tabindex="count ? 0 : undefined"
      :style="{ '--queue-row-height': rowHeight + 'px' }" @scroll.passive="readViewport" @keydown="navigate">
      <div v-if="count" role="presentation" :style="{ height: count * rowHeight + 'px', paddingTop: start * rowHeight + 'px' }" class="electron-queue-rows">
        <button v-for="(item, offset) in rows" :id="optionId(start + offset)" :key="start + offset"
          type="button" role="option" tabindex="-1" class="electron-queue-option"
          :aria-posinset="start + offset + 1" :aria-setsize="count"
          :aria-current="start + offset === currentIndex" :aria-selected="start + offset === currentIndex"
          :data-focused="start + offset === activeIndex"
          :title="item.title" @click="select(start + offset)">{{ item.title }}</button>
      </div>
    </div>
    <p v-if="!count" class="electron-playback-empty">暂无播放列表</p>
  </section>
</template>
