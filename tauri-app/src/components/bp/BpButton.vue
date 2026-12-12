<script setup lang="ts">
import { computed } from 'vue'
import BpIcon from './BpIcon.vue'

export type BpButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'
export type BpButtonSize = 'sm' | 'md' | 'lg'

const props = withDefaults(
  defineProps<{
    variant?: BpButtonVariant
    size?: BpButtonSize
    type?: 'button' | 'submit' | 'reset'
    disabled?: boolean
    loading?: boolean
    pill?: boolean
    icon?: string
    block?: boolean
  }>(),
  {
    variant: 'secondary',
    size: 'md',
    type: 'button',
    disabled: false,
    loading: false,
    pill: false,
    icon: undefined,
    block: false,
  },
)

const iconSize = computed(() => (props.size === 'sm' ? 14 : 16))
</script>

<template>
  <button
    :type="type"
    class="bp-btn"
    :class="[`bp-btn--${variant}`, `bp-btn--${size}`, { 'is-pill': pill, 'is-block': block, 'is-loading': loading }]"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
  >
    <span v-if="loading" class="bp-btn__spinner" aria-hidden="true" />
    <BpIcon v-else-if="icon" :name="icon" :size="iconSize" class="bp-btn__icon" />
    <span v-if="$slots.default" class="bp-btn__label"><slot /></span>
  </button>
</template>

<style scoped>
.bp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--bp-space-2);
  border: var(--bp-stroke-hairline) solid transparent;
  border-radius: var(--bp-radius-sm);
  font-family: var(--bp-font-sans);
  font-size: var(--bp-type-body-strong-size);
  font-weight: var(--bp-weight-semibold);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.1s ease, opacity 0.14s ease;
}

.bp-btn--sm {
  height: var(--bp-btn-sm);
  padding: 0 var(--bp-space-3);
  font-size: var(--bp-type-supporting-size);
}

.bp-btn--md {
  height: var(--bp-btn-md);
  padding: 0 14px;
}

.bp-btn--lg {
  height: var(--bp-btn-lg);
  padding: 0 var(--bp-space-5);
}

.bp-btn.is-pill {
  border-radius: var(--bp-radius-pill);
}

.bp-btn.is-block {
  width: 100%;
}

.bp-btn--primary {
  background: var(--bp-brand-primary);
  border-color: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary);
}
.bp-btn--primary:hover:not(:disabled) {
  background: var(--bp-brand-primary-hover);
  border-color: var(--bp-brand-primary-hover);
}

.bp-btn--secondary {
  background: var(--bp-surface-subtle);
  border-color: var(--bp-border-subtle);
  color: var(--bp-text-primary);
}
.bp-btn--secondary:hover:not(:disabled) {
  background: var(--bp-surface-hover);
  border-color: var(--bp-border-strong);
}

.bp-btn--outline {
  background: var(--bp-surface-elevated);
  border-color: var(--bp-border-strong);
  color: var(--bp-text-primary);
}
.bp-btn--outline:hover:not(:disabled) {
  background: var(--bp-surface-hover);
}

.bp-btn--ghost {
  background: transparent;
  border-color: transparent;
  color: var(--bp-text-primary);
}
.bp-btn--ghost:hover:not(:disabled) {
  background: var(--bp-surface-hover);
}

.bp-btn--danger {
  background: var(--bp-status-danger);
  border-color: var(--bp-status-danger);
  color: var(--destructive-foreground, #ffffff);
}
.bp-btn--danger:hover:not(:disabled) {
  background: var(--bp-status-danger-hover);
  border-color: var(--bp-status-danger-hover);
}

.bp-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.bp-btn:focus-visible {
  outline: var(--bp-stroke-focus) solid var(--bp-border-focus);
  outline-offset: 2px;
}

.bp-btn:disabled {
  opacity: var(--bp-disabled-opacity);
  cursor: not-allowed;
}

.bp-btn__spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid currentColor;
  border-right-color: transparent;
  animation: bp-btn-spin 0.75s linear infinite;
  flex-shrink: 0;
}

@keyframes bp-btn-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .bp-btn { transition: none; }
  .bp-btn:active:not(:disabled) { transform: none; }
  .bp-btn__spinner { animation: none; }
}
</style>
