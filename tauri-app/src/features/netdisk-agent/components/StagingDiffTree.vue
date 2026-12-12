<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  AlertTriangle,
  CheckCircle2,
  FolderPlus,
  MoveRight,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-vue-next'
import { useAgentStore } from '../state/useAgentStore'
import type { AgentActionReceiptRecord, AgentPlanActionRecord } from '../types'

const store = useAgentStore()
const l3Confirmed = ref(false)

const plan = computed(() => store.activePlan)
const actions = computed(() => store.activePlanActions)
const receipts = computed(() => store.activePlanReceipts)
const runStatus = computed(() => store.activePlanRun?.status || '')
const selectedSet = computed(() => new Set(store.activeSelectedActionIds))

watch(
  () => plan.value?.id,
  () => {
    l3Confirmed.value = false
  },
)

const receiptByActionId = computed(() => {
  const map = new Map<string, AgentActionReceiptRecord>()
  for (const r of receipts.value) map.set(r.actionId, r)
  return map
})

const hasReconciling = computed(
  () => runStatus.value === 'reconciling' || receipts.value.some(r => r.status === 'reconciling'),
)
const hasSucceededUndoable = computed(() =>
  actions.value.some(a => {
    const r = receiptByActionId.value.get(a.id)
    return r?.status === 'succeeded' && Boolean(a.inverseOpJson)
  }),
)
const allSettled = computed(
  () =>
    actions.value.length > 0 &&
    ['completed', 'partial', 'undone', 'stale'].includes(runStatus.value) &&
    !hasReconciling.value,
)
const selectedL3Count = computed(
  () =>
    actions.value.filter(a => selectedSet.value.has(a.id) && a.permissionLevel === 'L3').length,
)
const canExecuteSelected = computed(() => {
  if (!plan.value || store.executionBusy || store.isRunning) return false
  if (store.activeSelectedActionIds.length === 0) return false
  if (selectedL3Count.value > 0 && !l3Confirmed.value) return false
  return ['awaiting_approval', 'partial'].includes(runStatus.value) || plan.value.status === 'draft'
})

function parseParams(raw: string): Record<string, any> {
  try {
    return JSON.parse(raw) as Record<string, any>
  } catch {
    return {}
  }
}

function actionTitle(action: AgentPlanActionRecord): string {
  const p = parseParams(action.paramsJson)
  switch (action.kind) {
    case 'import_share':
      return `转存所选 ${Array.isArray(p.items) ? p.items.length : 0} 个文件到「${String(p.targetName || p.targetParentId || '')}」`
    case 'mkdir':
      return `新建目录「${String(p.name || '')}」`
    case 'rename':
      return `${String(p.beforeName || p.fileId || '文件')} → ${String(p.newName || '')}`
    case 'move':
      return `移入「${String(p.targetFolderName || p.targetParentId || p.targetDirRef || '')}/」`
    case 'trash':
      return `移入回收站：${String(p.beforeName || p.fileId || '')}`
    default:
      return action.kind
  }
}

function actionIcon(kind: string) {
  if (kind === 'mkdir') return FolderPlus
  if (kind === 'rename') return Pencil
  if (kind === 'move') return MoveRight
  if (kind === 'trash') return Trash2
  return FolderPlus
}

function receiptLabel(status: string | undefined): string {
  if (status === 'succeeded') return '已落地'
  if (status === 'reconciling') return '待核销 reconciling'
  if (status === 'failed') return '失败'
  if (status === 'reverted') return '已撤销'
  if (status === 'running') return '执行中'
  return '待审批'
}

function selectAll() {
  if (!plan.value) return
  store.setPlanActionSelectionBulk(
    plan.value.id,
    actions.value.map(a => a.id),
  )
}

function selectL2Only() {
  if (!plan.value) return
  l3Confirmed.value = false
  store.setPlanActionSelectionBulk(
    plan.value.id,
    actions.value.filter(a => a.permissionLevel !== 'L3').map(a => a.id),
  )
}

function clearSelection() {
  if (!plan.value) return
  l3Confirmed.value = false
  store.setPlanActionSelectionBulk(plan.value.id, [])
}
</script>

<template>
  <div class="na-staging" data-testid="staging-diff-tree">
    <template v-if="plan && actions.length">
      <div class="na-staging-card">
        <div class="na-staging-head">
          <div class="na-staging-titles">
            <strong>{{ plan.title }}</strong>
            <span class="na-hash-pill" :title="plan.planHash">
              hash: {{ plan.planHash.slice(0, 10) }}
            </span>
          </div>
          <span class="na-status-pill" :data-status="runStatus || plan.status">
            {{ runStatus || plan.status }}
          </span>
        </div>

        <p class="na-staging-desc">{{ plan.summary }}</p>
        <p v-if="!allSettled" class="na-staging-desc">重新打开待审批方案后，请重新确认勾选的操作。</p>

        <div class="na-staging-toolbar">
          <button type="button" class="na-tool-link" :disabled="allSettled" @click="selectAll">全选</button>
          <button type="button" class="na-tool-link" :disabled="allSettled" @click="selectL2Only">仅 L2 安全项</button>
          <button type="button" class="na-tool-link" :disabled="allSettled" @click="clearSelection">清空</button>
          <span class="na-sel-count">已选 {{ store.activeSelectedActionIds.length }} / {{ actions.length }}</span>
        </div>

        <ul class="na-diff-list">
          <li
            v-for="action in actions"
            :key="action.id"
            class="na-diff-row"
            :data-receipt="receiptByActionId.get(action.id)?.status || 'pending'"
          >
            <label class="na-diff-check">
              <input
                type="checkbox"
                :checked="selectedSet.has(action.id)"
                :disabled="allSettled || store.executionBusy"
                :data-testid="`diff-checkbox-${action.seq}`"
                @change="store.togglePlanActionSelection(plan.id, action.id)"
              />
              <component :is="actionIcon(action.kind)" :size="13" class="na-kind-icon" />
            </label>

            <div class="na-diff-body">
              <div class="na-diff-top">
                <span class="na-risk-badge" :data-risk="action.permissionLevel">
                  {{ action.permissionLevel }}
                </span>
                <span class="na-diff-label">{{ actionTitle(action) }}</span>
                <span
                  v-if="receiptByActionId.get(action.id)"
                  class="na-rcpt-badge"
                  :data-status="receiptByActionId.get(action.id)!.status"
                >
                  {{ receiptLabel(receiptByActionId.get(action.id)!.status) }}
                </span>
              </div>
              <div v-if="action.kind === 'import_share'" class="na-share-manifest" data-testid="share-import-manifest">
                <p>来源：{{ parseParams(action.targetScopeJson || '{}').sourceId }} · 目标目录 ID：{{ parseParams(action.paramsJson).targetParentId }}</p>
                <ul><li v-for="item in parseParams(action.paramsJson).items || []" :key="item.id">{{ item.name }} · {{ item.size }} B</li></ul>
                <p>仅导入以上所选文件；同名冲突即停止。本次转存暂无自动撤销。</p>
              </div>
              <p
                v-if="receiptByActionId.get(action.id)?.errorMessage"
                class="na-diff-err"
              >
                {{ receiptByActionId.get(action.id)!.errorMessage }}
              </p>
            </div>
          </li>
        </ul>

        <label v-if="selectedL3Count > 0 && !allSettled" class="na-l3-confirm">
          <input v-model="l3Confirmed" type="checkbox" data-testid="l3-confirm-checkbox" />
          <ShieldAlert :size="13" />
          <span>确认将 {{ selectedL3Count }} 项移入回收站（L3，仅限回收站可恢复，非永久删除）</span>
        </label>

        <p v-if="store.executionError" class="na-exec-err" data-testid="staging-exec-error">
          <AlertTriangle :size="13" />
          <span>{{ store.executionError }}</span>
        </p>

        <div class="na-staging-actions">
          <button
            v-if="!allSettled && !hasReconciling"
            type="button"
            class="na-exec-btn"
            :disabled="!canExecuteSelected"
            data-testid="approve-execute-plan-btn"
            @click="store.executeCurrentPlan(plan.id)"
          >
            <CheckCircle2 :size="14" />
            <span>
              {{ store.executionBusy ? '正在 Pre-flight 执行...' : `批准并执行所选 (${store.activeSelectedActionIds.length})` }}
            </span>
          </button>

          <button
            v-if="hasReconciling"
            type="button"
            class="na-reconcile-btn"
            :disabled="store.executionBusy"
            data-testid="reconcile-plan-btn"
            @click="store.reconcileCurrentPlan(plan.id)"
          >
            <RefreshCw :size="14" />
            <span>{{ store.executionBusy ? '回读核销中...' : '回读目录并核销状态' }}</span>
          </button>

          <button
            v-if="hasSucceededUndoable"
            type="button"
            class="na-undo-btn"
            :disabled="store.executionBusy || hasReconciling"
            data-testid="undo-plan-btn"
            :title="hasReconciling ? '请先核销未确认的动作，再撤销' : undefined"
            @click="store.undoCurrentPlan(plan.id)"
          >
            <RotateCcw :size="14" />
            <span>{{ store.executionBusy ? '撤销中...' : '安全撤销 Undo' }}</span>
          </button>
        </div>
      </div>
    </template>

    <template v-else-if="store.activePreview">
      <div class="na-staging-card" data-testid="ws-last-preview">
        <div class="na-staging-head">
          <strong>{{ store.activePreview.summary }}</strong>
          <span class="na-status-pill">只读预览</span>
        </div>
        <ul class="na-diff-list">
          <li v-for="(item, idx) in store.activePreview.items" :key="idx" class="na-diff-row">
            <span class="na-risk-badge" :data-risk="item.riskLevel">{{ item.riskLevel }}</span>
            <span class="na-diff-label">
              {{ item.targetLabel ? `${item.targetLabel}: ` : '' }}{{ item.proposedSummary }}
            </span>
          </li>
        </ul>
      </div>
    </template>

    <div v-else class="na-staging-card empty">
      <p class="na-staging-desc">
        尚未生成整理 Diff 计划。可在左侧选定本地/网盘目录后点击上方 <strong>剧集分季</strong> / <strong>电影归档</strong> / <strong>清理样本</strong> 等 Recipe 一键计算。
      </p>
      <button
        type="button"
        class="na-preview-trigger"
        :disabled="store.isRunning"
        data-testid="ws-run-preview-btn"
        @click="store.previewStagingDryRun()"
      >
        为当前上下文生成只读预览
      </button>
    </div>
  </div>
</template>

<style scoped>
.na-staging {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.na-staging-card {
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.na-staging-head {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.na-staging-titles {
  flex: 1 1 180px;
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.na-staging-titles strong,
.na-staging-head > strong {
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: normal;
}
.na-staging-titles strong {
  flex: 1 1 100%;
}
.na-hash-pill,
.na-status-pill,
.na-risk-badge,
.na-rcpt-badge,
.na-sel-count {
  flex-shrink: 0;
  white-space: nowrap;
}
.na-hash-pill {
  padding: 1px 6px;
  border-radius: var(--bp-radius-xs);
  background: var(--secondary);
  color: var(--muted-text);
  font-family: var(--bp-font-mono);
  font-size: 10px;
}
.na-status-pill {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  background: color-mix(in srgb, var(--primary) 12%, var(--background));
  color: var(--primary);
}
.na-status-pill[data-status='stale'],
.na-status-pill[data-status='reconciling'] {
  background: color-mix(in srgb, #d97706 16%, var(--background));
  color: #b45309;
}
.na-status-pill[data-status='undone'] {
  background: var(--secondary);
  color: var(--muted-text);
}
.na-staging-desc {
  overflow-wrap: anywhere;
  margin: 0;
  font-size: 12px;
  color: var(--muted-text);
  line-height: 1.5;
}
.na-staging-toolbar {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}
.na-tool-link {
  flex-shrink: 0;
  white-space: nowrap;
  word-break: normal;
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--primary);
  font-size: 11px;
  cursor: pointer;
}
.na-tool-link:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.na-sel-count {
  margin-left: auto;
  color: var(--muted-text);
}
.na-diff-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 360px;
  overflow-y: auto;
}
.na-diff-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 8px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--secondary) 40%, var(--background));
  font-size: 12px;
}
.na-diff-row[data-receipt='reverted'] {
  opacity: 0.65;
}
.na-diff-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding-top: 2px;
  cursor: pointer;
}
.na-kind-icon {
  color: var(--muted-text);
}
.na-diff-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.na-diff-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.na-diff-label {
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: normal;
  line-height: 1.4;
}
.na-risk-badge {
  padding: 0 5px;
  border-radius: var(--bp-radius-xs);
  font-size: 10px;
  font-weight: var(--bp-weight-bold);
  background: var(--bp-brand-tint);
  color: var(--bp-brand-primary);
}
.na-risk-badge[data-risk='L3'] {
  background: var(--bp-status-warning-bg);
  color: var(--bp-status-warning);
}
.na-rcpt-badge {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  background: var(--secondary);
}
.na-rcpt-badge[data-status='succeeded'] {
  background: color-mix(in srgb, #16a34a 15%, var(--background));
  color: #15803d;
}
.na-rcpt-badge[data-status='failed'] {
  background: color-mix(in srgb, #dc2626 15%, var(--background));
  color: #b91c1c;
}
.na-diff-err,
.na-exec-err {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: #dc2626;
}
.na-l3-confirm {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 9px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid color-mix(in srgb, #d97706 40%, var(--border));
  background: color-mix(in srgb, #d97706 10%, var(--background));
  font-size: 11px;
  color: #b45309;
}
.na-staging-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.na-exec-btn,
.na-reconcile-btn,
.na-undo-btn,
.na-preview-trigger {
  flex-shrink: 0;
  white-space: nowrap;
  word-break: normal;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 0;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.na-exec-btn,
.na-preview-trigger {
  flex: 1 0 auto;
  background: var(--primary);
  color: #fff;
}
.na-reconcile-btn {
  flex: 1 0 auto;
  background: #d97706;
  color: #fff;
}
.na-undo-btn {
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
}
.na-exec-btn:disabled,
.na-reconcile-btn:disabled,
.na-undo-btn:disabled,
.na-preview-trigger:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
