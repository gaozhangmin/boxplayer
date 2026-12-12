<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { StyleValue } from 'vue'
import IconFont from '@/features/files/electron/IconFont.vue'
import { ChevronLeft } from 'lucide-vue-next'
import { t } from '@/features/files/electron/i18n'

const props = defineProps<{
  itemKey: string
  title: string
  backdropStyle?: StyleValue
  playLabel: string
  progress?: number | null
  playDisabled?: boolean
  hasVersion?: boolean
}>()
const emit = defineEmits<{ back: []; play: [] }>()
const content = ref<HTMLElement>()
watch(() => props.itemKey, () => { if (content.value) content.value.scrollTop = 0 })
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
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="media-detail">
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
      <div class="hero-section" :style="backdropStyle">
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
                    <span class="play-button-label">{{ playLabel }}</span>
                  </button>
                  <slot name="versions" />
                </div>
                <slot name="actions" />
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
