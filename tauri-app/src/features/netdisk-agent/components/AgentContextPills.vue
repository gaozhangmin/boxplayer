<script setup lang="ts">
import { FolderOpen, Lock, LockOpen, Sparkles } from 'lucide-vue-next'
import type { AgentContextSnapshot, AgentQuickChip } from '../types'

defineProps<{
  context: AgentContextSnapshot | null
  contextLabel: string
  contextLocked: boolean
  quickChips: AgentQuickChip[]
  disabled?: boolean
  hideLock?: boolean
}>()

const emit = defineEmits<{
  toggleLock: []
  selectChip: [chip: AgentQuickChip]
}>()
</script>

<template>
  <div class="na-context-block">
    <div class="na-context-row">
      <span class="na-context-pill" :title="contextLabel">
        <FolderOpen :size="13" />
        <span class="na-context-text">{{ contextLabel }}</span>
        <span v-if="context?.selectedItems?.length" class="na-count-pill">
          已选 {{ context.selectedItems.length }} 项
        </span>
      </span>

      <button
        v-if="!hideLock"
        type="button"
        class="na-lock-btn"
        :class="{ locked: contextLocked }"
        :title="contextLocked ? '已锁定当前上下文，切换目录不覆盖；点击解锁' : '跟随当前目录变化；点击锁定上下文'"
        :aria-pressed="contextLocked"
        data-testid="agent-context-lock"
        @click="emit('toggleLock')"
      >
        <Lock v-if="contextLocked" :size="12" />
        <LockOpen v-else :size="12" />
        <span>{{ contextLocked ? '已锁定' : '跟随目录' }}</span>
      </button>
    </div>

    <div v-if="quickChips.length" class="na-chip-row">
      <button
        v-for="chip in quickChips"
        :key="chip.id"
        type="button"
        class="na-chip-btn"
        :disabled="disabled"
        :data-chip-id="chip.id"
        @click="emit('selectChip', chip)"
      >
        <Sparkles :size="12" />
        <span>{{ chip.label }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.na-context-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--secondary);
}
.na-context-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.na-context-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  color: var(--foreground);
}
.na-context-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.na-count-pill {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--primary) 16%, transparent);
  color: var(--primary);
  font-size: 11px;
  font-weight: 600;
}
.na-lock-btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--muted-text);
  font-size: 11px;
  cursor: pointer;
}
.na-lock-btn.locked {
  border-color: var(--primary);
  color: var(--primary);
  background: color-mix(in srgb, var(--primary) 10%, var(--background));
}
.na-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.na-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font-size: 11px;
  cursor: pointer;
}
.na-chip-btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}
.na-chip-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
