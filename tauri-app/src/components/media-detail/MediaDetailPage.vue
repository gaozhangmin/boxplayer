<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { StyleValue } from 'vue'
import { ChevronLeft, Play } from 'lucide-vue-next'
import { t } from '@/features/files/electron/i18n'
import {
  ambientPaletteCssVars,
  extractAmbientPaletteFromImage,
  extractAmbientPaletteFromUrl,
  type DetailAmbientPalette,
} from './detailAmbientColor'

const props = defineProps<{
  itemKey: string
  title: string
  backdropStyle?: StyleValue
  ambientImageUrl?: string
  playLabel: string
  progress?: number | null
  playDisabled?: boolean
  hasVersion?: boolean
}>()
const emit = defineEmits<{ back: []; play: [] }>()
const content = ref<HTMLElement>()
const heroSection = ref<HTMLElement>()
const ambientPalette = ref<DetailAmbientPalette | null>(null)
let ambientSeq = 0
let backdropObserver: MutationObserver | undefined
let trackedBackdropImg: HTMLImageElement | null = null

const detailAmbientStyle = computed(() => ambientPaletteCssVars(ambientPalette.value))

function applyBackdropElement(img: HTMLImageElement | null) {
  if (!img) return
  const token = ++ambientSeq
  const sample = () => {
    if (token !== ambientSeq) return
    const extracted = extractAmbientPaletteFromImage(img)
    if (extracted) ambientPalette.value = extracted
    else if (img.currentSrc || img.src) {
      void extractAmbientPaletteFromUrl(img.currentSrc || img.src).then((palette) => {
        if (token === ambientSeq && palette) ambientPalette.value = palette
      })
    }
  }
  if (img.complete && img.naturalWidth > 0) {
    sample()
  } else {
    img.addEventListener('load', sample, { once: true })
  }
}

function scanBackdropImage() {
  const img = heroSection.value?.querySelector<HTMLImageElement>('img.hero-backdrop') ?? null
  if (img && img !== trackedBackdropImg) {
    trackedBackdropImg = img
    applyBackdropElement(img)
  }
}

watch(() => props.itemKey, () => {
  if (content.value) content.value.scrollTop = 0
  ambientPalette.value = null
  trackedBackdropImg = null
})

watch(
  () => props.ambientImageUrl,
  async (url) => {
    const token = ++ambientSeq
    const normalized = url?.trim()
    if (!normalized) {
      scanBackdropImage()
      return
    }
    const palette = await extractAmbientPaletteFromUrl(normalized)
    if (token === ambientSeq && palette) ambientPalette.value = palette
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (target?.closest('.electron-modal, [role="dialog"], [aria-modal="true"], .arco-modal-wrapper')) return
    if (document.querySelector('.electron-modal, [role="dialog"][aria-modal="true"], .arco-modal-wrapper')) return
    event.preventDefault()
    event.stopPropagation()
    emit('back')
  }
}
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  scanBackdropImage()
  if (heroSection.value && typeof MutationObserver !== 'undefined') {
    backdropObserver = new MutationObserver(() => scanBackdropImage())
    backdropObserver.observe(heroSection.value, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
  }
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  backdropObserver?.disconnect()
})
</script>

<template>
  <div class="media-detail" :class="{ 'has-ambient-color': Boolean(ambientPalette) }" :style="detailAmbientStyle">
    <header class="detail-header">
      <div class="detail-header-left">
        <button type="button" class="detail-back" :aria-label="t('unified.back')" :title="t('unified.back')" @click="emit('back')">
          <ChevronLeft :size="20" aria-hidden="true" />
        </button>
        <h1 class="detail-back-title" :title="title">{{ title }}</h1>
      </div>
      <div class="detail-header-actions"><slot name="header-actions" /></div>
    </header>
    <div ref="content" class="detail-content">
      <div ref="heroSection" class="hero-section" :style="backdropStyle">
        <slot name="backdrop" />
        <div class="hero-content">
          <div v-if="$slots.poster" class="hero-poster"><slot name="poster" /></div>
          <div class="hero-info">
            <div class="hero-copy"><slot name="summary" /></div>
            <div class="hero-actions">
              <div class="hero-brand-title" :title="title">{{ title }}</div>
              <div class="actions-stack">
                <slot name="play-context" />
                <div class="play-row" :class="{ 'has-version': hasVersion }">
                  <button type="button" class="play-button" :class="{ 'has-resume': progress != null }"
                    :disabled="playDisabled" @click="emit('play')">
                    <span v-if="progress != null" class="play-button-progress" aria-hidden="true"
                      :style="{ width: `${progress}%` }" />
                    <Play :size="16" fill="currentColor" aria-hidden="true" class="play-button-icon" />
                    <span class="play-button-label">{{ playLabel }}</span>
                  </button>
                  <slot name="versions" />
                </div>
                <slot name="actions" />
                <slot name="streams" />
              </div>
            </div>
          </div>
        </div>
      </div>
      <slot />
    </div>
    <slot name="dialogs" />
  </div>
</template>

<style lang="less" src="./media-detail.less"></style>
