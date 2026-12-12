<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg' | number
    label?: string
    onMedia?: boolean
  }>(),
  {
    size: 'md',
    label: undefined,
    onMedia: false,
  },
)

const pixelSize = computed(() => {
  if (typeof props.size === 'number') return props.size
  if (props.size === 'sm') return 16
  if (props.size === 'lg') return 36
  return 28
})
</script>

<template>
  <div class="bp-loading" :class="{ 'on-media': onMedia }" role="status" :aria-label="label || '加载中'">
    <svg
      class="bp-loading__ring"
      :width="pixelSize"
      :height="pixelSize"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle class="bp-loading__track" cx="12" cy="12" r="9.5" stroke-width="2.25" />
      <path class="bp-loading__arc" d="M21.5 12a9.5 9.5 0 0 0-9.5-9.5" stroke-width="2.25" stroke-linecap="round" />
    </svg>
    <span v-if="label" class="bp-loading__label">{{ label }}</span>
  </div>
</template>

<style scoped>
.bp-loading {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--bp-space-2);
  color: var(--bp-brand-primary);
}

.bp-loading.on-media {
  color: var(--bp-text-on-media);
}

.bp-loading__ring {
  animation: bp-loading-spin 0.85s linear infinite;
}

.bp-loading__track {
  stroke: currentColor;
  opacity: 0.18;
}

.bp-loading__arc {
  stroke: currentColor;
}

.bp-loading__label {
  font-size: var(--bp-type-supporting-size);
  color: var(--bp-text-secondary);
}

.bp-loading.on-media .bp-loading__label {
  color: var(--bp-text-on-media);
}

@keyframes bp-loading-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .bp-loading__ring { animation: none; }
}
</style>
