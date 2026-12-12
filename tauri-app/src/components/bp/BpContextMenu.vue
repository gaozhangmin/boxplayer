<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import BpIcon from './BpIcon.vue'

export interface BpContextMenuItem {
  key: string
  label: string
  icon?: string
  danger?: boolean
  disabled?: boolean
  checked?: boolean
  dividerBefore?: boolean
}

const props = withDefaults(
  defineProps<{
    open: boolean
    x?: number
    y?: number
    items: BpContextMenuItem[]
    minWidth?: number
  }>(),
  {
    x: 0,
    y: 0,
    minWidth: 196,
  },
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  select: [key: string]
  close: []
}>()

const menuRef = ref<HTMLElement | null>(null)

const positionStyle = computed(() => {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const estimatedW = Math.max(props.minWidth, 210)
  const estimatedH = Math.min(props.items.length * 36 + 16, 420)
  const left = Math.max(8, Math.min(props.x, vw - estimatedW - 8))
  const top = Math.max(8, Math.min(props.y, vh - estimatedH - 8))
  return {
    left: `${left}px`,
    top: `${top}px`,
    minWidth: `${props.minWidth}px`,
  }
})

function close() {
  emit('update:open', false)
  emit('close')
}

function choose(item: BpContextMenuItem) {
  if (item.disabled) return
  emit('select', item.key)
  close()
}

function onPointerDown(event: PointerEvent) {
  const target = event.target as Node | null
  if (menuRef.value && target && menuRef.value.contains(target)) return
  close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      window.addEventListener('pointerdown', onPointerDown, true)
      window.addEventListener('keydown', onKeydown)
    } else {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeydown)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="menuRef"
      class="bp-context-menu"
      role="menu"
      :style="positionStyle"
      @contextmenu.prevent
    >
      <template v-for="item in items" :key="item.key">
        <div v-if="item.dividerBefore" class="bp-context-menu__divider" role="separator" />
        <button
          type="button"
          role="menuitem"
          class="bp-context-menu__item"
          :class="{ 'is-danger': item.danger, 'is-checked': item.checked }"
          :disabled="item.disabled"
          @click="choose(item)"
        >
          <BpIcon v-if="item.icon" :name="item.icon" size="sm" class="bp-context-menu__icon" />
          <span class="bp-context-menu__label">{{ item.label }}</span>
          <BpIcon v-if="item.checked" name="check" size="sm" class="bp-context-menu__check" />
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.bp-context-menu {
  position: fixed;
  z-index: var(--bp-z-menu);
  display: flex;
  flex-direction: column;
  padding: 6px;
  border: var(--bp-stroke-hairline) solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface-overlay);
  color: var(--bp-text-primary);
  box-shadow: var(--bp-elevation-overlay);
}

.bp-context-menu__divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--bp-border-subtle);
}

.bp-context-menu__item {
  display: flex;
  align-items: center;
  gap: var(--bp-space-2);
  width: 100%;
  min-height: var(--bp-menu-item-height);
  padding: 0 var(--bp-space-3);
  border: 0;
  border-radius: var(--bp-radius-sm);
  background: transparent;
  color: var(--bp-text-primary);
  font-family: var(--bp-font-sans);
  font-size: var(--bp-type-body-size);
  text-align: left;
  cursor: pointer;
}

.bp-context-menu__item:hover:not(:disabled),
.bp-context-menu__item:focus-visible {
  background: var(--bp-surface-hover);
  outline: none;
}

.bp-context-menu__item.is-danger {
  color: var(--bp-status-danger);
}

.bp-context-menu__item.is-danger:hover:not(:disabled) {
  background: var(--bp-status-danger-bg);
}

.bp-context-menu__item:disabled {
  opacity: var(--bp-disabled-opacity);
  cursor: not-allowed;
}

.bp-context-menu__icon {
  color: currentColor;
  flex-shrink: 0;
}

.bp-context-menu__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bp-context-menu__check {
  color: var(--bp-brand-primary);
  flex-shrink: 0;
}
</style>
