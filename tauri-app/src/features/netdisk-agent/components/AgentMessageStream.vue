<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import MarkdownIt from 'markdown-it'
import { AlertTriangle, CheckCircle2, Eye, KeyRound, ShieldAlert, ShieldCheck, Wrench } from 'lucide-vue-next'
import { openAiModelSettings } from '../runtime/modelResolver'
import type { ParsedAgentMessage } from '../state/useAgentStore'
import type { AgentPlanRecord, AgentRunRecord } from '../types'

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
})

function renderMarkdown(text: string): string {
  return md.render(text)
}

const props = defineProps<{
  messages: ParsedAgentMessage[]
  plans?: AgentPlanRecord[]
  runs?: AgentRunRecord[]
  emptyTitle?: string
  emptyHint?: string
  branchDisabled?: boolean
}>()
defineEmits<{ fork: [messageId: string] }>()

const container = ref<HTMLElement>()
const planById = computed(() => new Map((props.plans || []).map(plan => [plan.id, plan])))
const runById = computed(() => new Map((props.runs || []).map(run => [run.id, run])))
const statusLabels: Record<string, string> = {
  planning: '生成中', awaiting_approval: '待审批', executing: '执行中',
  reconciling: '待核销', completed: '已完成', partial: '部分完成',
  failed: '失败', cancelled: '已取消', stale: '已失效', undone: '已撤销',
  rejected: '已驳回', superseded: '已替代', expired: '已过期', draft: '待审批',
}
function previewStatus(part: Extract<ParsedAgentMessage['parts'][number], { type: 'plan-preview' }>): string {
  if (part.previewOnly) return '仅预览'
  const plan = part.planId ? planById.value.get(part.planId) : undefined
  const run = runById.value.get(plan?.runId || part.runId)
  const status = plan && ['rejected', 'superseded', 'expired'].includes(plan.status)
    ? plan.status : run?.status || plan?.status
  return `${statusLabels[status || ''] || '状态待同步'} · ${(part.planHash || '').slice(0, 8)}`
}

watch(
  () => props.messages.map(m => `${m.id}:${m.parts.length}`).join('|'),
  async () => {
    await nextTick()
    if (container.value) {
      container.value.scrollTop = container.value.scrollHeight
    }
  },
  { flush: 'post' },
)
</script>

<template>
  <div ref="container" class="na-stream" data-testid="agent-message-stream">
    <div v-if="!messages.length" class="na-empty">
      <p class="na-empty-title">{{ emptyTitle || '网盘助手已就绪' }}</p>
      <p class="na-empty-hint">
        {{ emptyHint || '你可以询问当前目录文件结构、生成只读预览方案，或委托 MediaScout 找源与追更。' }}
      </p>
    </div>

    <div
      v-for="msg in messages"
      :key="msg.id"
      class="na-msg"
      :class="msg.role === 'user' ? 'na-msg-user' : 'na-msg-assistant'"
      :data-streaming="msg.streaming ? 'true' : 'false'"
    >
      <div class="na-msg-role">
        <span>{{ msg.role === 'user' ? '你' : '网盘助手' }}</span>
        <span v-if="msg.modelId" class="na-model-tag">{{ msg.modelId }}</span>
        <span v-if="msg.streaming" class="na-streaming-dot">生成中...</span>
        <button v-if="!msg.streaming" type="button" :disabled="branchDisabled" @click="$emit('fork', msg.id)">从此处分支</button>
      </div>

      <template v-for="(part, idx) in msg.parts" :key="`${msg.id}-${idx}`">
        <div v-if="part.type === 'text' && part.text && msg.role === 'user'" class="na-text">{{ part.text }}</div>
        <div
          v-else-if="part.type === 'text' && part.text"
          class="na-markdown"
          v-html="renderMarkdown(part.text)"
        />

        <details v-else-if="part.type === 'tool-call'" class="na-tool-card">
          <summary>
            <Wrench :size="12" />
            <span>调用工具：<code>{{ part.toolName }}</code></span>
          </summary>
          <pre class="na-tool-args">{{ part.argsSummary || '{}' }}</pre>
        </details>

        <div v-else-if="part.type === 'tool-result'" class="na-tool-result">
          <ShieldAlert v-if="part.trust === 'untrusted'" :size="13" class="na-trust-warn" />
          <ShieldCheck v-else :size="13" class="na-trust-ok" />
          <span class="na-tool-result-text">{{ part.summary }}</span>
          <span v-if="part.handleCount" class="na-handle-pill">{{ part.handleCount }} handles</span>
        </div>

        <div v-else-if="part.type === 'plan-preview'" class="na-preview-card" data-testid="agent-plan-preview-card">
          <div class="na-preview-header">
            <Eye :size="14" />
            <strong>{{ part.summary }}</strong>
            <span class="na-preview-badge">
              {{ previewStatus(part) }}
            </span>
          </div>
          <ul class="na-preview-list">
            <li v-for="(item, itemIdx) in part.items" :key="itemIdx" :class="{ blocked: !item.allowed }">
              <span class="na-risk-tag" :data-risk="item.riskLevel">{{ item.riskLevel }}</span>
              <span class="na-preview-text">{{ item.targetLabel ? `${item.targetLabel}: ` : '' }}{{ item.proposedSummary }}</span>
              <span v-if="item.blockedReason" class="na-blocked-reason">{{ item.blockedReason }}</span>
              <CheckCircle2 v-else :size="12" class="na-ok-icon" />
            </li>
          </ul>
        </div>

        <div v-else-if="part.type === 'model-guide'" class="na-guide-card" data-testid="agent-model-guide">
          <div class="na-guide-head">
            <KeyRound :size="15" />
            <strong>需要模型配置</strong>
          </div>
          <p class="na-guide-msg">{{ part.message }}</p>
          <p v-if="part.availableHints?.length" class="na-guide-hints">
            检测到已保存供应商：{{ part.availableHints.join('、') }}
          </p>
          <button
            type="button"
            class="na-guide-btn"
            data-testid="agent-open-model-settings"
            @click="openAiModelSettings('providers')"
          >
            前往设置配置模型
          </button>
        </div>

        <div v-else-if="part.type === 'error'" class="na-error-card">
          <AlertTriangle :size="14" />
          <span>{{ part.message }}</span>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.na-stream {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.na-empty {
  margin: auto 0;
  padding: 20px 14px;
  text-align: center;
  color: var(--muted-text);
}
.na-empty-title {
  margin: 0 0 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
}
.na-empty-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
}
.na-msg {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--background);
}
.na-msg-user {
  background: color-mix(in srgb, var(--primary) 8%, var(--background));
  border-color: color-mix(in srgb, var(--primary) 26%, var(--border));
}
.na-msg-role {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-text);
}
.na-model-tag {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--secondary);
  font-weight: 500;
}
.na-streaming-dot {
  color: var(--primary);
}
.na-text {
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--foreground);
}
.na-markdown {
  font-size: 13px;
  line-height: 1.65;
  word-break: break-word;
  color: var(--foreground);
}
.na-markdown :deep(h1),
.na-markdown :deep(h2),
.na-markdown :deep(h3),
.na-markdown :deep(h4) {
  margin: 10px 0 6px;
  font-weight: 600;
  line-height: 1.35;
}
.na-markdown :deep(h1) { font-size: 16px; }
.na-markdown :deep(h2) { font-size: 15px; }
.na-markdown :deep(h3) { font-size: 14px; }
.na-markdown :deep(p) {
  margin: 0 0 8px;
}
.na-markdown :deep(p:last-child) {
  margin-bottom: 0;
}
.na-markdown :deep(ul),
.na-markdown :deep(ol) {
  margin: 4px 0 8px;
  padding-left: 18px;
}
.na-markdown :deep(li) {
  margin: 2px 0;
}
.na-markdown :deep(code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--secondary);
  font-size: 12px;
}
.na-markdown :deep(pre) {
  margin: 8px 0;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--secondary);
  overflow-x: auto;
}
.na-markdown :deep(pre code) {
  padding: 0;
  background: transparent;
}
.na-markdown :deep(table) {
  width: 100%;
  margin: 8px 0;
  border-collapse: collapse;
  font-size: 12px;
}
.na-markdown :deep(th),
.na-markdown :deep(td) {
  padding: 6px 8px;
  border: 1px solid var(--border);
  text-align: left;
}
.na-markdown :deep(th) {
  background: var(--secondary);
  font-weight: 600;
}
.na-markdown :deep(blockquote) {
  margin: 6px 0;
  padding: 4px 10px;
  border-left: 3px solid var(--primary);
  color: var(--muted-text);
}
.na-markdown :deep(a) {
  color: var(--primary);
  text-decoration: underline;
}
.na-tool-card {
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 8px;
  background: var(--secondary);
}
.na-tool-card summary {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  color: var(--muted-text);
}
.na-tool-args {
  margin: 6px 0 0;
  padding: 6px;
  border-radius: 4px;
  background: var(--background);
  font-size: 11px;
  overflow-x: auto;
}
.na-tool-result {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--secondary);
  font-size: 12px;
  color: var(--foreground);
}
.na-trust-warn {
  color: #d97706;
  flex-shrink: 0;
}
.na-trust-ok {
  color: var(--primary);
  flex-shrink: 0;
}
.na-tool-result-text {
  flex: 1;
  min-width: 0;
}
.na-handle-pill {
  flex-shrink: 0;
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: var(--muted-text);
}
.na-preview-card {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  background: var(--secondary);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.na-preview-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
}
.na-preview-badge {
  margin-left: auto;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--primary) 14%, transparent);
  color: var(--primary);
}
.na-preview-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.na-preview-list li {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.na-preview-list li.blocked {
  color: #ef4444;
}
.na-risk-tag {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--background);
  border: 1px solid var(--border);
}
.na-risk-tag[data-risk='L4'] {
  color: #ef4444;
  border-color: #ef4444;
}
.na-preview-text {
  flex: 1;
  min-width: 0;
}
.na-blocked-reason {
  font-size: 11px;
  color: #ef4444;
}
.na-ok-icon {
  color: var(--primary);
  flex-shrink: 0;
}
.na-guide-card {
  border: 1px solid color-mix(in srgb, var(--primary) 40%, var(--border));
  border-radius: 8px;
  padding: 10px;
  background: color-mix(in srgb, var(--primary) 6%, var(--background));
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.na-guide-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--primary);
}
.na-guide-msg,
.na-guide-hints {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--foreground);
}
.na-guide-btn {
  align-self: flex-start;
  padding: 5px 12px;
  border: 0;
  border-radius: 6px;
  background: var(--primary);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.na-error-card {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(239, 68, 68, 0.1);
  color: #dc2626;
  font-size: 12px;
}
</style>
