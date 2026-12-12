<script setup lang="ts">
import BpIcon from './BpIcon.vue'

const props = withDefaults(
  defineProps<{
    modelValue?: boolean
    indeterminate?: boolean
    disabled?: boolean
    label?: string
  }>(),
  {
    modelValue: false,
    indeterminate: false,
    disabled: false,
    label: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

function toggle() {
  if (props.disabled) return
  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <button
    type="button"
    role="checkbox"
    class="bp-checkbox"
    :class="{ 'is-checked': modelValue, 'is-indeterminate': indeterminate }"
    :aria-checked="indeterminate ? 'mixed' : modelValue"
    :aria-label="label"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="bp-checkbox__box" aria-hidden="true">
      <BpIcon v-if="indeterminate" name="Minus" :size="12" :stroke-width="2.5" />
      <BpIcon v-else-if="modelValue" name="check" :size="12" :stroke-width="2.5" />
    </span>
    <span v-if="$slots.default || label" class="bp-checkbox__label">
      <slot>{{ label }}</slot>
    </span>
  </button>
</template>

<style scoped>
.bp-checkbox {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--bp-text-primary);
  font-family: var(--bp-font-sans);
  font-size: var(--bp-type-body-size);
  cursor: pointer;
}

.bp-checkbox__box {
  width: 16px;
  height: 16px;
  border-radius: var(--bp-radius-xs);
  border: 1.5px solid var(--bp-border-strong);
  background: var(--bp-surface-elevated);
  color: var(--bp-brand-on-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.bp-checkbox:hover:not(:disabled) .bp-checkbox__box {
  border-color: var(--bp-brand-primary);
}

.bp-checkbox.is-checked .bp-checkbox__box,
.bp-checkbox.is-indeterminate .bp-checkbox__box {
  background: var(--bp-brand-primary);
  border-color: var(--bp-brand-primary);
}

.bp-checkbox:focus-visible {
  outline: var(--bp-stroke-focus) solid var(--bp-border-focus);
  outline-offset: 2px;
  border-radius: var(--bp-radius-xs);
}

.bp-checkbox:disabled {
  opacity: var(--bp-disabled-opacity);
  cursor: not-allowed;
}
</style>
