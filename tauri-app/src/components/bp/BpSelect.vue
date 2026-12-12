<script setup lang="ts">
import BpIcon from './BpIcon.vue'

export interface BpSelectOption {
  value: string | number
  label: string
  disabled?: boolean
}

withDefaults(
  defineProps<{
    modelValue?: string | number
    options?: BpSelectOption[]
    disabled?: boolean
    ariaLabel?: string
  }>(),
  {
    modelValue: undefined,
    options: () => [],
    disabled: false,
    ariaLabel: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  change: [value: string]
}>()

function onChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  emit('update:modelValue', value)
  emit('change', value)
}
</script>

<template>
  <span class="bp-select" :class="{ 'is-disabled': disabled }">
    <select
      class="bp-select__control"
      :value="modelValue"
      :disabled="disabled"
      :aria-label="ariaLabel"
      @change="onChange"
    >
      <slot>
        <option
          v-for="option in options"
          :key="String(option.value)"
          :value="option.value"
          :disabled="option.disabled"
        >
          {{ option.label }}
        </option>
      </slot>
    </select>
    <BpIcon name="chevronDown" size="xs" class="bp-select__chevron" />
  </span>
</template>

<style scoped>
.bp-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 120px;
}

.bp-select.is-disabled {
  opacity: var(--bp-disabled-opacity);
}

.bp-select__control {
  width: 100%;
  height: var(--bp-select-height);
  padding: 0 30px 0 var(--bp-space-3);
  border: var(--bp-stroke-hairline) solid var(--bp-border-strong);
  border-radius: var(--bp-radius-sm);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-primary);
  font-family: var(--bp-font-sans);
  font-size: var(--bp-type-supporting-size);
  appearance: none;
  cursor: pointer;
}

.bp-select__control:focus-visible {
  outline: var(--bp-stroke-focus) solid var(--bp-border-focus);
  outline-offset: 2px;
}

.bp-select__control:disabled {
  cursor: not-allowed;
}

.bp-select__chevron {
  position: absolute;
  right: 10px;
  pointer-events: none;
  color: var(--bp-text-secondary);
}
</style>
