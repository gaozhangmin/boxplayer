<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ExternalLink, Maximize2, Plus, Sparkles, X } from 'lucide-vue-next'
import { useAgentContextBridge } from '../state/useAgentContextBridge'
import { useAgentStore } from '../state/useAgentStore'
import type { AgentQuickChip } from '../types'
import AgentComposer from './AgentComposer.vue'
import { useAgentActionFeedback } from './useAgentActionFeedback'
import AgentContextPills from './AgentContextPills.vue'
import AgentMessageStream from './AgentMessageStream.vue'
import AgentRecipeBar from './AgentRecipeBar.vue'
import RecipeManagerModal from './RecipeManagerModal.vue'
import StagingDiffTree from './StagingDiffTree.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    /** Set true inside 840px shared drive window (`sources/App.vue`): renders overlay drawer & delegates execution via agent_handoff. */
    overlayOnly?: boolean
  }>(),
  { overlayOnly: false },
)

const emit = defineEmits<{
  close: []
}>()

const { actionError, reportAction } = useAgentActionFeedback()
const store = useAgentStore()
const bridge = useAgentContextBridge()
const viewportWidth = ref(typeof window === 'undefined' ? 1280 : window.innerWidth)
const overlayDraft = ref('')
const resizing = ref(false)

const isNarrow = computed(() => props.overlayOnly || viewportWidth.value < 960)
const drawerStyle = computed(() =>
  isNarrow.value ? {} : { width: `${store.drawerWidth}px` },
)

function onResizeWindow() {
  viewportWidth.value = window.innerWidth
}

function startDragWidth(event: PointerEvent) {
  if (isNarrow.value) return
  event.preventDefault()
  resizing.value = true
  const startX = event.clientX
  const startWidth = store.drawerWidth

  const onMove = (moveEvent: PointerEvent) => {
    const delta = startX - moveEvent.clientX
    store.setDrawerWidth(startWidth + delta)
  }
  const onUp = () => {
    resizing.value = false
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

async function handoffFromOverlay(prompt?: string) {
  const ctx = bridge.activeContext
  await store.handoffToMainAgent(
    {
      title: ctx?.folderName || ctx?.sourceName || '文件管理器交接',
      prompt: prompt?.trim() || null,
      preferredMode: 'workspace',
      boundContextJson: JSON.stringify(
        ctx || {
          kind: 'source_manager',
          sourceId: null,
          providerId: null,
          folderId: null,
          folderName: null,
          selectedItems: [],
          updatedAt: new Date().toISOString(),
        },
      ),
    },
    { autoSendPrompt: Boolean(prompt?.trim()), externalWindowOnly: true },
  )
  overlayDraft.value = ''
  emit('close')
}

async function handleSelectChip(chip: AgentQuickChip) {
  if (props.overlayOnly) {
    await handoffFromOverlay(chip.kind === 'handoff' ? undefined : chip.prompt)
    return
  }
  await store.runQuickChip(chip)
}

async function handleSend() {
  if (props.overlayOnly) {
    if (!overlayDraft.value.trim()) return
    await handoffFromOverlay(overlayDraft.value)
    return
  }
  await store.sendPrompt()
}

async function handleExpandWorkspace() {
  if (props.overlayOnly) {
    await handoffFromOverlay()
    return
  }
  await store.expandToWorkspace()
}

onMounted(() => {
  window.addEventListener('resize', onResizeWindow)
  void store.init()
})

onUnmounted(() => {
  window.removeEventListener('resize', onResizeWindow)
})
</script>

<template>
  <template v-if="open">
    <div v-if="isNarrow" class="na-overlay-backdrop" @click="emit('close')" />
    <aside
      class="na-drawer"
      :class="{ overlay: isNarrow, resizing }"
      :style="drawerStyle"
      role="complementary"
      aria-label="网盘助手抽屉"
      data-testid="file-agent-drawer"
    >
      <div
        v-if="!isNarrow"
        class="na-resize-handle"
        title="拖拽调整宽度 (320-520px)"
        @pointerdown="startDragWidth"
      />

      <header class="na-drawer-head">
        <div class="na-head-title">
          <Sparkles :size="15" class="na-head-icon" />
          <strong>网盘助手</strong>
          <span v-if="overlayOnly" class="na-overlay-badge">预览交接模式</span>
        </div>
        <div class="na-head-actions">
          <button
            v-if="!overlayOnly"
            type="button"
            class="na-icon-btn"
            title="新建对话"
            data-testid="drawer-new-session"
            @click="reportAction('新建会话', () => store.createSession({ preferredMode: 'drawer' }))"
          >
            <Plus :size="14" />
          </button>
          <button
            type="button"
            class="na-expand-btn"
            :title="overlayOnly ? '在主窗网盘助手中继续处理' : '展开完整网盘助手工作区'"
            data-testid="drawer-expand-workspace"
            @click="reportAction('打开工作区', handleExpandWorkspace)"
          >
            <ExternalLink v-if="overlayOnly" :size="13" />
            <Maximize2 v-else :size="13" />
            <span>{{ overlayOnly ? '主窗继续' : '展开完整工作区' }}</span>
          </button>
          <button
            type="button"
            class="na-icon-btn"
            aria-label="关闭网盘助手"
            data-testid="drawer-close"
            @click="emit('close')"
          >
            <X :size="15" />
          </button>
        </div>
      </header>

      <AgentContextPills
        :context="bridge.activeContext"
        :context-label="bridge.contextLabel"
        :context-locked="bridge.contextLocked"
        :quick-chips="bridge.quickChips"
        :disabled="!overlayOnly && store.isRunning"
        :hide-lock="overlayOnly"
        @toggle-lock="store.toggleContextLock()"
        @select-chip="chip => reportAction('执行快捷操作', () => handleSelectChip(chip))"
      />

      <AgentRecipeBar
        compact
        :overlay-only="overlayOnly"
        @handoff-recipe="prompt => reportAction('移交任务', () => handoffFromOverlay(prompt))"
      />

      <div v-if="overlayOnly" class="na-overlay-info">
        <p>当前处于 840px 文件管理副窗：为了保证单控制面与句柄校验安全，正式任务将在主窗「网盘助手」中执行与追踪。</p>
      </div>

      <template v-else>
        <div v-if="store.selectedBranchId" class="na-overlay-info">
          已选择分支起点 {{ store.selectedBranchId.slice(-8) }}。
          <button type="button" :disabled="store.isRunning" @click="store.selectMessageBranch(null)">返回最新分支</button>
        </div>
        <div
          v-if="store.activePlan && store.activePlanActions.length"
          class="na-drawer-staging-dock"
          data-testid="drawer-staging-dock"
        >
          <StagingDiffTree />
        </div>
        <AgentMessageStream
          :messages="store.activeMessages"
        :plans="store.activeDetail?.plans"
        :runs="store.activeDetail?.runs"
          :branch-disabled="store.isRunning"
          @fork="store.selectMessageBranch"
          empty-title="与当前目录协同"
          empty-hint="我可以基于真实目录内容给出结构摘要、生成可审批整理 Diff，或将找源补全交给 MediaScout。"
        />
      </template>

      <p v-if="actionError" role="alert" class="na-action-error" data-testid="agent-action-error">{{ actionError }}</p>
      <AgentComposer
        v-if="overlayOnly"
        v-model="overlayDraft"
        :active-model="store.activeModel"
        :running="false"
        placeholder="输入要交接给主窗助手处理的任务..."
        submit-label="发往主窗"
        @submit="reportAction('发送消息', handleSend)"
      />
      <AgentComposer
        v-else
        v-model="store.activeDraft"
        :active-model="store.activeModel"
        :available-models="store.availableByokModels"
        :selected-provider-override="store.activeProviderOverrideId"
        :running="store.isRunning"
        @update:selected-provider-override="val => store.setSessionProviderOverride(val)"
        @submit="reportAction('发送消息', handleSend)"
        @stop="store.stopActiveRun()"
      />
    </aside>
    <RecipeManagerModal
      v-if="!overlayOnly && store.recipeManagerOpen"
      @close="store.recipeManagerOpen = false"
    />
  </template>
</template>

<style scoped>
.na-action-error{margin:4px 12px;padding-left:8px;border-left:2px solid var(--color-danger-light-4,#c63b39);color:var(--foreground);font-size:13px;line-height:1.4}
.na-overlay-backdrop {
  position: fixed;
  inset: 0;
  z-index: 44;
  background: rgba(0, 0, 0, 0.35);
}
.na-drawer {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  flex-shrink: 0;
  border-left: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
}
.na-drawer.overlay {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(380px, 92vw);
  z-index: 45;
  box-shadow: -8px 0 28px rgba(0, 0, 0, 0.2);
}
.na-resize-handle {
  position: absolute;
  top: 0;
  left: -3px;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 2;
}
.na-resize-handle:hover,
.na-drawer.resizing .na-resize-handle {
  background: color-mix(in srgb, var(--primary) 45%, transparent);
}
.na-drawer-staging-dock {
  max-height: 270px;
  overflow-y: auto;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--secondary) 60%, var(--background));
}
.na-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--background);
}
.na-head-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
}
.na-head-icon {
  color: var(--primary);
  flex-shrink: 0;
}
.na-overlay-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: var(--muted-text);
}
.na-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.na-icon-btn,
.na-expand-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 11px;
  cursor: pointer;
}
.na-icon-btn {
  padding: 0 6px;
}
.na-expand-btn:hover,
.na-icon-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
}
.na-overlay-info {
  flex: 1;
  padding: 16px 14px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted-text);
}
.na-overlay-info p {
  margin: 0;
}
</style>
