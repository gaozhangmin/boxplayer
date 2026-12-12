<script setup lang="ts">
import { computed } from 'vue'
import BpIcon from './BpIcon.vue'

const props = withDefaults(
  defineProps<{
    icon?: string
    label: string
    size?: 'sm' | 'md' | 'lg'
    variant?: 'ghost' | 'surface' | 'primary' | 'danger'
    pill?: boolean
    active?: boolean
    disabled?: boolean
    loading?: boolean
    type?: 'button' | 'submit' | 'reset'
  }>(),
  {
    icon: undefined,
    size: 'md',
    variant: 'ghost',
    pill: false,
    active: false,
    disabled: false,
    loading: false,
    type: 'button',
  },
)

const iconSize = computed(() => (props.size === 'sm' ? 16 : props.size === 'lg' ? 20 : 18))
</script>

<template>
  <button
    :type="type"
    class="bp-icon-btn"
    :class="[
      `bp-icon-btn--${size}`,
      `bp-icon-btn--${variant}`,
      { 'is-pill': pill, 'is-active': active },
    ]"
    :aria-label="label"
    :title="label"
    :aria-pressed="active || undefined"
    :disabled="disabled || loading"
  >
    <span v-if="loading" class="bp-icon-btn__spinner" aria-hidden="true" />
    <BpIcon v-else-if="icon" :name="icon" :size="iconSize" />
    <slot v-else />
  </button>
</template>

<style scoped>
.bp-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: var(--bp-stroke-hairline) solid transparent;
  border-radius: var(--bp-radius-sm);
  background: transparent;
  color: var(--bp-text-primary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.1s ease, opacity 0.14s ease;
}

.bp-icon-btn--sm {
  width: var(--bp-btn-sm);
  height: var(--bp-btn-sm);
}

.bp-icon-btn--md {
  width: var(--bp-btn-md);
  height: var(--bp-btn-md);
}

.bp-icon-btn--lg {
  width: var(--bp-btn-lg);
  height: var(--bp-btn-lg);
}

.bp-icon-btn.is-pill {
  border-radius: var(--bp-radius-pill);
}

.bp-icon-btn--surface {
  background: var(--bp-surface-subtle);
  border-color: var(--bp-border-subtle);
}

.bp-icon-btn--primary {
  background: var(--bp-brand-primary);
  border-color: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary);
}

.bp-icon-btn--ghost:hover:not(:disabled),
.bp-icon-btn--surface:hover:not(:disabled) {
  background: var(--bp-surface-hover);
}

.bp-icon-btn--primary:hover:not(:disabled) {
  background: var(--bp-brand-primary-hover);
}

.bp-icon-btn--danger {
  color: var(--bp-status-danger);
}
.bp-icon-btn--danger:hover:not(:disabled) {
  background: var(--bp-status-danger-bg);
}

.bp-icon-btn.is-active {
  background: var(--bp-brand-tint);
  color: var(--bp-brand-primary);
}

.bp-icon-btn:active:not(:disabled) {
  transform: scale(0.94);
  background: var(--bp-surface-pressed);
}

.bp-icon-btn:focus-visible {
  outline: var(--bp-stroke-focus) solid var(--bp-border-focus);
  outline-offset: 2px;
}

.bp-icon-btn:disabled {
  opacity: var(--bp-disabled-opacity);
  cursor: not-allowed;
}

.bp-icon-btn__spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid currentColor;
  border-right-color: transparent;
  animation: bp-icon-spin 0.75s linear infinite;
}

@keyframes bp-icon-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .bp-icon-btn { transition: none; }
  .bp-icon-btn:active:not(:disabled) { transform: none; }
  .bp-icon-btn__spinner { animation: none; }
}
</style>
