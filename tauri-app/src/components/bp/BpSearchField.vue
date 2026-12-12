<script setup lang="ts">
import { ref } from 'vue'
import BpIcon from './BpIcon.vue'

const props = withDefaults(
  defineProps<{
    modelValue?: string
    placeholder?: string
    disabled?: boolean
    autofocus?: boolean
    ariaLabel?: string
  }>(),
  {
    modelValue: '',
    placeholder: '搜索',
    disabled: false,
    autofocus: false,
    ariaLabel: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  enter: []
  clear: []
}>()

const inputEl = ref<HTMLInputElement | null>(null)

function clear() {
  emit('update:modelValue', '')
  emit('clear')
  inputEl.value?.focus()
}
</script>

<template>
  <div class="bp-search" :class="{ 'is-disabled': disabled }">
    <BpIcon name="search" size="sm" class="bp-search__icon" />
    <input
      ref="inputEl"
      type="search"
      class="bp-search__input"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :autofocus="autofocus"
      :aria-label="ariaLabel || placeholder"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
      @keydown.enter="emit('enter')"
    />
    <button
      v-if="modelValue"
      type="button"
      class="bp-search__clear"
      aria-label="清空搜索"
      :disabled="disabled"
      @click="clear"
    >
      <BpIcon name="close" size="xs" />
    </button>
  </div>
</template>

<style scoped>
.bp-search {
  display: flex;
  align-items: center;
  gap: var(--bp-space-2);
  height: var(--bp-search-height);
  padding: 0 var(--bp-space-3);
  border: var(--bp-stroke-hairline) solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-pill);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-primary);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.bp-search:focus-within {
  border-color: var(--bp-brand-primary);
  box-shadow: 0 0 0 1px var(--bp-brand-primary);
}

.bp-search.is-disabled {
  opacity: var(--bp-disabled-opacity);
}

.bp-search__icon {
  color: var(--bp-text-secondary);
}

.bp-search__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  background: transparent;
  color: var(--bp-text-primary);
  font-family: var(--bp-font-sans);
  font-size: var(--bp-type-body-size);
  outline: none;
}

.bp-search__input::placeholder {
  color: var(--bp-text-tertiary);
}

.bp-search__input::-webkit-search-cancel-button {
  -webkit-appearance: none;
}

.bp-search__clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: var(--bp-radius-pill);
  background: transparent;
  color: var(--bp-text-secondary);
  cursor: pointer;
  flex-shrink: 0;
}

.bp-search__clear:hover:not(:disabled) {
  background: var(--bp-surface-hover);
  color: var(--bp-text-primary);
}
</style>
