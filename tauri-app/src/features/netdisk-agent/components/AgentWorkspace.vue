<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Archive, Eye, Layers, PanelRightClose, PanelRightOpen, Plus, ShieldCheck } from 'lucide-vue-next'
import { useAgentContextBridge } from '../state/useAgentContextBridge'
import { useAgentStore } from '../state/useAgentStore'
import { tmdbImageUrl } from '@/features/media/electron/utils/tmdb'
import AcquisitionConsoleTab from './AcquisitionConsoleTab.vue'
import AgentComposer from './AgentComposer.vue'
import { useAgentActionFeedback } from './useAgentActionFeedback'
import AgentContextPills from './AgentContextPills.vue'
import AgentMessageStream from './AgentMessageStream.vue'
import AgentRecipeBar from './AgentRecipeBar.vue'
import EvidenceAuditPanel from './EvidenceAuditPanel.vue'
import RecipeManagerModal from './RecipeManagerModal.vue'
import StagingDiffTree from './StagingDiffTree.vue'

const { actionError, reportAction } = useAgentActionFeedback()
const store = useAgentStore()
const bridge = useAgentContextBridge()
const showSessionsMenu = ref(false)
const documentReferences = computed(() => store.activeMessages.flatMap(message =>
  message.parts.flatMap(part => part.type === 'document-references' ? part.references : []),
))
const mediaReferences = computed(() => store.activeMessages.flatMap(message =>
  message.parts.flatMap(part => part.type === 'media-references' ? part.references : []),
))

onMounted(() => {
  void store.init()
  void store.refreshSummary()
})
</script>

<template>
  <section class="na-workspace" aria-label="网盘助手工作区" data-testid="agent-workspace">
    <div class="na-ws-main">
      <header class="na-ws-head">
        <div class="na-ws-left">
          <div class="na-session-picker">
            <button
              type="button"
              class="na-session-btn"
              data-testid="ws-session-switcher"
              @click="showSessionsMenu = !showSessionsMenu"
            >
              <strong>{{ store.activeSession?.title || '网盘助手会话' }}</strong>
              <span class="na-session-count">({{ store.sessions.length }})</span>
            </button>
            <div v-if="showSessionsMenu" class="na-session-popover">
              <div class="na-session-popover-head">
                <span>历史会话</span>
                <button
                  type="button"
                  class="na-mini-btn"
                  @click="reportAction('新建会话', () => store.createSession({ preferredMode: 'workspace' })); showSessionsMenu = false"
                >
                  <Plus :size="12" /> 新建
                </button>
              </div>
              <div class="na-session-items">
                <div
                  v-for="session in store.sessions"
                  :key="session.id"
                  class="na-session-item"
                  :class="{ active: session.id === store.activeSessionId }"
                >
                  <button
                    type="button"
                    class="na-session-select"
                    @click="store.selectSession(session.id); showSessionsMenu = false"
                  >
                    {{ session.title }}
                  </button>
                  <button
                    type="button"
                    class="na-session-archive"
                    title="归档会话"
                    @click="store.archiveSession(session.id)"
                  >
                    <Archive :size="12" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            class="na-mini-btn"
            data-testid="ws-new-session"
            @click="reportAction('新建会话', () => store.createSession({ preferredMode: 'workspace' }))"
          >
            <Plus :size="13" />
            <span>新会话</span>
          </button>
        </div>

        <div class="na-ws-right-actions">
          <button
            type="button"
            class="na-mini-btn"
            data-testid="ws-toggle-right"
            @click="store.workspaceRightOpen = !store.workspaceRightOpen"
          >
            <PanelRightClose v-if="store.workspaceRightOpen" :size="14" />
            <PanelRightOpen v-else :size="14" />
            <span>{{ store.workspaceRightOpen ? '收起控制台' : '展开控制台' }}</span>
          </button>
        </div>
      </header>

      <AgentContextPills
        :context="bridge.activeContext"
        :context-label="bridge.contextLabel"
        :context-locked="bridge.contextLocked"
        :quick-chips="bridge.quickChips"
        :disabled="store.isRunning"
        @toggle-lock="store.toggleContextLock()"
        @select-chip="chip => reportAction('执行快捷操作', () => store.runQuickChip(chip))"
      />

      <AgentRecipeBar />
      <div v-if="store.selectedBranchId" class="na-mini-btn">已选择分支起点 {{ store.selectedBranchId.slice(-8) }}，发送新消息将在此处分支。
        <button type="button" :disabled="store.isRunning" @click="store.selectMessageBranch(null)">返回最新分支</button>
      </div>
      <label v-if="store.branchLeaves.length > 1" class="na-mini-btn">
        会话分支
        <select :value="store.selectedBranchId || ''" :disabled="store.isRunning" @change="store.selectMessageBranch(($event.target as HTMLSelectElement).value || null)">
          <option value="">最新分支</option>
          <option v-for="leaf in store.branchLeaves" :key="leaf.id" :value="leaf.id">{{ leaf.role === 'user' ? '提问' : '回复' }} · {{ leaf.id.slice(-8) }}</option>
        </select>
      </label>

      <div
        v-if="store.mcpApprovalAlerts.length"
        class="na-schedule-alerts"
        data-testid="ws-mcp-alerts"
      >
        <div
          v-for="alert in store.mcpApprovalAlerts"
          :key="alert.planId"
          class="na-schedule-alert-row"
        >
          <span>外部 MCP（{{ alert.clientName }}）提交待审批方案「{{ alert.title }}」（{{ alert.actionCount }} 项）</span>
          <div class="na-schedule-alert-actions">
            <button
              type="button"
              class="na-mini-btn primary"
              data-testid="ws-open-mcp-approval"
              @click="store.openMcpApprovalSession(alert)"
            >
              前往审批 Diff
            </button>
            <button
              type="button"
              class="na-mini-btn"
              @click="store.dismissMcpApprovalAlert(alert.planId)"
            >
              忽略
            </button>
          </div>
        </div>
      </div>

      <div
        v-if="store.pendingScheduleAlerts.length"
        class="na-schedule-alerts"
        data-testid="ws-schedule-alerts"
      >
        <div
          v-for="alert in store.pendingScheduleAlerts"
          :key="JSON.stringify([alert.scheduleId, alert.slotKey])"
          class="na-schedule-alert-row"
        >
          <span>定时巡检「{{ alert.recipeTitle }}」已到点（仅生成待审批 Diff）</span>
          <div class="na-schedule-alert-actions">
            <button
              type="button"
              class="na-mini-btn primary"
              data-testid="ws-open-schedule-diff"
              @click="store.openScheduleDueDiff(alert)"
            >
              生成待审批 Diff
            </button>
            <button
              type="button"
              class="na-mini-btn"
              @click="store.dismissScheduleAlert(alert.scheduleId, alert.slotKey)"
            >
              忽略
            </button>
          </div>
        </div>
      </div>

      <div v-if="store.lastRescanNotice" class="na-rescan-banner" data-testid="ws-rescan-notice">
        {{ store.lastRescanNotice }}
      </div>

      <AgentMessageStream
        :messages="store.activeMessages"
        :plans="store.activeDetail?.plans"
        :runs="store.activeDetail?.runs"
        :branch-disabled="store.isRunning"
        @fork="store.selectMessageBranch"
        empty-title="网盘助手工作区"
        empty-hint="左侧连续对话，右侧可勾选审批 Staging Diff（支持安全撤销 Undo）、查看 MediaScout 获取队列与运行证据。"
      />

      <p v-if="actionError" role="alert" class="na-action-error" data-testid="agent-action-error">{{ actionError }}</p>
      <AgentComposer
        v-model="store.activeDraft"
        :active-model="store.activeModel"
        :available-models="store.availableByokModels"
        :selected-provider-override="store.activeProviderOverrideId"
        :running="store.isRunning"
        @update:selected-provider-override="val => store.setSessionProviderOverride(val)"
        @submit="reportAction('发送消息', () => store.sendPrompt(undefined, { preferredMode: 'workspace' }))"
        @stop="store.stopActiveRun()"
      />
    </div>

    <RecipeManagerModal v-if="store.recipeManagerOpen" @close="store.recipeManagerOpen = false" />

    <aside v-if="store.workspaceRightOpen" class="na-ws-panel" data-testid="ws-right-panel">
      <div class="na-ws-tabs" role="tablist">
        <button
          type="button"
          :class="{ active: store.workspaceRightTab === 'staging' }"
          data-testid="ws-tab-staging"
          role="tab"
          :aria-selected="store.workspaceRightTab === 'staging'"
          @click="store.workspaceRightTab = 'staging'"
        >
          <Eye :size="13" />
          <span>方案 Diff</span>
          <span v-if="store.pendingStagingCount > 0" class="na-tab-badge">
            {{ store.pendingStagingCount }}
          </span>
        </button>
        <button
          type="button"
          :class="{ active: store.workspaceRightTab === 'acquisition' }"
          data-testid="ws-tab-acquisition"
          role="tab"
          :aria-selected="store.workspaceRightTab === 'acquisition'"
          @click="store.workspaceRightTab = 'acquisition'"
        >
          <Layers :size="13" />
          <span>获取与巡检</span>
          <span v-if="store.scoutActiveRunCount + store.scoutUnreadNotifications > 0" class="na-tab-badge">
            {{ store.scoutActiveRunCount + store.scoutUnreadNotifications }}
          </span>
        </button>
        <button
          type="button"
          :class="{ active: store.workspaceRightTab === 'evidence' }"
          data-testid="ws-tab-evidence"
          role="tab"
          :aria-selected="store.workspaceRightTab === 'evidence'"
          @click="store.workspaceRightTab = 'evidence'"
        >
          <ShieldCheck :size="13" />
          <span>运行证据</span>
        </button>
        <button type="button" role="tab" data-testid="ws-tab-references"
          :class="{ active: store.workspaceRightTab === 'references' }"
          :aria-selected="store.workspaceRightTab === 'references'"
          @click="store.workspaceRightTab = 'references'">
          <span>关联预览</span>
        </button>
      </div>

      <div v-if="store.workspaceRightTab === 'staging'" class="na-ws-tab-body">
        <StagingDiffTree />
      </div>

      <div v-else-if="store.workspaceRightTab === 'acquisition'" class="na-ws-tab-body no-pad">
        <AcquisitionConsoleTab />
      </div>

      <div v-else-if="store.workspaceRightTab === 'evidence'" class="na-ws-tab-body">
        <EvidenceAuditPanel />
      </div>
      <div v-else class="na-ws-tab-body" data-testid="ws-document-references">
        <p v-if="!documentReferences.length && !mediaReferences.length">当前会话暂无文档引用片段或影视匹配。</p>
        <article v-for="(reference, index) in documentReferences" :key="index">
          <strong>{{ reference.fileName }}</strong>
          <p>{{ reference.location }} · {{ reference.sectionTitle }}</p>
          <p>{{ reference.snippet }}</p>
        </article>
        <article v-for="(reference, index) in mediaReferences" :key="`media-${index}`">
          <img v-if="reference.posterPath && /^\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/.test(reference.posterPath)" :src="tmdbImageUrl(reference.posterPath, 'w185')" :alt="reference.title" width="92" loading="lazy">
          <strong>{{ reference.title }} <span v-if="reference.year">({{ reference.year }})</span></strong>
          <p>TMDB {{ reference.mediaType }} #{{ reference.tmdbId }}</p>
          <p v-if="reference.beforeName">{{ reference.beforeName }} → {{ reference.proposedName }}</p>
        </article>
      </div>
    </aside>
  </section>
</template>

<style scoped>
.na-action-error{margin:4px 12px;padding-left:8px;border-left:2px solid var(--color-danger-light-4,#c63b39);color:var(--foreground);font-size:13px;line-height:1.4}
.na-workspace {
  container: agent-workspace / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, min(420px, 45%));
  grid-auto-rows: minmax(0, 1fr);
  min-width: 0;
  height: 100%;
  min-height: 0;
  background: var(--background);
  color: var(--foreground);
}
.na-ws-main {
  container: agent-conversation / inline-size;
  grid-column: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.na-ws-main:only-child {
  grid-column: 1 / -1;
}
.na-ws-head {
  flex-shrink: 0;
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
}
.na-ws-left,
.na-ws-right-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.na-ws-left {
  flex: 1;
  min-width: 0;
}
.na-ws-right-actions {
  flex-shrink: 0;
}
.na-session-picker {
  position: relative;
  flex: 1;
  min-width: 0;
}
.na-session-btn {
  width: 100%;
  min-width: 0;
}
.na-session-btn strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.na-mini-btn,
.na-session-count {
  flex-shrink: 0;
}
.na-session-btn,
.na-mini-btn {
  white-space: nowrap;
  word-break: normal;
}
.na-session-btn svg,
.na-mini-btn svg {
  flex-shrink: 0;
}
.na-session-btn,
.na-mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 12px;
  cursor: pointer;
}
.na-session-count {
  color: var(--muted-text);
  font-size: 11px;
}
.na-session-popover {
  position: absolute;
  top: 36px;
  left: 0;
  width: min(260px, 85cqw);
  max-height: 320px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--background);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
  z-index: 30;
}
.na-session-popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  font-weight: 600;
}
.na-session-items {
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.na-schedule-alerts {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, #f59e0b 10%, var(--background));
}
.na-schedule-alert-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.na-schedule-alert-row > span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: normal;
}
.na-schedule-alert-actions {
  flex-shrink: 0;
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 6px;
}
.na-mini-btn.primary {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
.na-rescan-banner {
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, #16a34a 12%, var(--background));
  color: #15803d;
  font-size: 12px;
}
.na-session-item {
  display: flex;
  align-items: center;
  border-radius: 6px;
}
.na-session-item.active {
  background: color-mix(in srgb, var(--primary) 12%, var(--background));
}
.na-session-select {
  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  border: 0;
  background: transparent;
  color: var(--foreground);
  text-align: left;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.na-session-archive {
  padding: 6px;
  border: 0;
  background: transparent;
  color: var(--muted-text);
  cursor: pointer;
}
.na-ws-panel {
  min-width: 0;
  border-left: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--secondary);
}
.na-ws-tabs {
  flex-shrink: 0;
  flex-wrap: wrap;
  display: flex;
  border-bottom: 1px solid var(--border);
  background: var(--background);
}
.na-ws-tabs button {
  flex: 1 0 auto;
  white-space: nowrap;
  word-break: normal;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 10px 8px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted-text);
  font-size: 12px;
  cursor: pointer;
}
.na-ws-tabs button.active {
  color: var(--primary);
  border-bottom-color: var(--primary);
  font-weight: 600;
}
.na-tab-badge {
  padding: 0 5px;
  border-radius: 999px;
  background: var(--primary);
  color: #fff;
  font-size: 10px;
}
.na-ws-tab-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.na-ws-tab-body.no-pad {
  padding: 0;
  overflow: hidden;
}
.na-staging-box,
.na-evidence-section {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.na-staging-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
}
.na-preview-only-pill {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--primary) 14%, transparent);
  color: var(--primary);
}
.na-staging-note,
.na-staging-empty {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--muted-text);
}
.na-preview-trigger {
  align-self: flex-start;
  padding: 6px 12px;
  border: 0;
  border-radius: 6px;
  background: var(--primary);
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}
.na-preview-trigger:disabled {
  opacity: 0.5;
}
.na-last-preview ul,
.na-evidence-list {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}
.na-last-preview li {
  display: flex;
  align-items: center;
  gap: 6px;
}
.na-risk {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--border);
}
.na-evidence-section h3 {
  margin: 0;
  font-size: 13px;
}
.na-evidence-list li {
  border-top: 1px solid var(--border);
  padding-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.na-evidence-list code {
  font-size: 11px;
  color: var(--muted-text);
}
.na-run-err {
  color: #dc2626;
  font-size: 11px;
}
@container agent-conversation (max-width: 620px) {
  .na-schedule-alert-row {
    flex-direction: column;
    align-items: flex-start;
  }
  .na-schedule-alert-actions {
    max-width: 100%;
  }
}
</style>
