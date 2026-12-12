<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui'

withDefaults(
  defineProps<{
    modelValue?: boolean
    disabled?: boolean
    ariaLabel?: string
  }>(),
  {
    modelValue: false,
    disabled: false,
    ariaLabel: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()
</script>

<template>
  <SwitchRoot
    class="bp-switch"
    :model-value="modelValue"
    :disabled="disabled"
    :aria-label="ariaLabel"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <SwitchThumb class="bp-switch__thumb" />
  </SwitchRoot>
</template>

<style scoped>
.bp-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 34px;
  height: 20px;
  padding: 2px;
  border: 0;
  border-radius: var(--bp-radius-pill);
  background: var(--bp-switch-off-track);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.bp-switch[data-state='checked'] {
  background: var(--bp-brand-primary);
}

.bp-switch:focus-visible {
  outline: var(--bp-stroke-focus) solid var(--bp-border-focus);
  outline-offset: 2px;
}

.bp-switch:disabled {
  opacity: var(--bp-disabled-opacity);
  cursor: not-allowed;
}

.bp-switch__thumb {
  width: 16px;
  height: 16px;
  border-radius: var(--bp-radius-pill);
  background: var(--bp-switch-thumb);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
  transition: transform 0.15s ease;
}

.bp-switch__thumb[data-state='checked'] {
  transform: translateX(14px);
}

@media (prefers-reduced-motion: reduce) {
  .bp-switch,
  .bp-switch__thumb {
    transition: none;
  }
}
</style>
