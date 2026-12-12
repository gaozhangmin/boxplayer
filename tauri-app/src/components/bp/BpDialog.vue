<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import BpButton from './BpButton.vue'
import BpIconButton from './BpIconButton.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    subtitle?: string
    width?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'max' | number
    showBack?: boolean
    closable?: boolean
    closeOnBackdrop?: boolean
    showFooter?: boolean
    cancelText?: string
    confirmText?: string
    confirmVariant?: 'primary' | 'danger'
    confirmLoading?: boolean
    confirmDisabled?: boolean
    modalClass?: string
  }>(),
  {
    title: '',
    subtitle: undefined,
    width: 'md',
    showBack: false,
    closable: true,
    closeOnBackdrop: true,
    showFooter: false,
    cancelText: '取消',
    confirmText: '确定',
    confirmVariant: 'primary',
    confirmLoading: false,
    confirmDisabled: false,
    modalClass: undefined,
  },
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  close: []
  back: []
  confirm: []
}>()

const panelRef = ref<HTMLElement | null>(null)
let previouslyFocused: HTMLElement | null = null

const dialogMaxWidth = computed(() => {
  if (typeof props.width === 'number') return `${props.width}px`
  if (props.width === 'xs') return 'var(--bp-dialog-xs)'
  if (props.width === 'sm') return 'var(--bp-dialog-sm)'
  if (props.width === 'lg') return 'var(--bp-dialog-lg)'
  if (props.width === 'xl') return 'var(--bp-dialog-xl)'
  if (props.width === 'max') return 'var(--bp-dialog-max)'
  return 'var(--bp-dialog-md)'
})

function close() {
  if (!props.closable || props.confirmLoading) return
  emit('update:open', false)
  emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open && props.closable) {
    event.stopPropagation()
    close()
  }
}

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      previouslyFocused = document.activeElement as HTMLElement | null
      window.addEventListener('keydown', onKeydown)
      await nextTick()
      panelRef.value?.focus()
    } else {
      window.removeEventListener('keydown', onKeydown)
      previouslyFocused?.focus?.()
      previouslyFocused = null
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="bp-dialog-backdrop"
      @mousedown.self="closeOnBackdrop && close()"
    >
      <div
        ref="panelRef"
        class="bp-dialog"
        :class="modalClass"
        role="dialog"
        aria-modal="true"
        :aria-label="title || undefined"
        tabindex="-1"
        :style="{ maxWidth: dialogMaxWidth }"
      >
        <header v-if="title || showBack || closable || $slots.header" class="bp-dialog__header">
          <div class="bp-dialog__header-left">
            <BpIconButton
              v-if="showBack"
              icon="back"
              label="返回"
              size="sm"
              @click="emit('back')"
            />
            <slot name="header">
              <div class="bp-dialog__titles">
                <h2 class="bp-dialog__title">{{ title }}</h2>
                <p v-if="subtitle" class="bp-dialog__subtitle">{{ subtitle }}</p>
              </div>
            </slot>
          </div>
          <BpIconButton
            v-if="closable"
            icon="close"
            label="关闭"
            size="sm"
            class="bp-dialog__close"
            @click="close"
          />
        </header>

        <div class="bp-dialog__body">
          <slot />
        </div>

        <footer v-if="$slots.footer || showFooter" class="bp-dialog__footer">
          <slot name="footer">
            <BpButton variant="secondary" :disabled="confirmLoading" @click="close">
              {{ cancelText }}
            </BpButton>
            <BpButton
              :variant="confirmVariant"
              :loading="confirmLoading"
              :disabled="confirmDisabled"
              @click="emit('confirm')"
            >
              {{ confirmText }}
            </BpButton>
          </slot>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.bp-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--bp-z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--bp-space-6);
  background: var(--bp-surface-scrim);
}

.bp-dialog {
  width: 100%;
  max-height: min(86vh, 760px);
  display: flex;
  flex-direction: column;
  border: var(--bp-stroke-hairline) solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-lg);
  background: var(--bp-surface-overlay);
  color: var(--bp-text-primary);
  box-shadow: var(--bp-elevation-overlay);
  overflow: hidden;
  outline: none;
}

.bp-dialog__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--bp-space-3);
  padding: var(--bp-space-5) var(--bp-space-6) var(--bp-space-3);
  flex-shrink: 0;
}

.bp-dialog__header-left {
  display: flex;
  align-items: center;
  gap: var(--bp-space-2);
  min-width: 0;
  flex: 1;
}

.bp-dialog__titles {
  min-width: 0;
}

.bp-dialog__title {
  margin: 0;
  font-size: var(--bp-type-section-title-size);
  font-weight: var(--bp-type-section-title-weight);
  line-height: var(--bp-type-section-title-lh);
  color: var(--bp-text-primary);
}

.bp-dialog__subtitle {
  margin: 4px 0 0;
  font-size: var(--bp-type-supporting-size);
  color: var(--bp-text-secondary);
}

.bp-dialog__close {
  color: var(--bp-text-secondary);
}

.bp-dialog__body {
  padding: var(--bp-space-2) var(--bp-space-6) var(--bp-space-5);
  overflow: auto;
  flex: 1;
  min-height: 0;
}

.bp-dialog__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--bp-space-2);
  padding: var(--bp-space-3) var(--bp-space-6) var(--bp-space-5);
  border-top: var(--bp-stroke-hairline) solid var(--bp-border-subtle);
  flex-shrink: 0;
}
</style>
