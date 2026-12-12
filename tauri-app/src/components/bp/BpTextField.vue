<script setup lang="ts">
import { computed, ref } from 'vue'
import BpIcon from './BpIcon.vue'

const props = withDefaults(
  defineProps<{
    modelValue?: string
    label?: string
    placeholder?: string
    type?: 'text' | 'password' | 'email' | 'url' | 'number'
    error?: string
    disabled?: boolean
    readonly?: boolean
    autocomplete?: string
    autofocus?: boolean
  }>(),
  {
    modelValue: '',
    label: undefined,
    placeholder: '',
    type: 'text',
    error: undefined,
    disabled: false,
    readonly: false,
    autocomplete: undefined,
    autofocus: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  enter: []
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

const showPassword = ref(false)
const inputType = computed(() => (props.type === 'password' && showPassword.value ? 'text' : props.type))
</script>

<template>
  <label class="bp-field" :class="{ 'has-error': Boolean(error), 'is-disabled': disabled }">
    <span v-if="label" class="bp-field__label">{{ label }}</span>
    <span class="bp-field__wrap">
      <input
        class="bp-field__input"
        :type="inputType"
        :value="modelValue"
        :placeholder="placeholder"
        :disabled="disabled"
        :readonly="readonly"
        :autocomplete="autocomplete"
        :autofocus="autofocus"
        :aria-invalid="Boolean(error) || undefined"
        @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
        @keydown.enter="emit('enter')"
        @focus="emit('focus', $event)"
        @blur="emit('blur', $event)"
      />
      <button
        v-if="type === 'password'"
        type="button"
        class="bp-field__toggle"
        :aria-label="showPassword ? '隐藏密码' : '显示密码'"
        :disabled="disabled"
        @click="showPassword = !showPassword"
      >
        <BpIcon :name="showPassword ? 'eyeOff' : 'eye'" size="sm" />
      </button>
    </span>
    <span v-if="error" class="bp-field__error" role="alert">{{ error }}</span>
  </label>
</template>

<style scoped>
.bp-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.bp-field__label {
  font-size: var(--bp-type-supporting-size);
  font-weight: var(--bp-weight-medium);
  color: var(--bp-text-secondary);
}

.bp-field__wrap {
  position: relative;
  display: flex;
  align-items: center;
  height: var(--bp-input-height);
  border: var(--bp-stroke-hairline) solid var(--bp-border-strong);
  border-radius: var(--bp-radius-sm);
  background: var(--bp-surface-subtle);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.bp-field__wrap:hover {
  border-color: var(--bp-text-tertiary);
}

.bp-field__wrap:focus-within {
  border-color: var(--bp-brand-primary);
  box-shadow: 0 0 0 1px var(--bp-brand-primary);
}

.bp-field.has-error .bp-field__wrap {
  border-color: var(--bp-status-danger);
  box-shadow: 0 0 0 1px var(--bp-status-danger);
}

.bp-field.is-disabled {
  opacity: var(--bp-disabled-opacity);
}

.bp-field__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 var(--bp-space-3);
  border: 0;
  background: transparent;
  color: var(--bp-text-primary);
  font-family: var(--bp-font-sans);
  font-size: var(--bp-type-body-size);
  outline: none;
}

.bp-field__input::placeholder {
  color: var(--bp-text-tertiary);
}

.bp-field__toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-right: 4px;
  border: 0;
  border-radius: var(--bp-radius-xs);
  background: transparent;
  color: var(--bp-text-secondary);
  cursor: pointer;
}

.bp-field__toggle:hover:not(:disabled) {
  background: var(--bp-surface-hover);
  color: var(--bp-text-primary);
}

.bp-field__error {
  font-size: var(--bp-type-caption-size);
  color: var(--bp-status-danger);
}
</style>
