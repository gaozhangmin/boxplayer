<script setup lang="ts">
import { computed, ref } from 'vue'
import { openWindow } from '@/platform/native'
import BoxPlayerPro from '@/features/sources/BoxPlayerPro.vue'
import { useI18n } from '@/lib/i18n'
import { ArrowUp, Cpu, Square } from 'lucide-vue-next'
import { openAiModelSettings } from '../runtime/modelResolver'
import type { ActiveModelDescriptor, ByokProviderOption } from '../types'

const props = defineProps<{
  modelValue: string
  activeModel: ActiveModelDescriptor | null
  availableModels?: ByokProviderOption[]
  selectedProviderOverride?: string | null
  running: boolean
  placeholder?: string
  submitLabel?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:selectedProviderOverride': [value: string | null]
  submit: []
  stop: []
}>()

const { language } = useI18n()
const en = computed(() => language.value === 'en')
const modelBadgeText = computed(() => {
  const m = props.activeModel
  if (!m) return '检测模型中...'
  if (!m.configured) return m.reason === 'pro_required' ? (en.value ? 'Use your own API key' : '使用自己的 API 密钥') : '未配置模型 · 点击设置'
  return m.source === 'byok' ? `BYOK · ${m.label} · ${m.modelId}` : `${m.label} · ${m.modelId}`
})

const plansOpen = ref(false)
async function showAccount() {
  await openWindow('settings', 'account')
  plansOpen.value = false
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!props.running && props.modelValue.trim()) {
      emit('submit')
    }
  }
}
</script>

<template>
  <div class="na-composer">
    <BoxPlayerPro v-if="plansOpen" entry="hosted_ai" @close="plansOpen = false" @account="showAccount" />
    <div class="na-composer-meta">
      <button
        type="button"
        class="na-model-btn"
        :class="{ unconfigured: activeModel && !activeModel.configured }"
        title="点击打开 AI 模型与供应商设置"
        data-testid="agent-model-badge"
        @click="openAiModelSettings('providers')"
      >
        <Cpu :size="12" />
        <span>{{ modelBadgeText }}</span>
      </button>

      <button
        v-if="activeModel && !activeModel.configured && activeModel.reason === 'pro_required'"
        type="button"
        class="na-model-btn"
        :title="en ? 'Use hosted models without an API key' : '使用托管模型，无需自行配置密钥'"
        @click="plansOpen = true"
      >{{ en ? 'Hosted AI · View Pro' : '内置 AI · 查看 Pro' }}</button>

      <select
        v-if="availableModels && availableModels.length > 1"
        class="na-model-override"
        :value="selectedProviderOverride || ''"
        title="临时为当前会话切换已保存的 BYOK 供应商（通过受控 X-BoxPlayer-Provider-Id 路由）"
        data-testid="agent-model-override-select"
        @change="emit('update:selectedProviderOverride', ($event.target as HTMLSelectElement).value || null)"
      >
        <option value="">默认模型</option>
        <option v-for="opt in availableModels" :key="opt.id" :value="opt.id">
          {{ opt.name }} · {{ opt.modelId }}
        </option>
      </select>
    </div>

    <div class="na-input-shell">
      <textarea
        :value="modelValue"
        class="na-textarea"
        rows="2"
        :placeholder="placeholder || '输入指令：总结当前目录、搜源追更或提交坏源工单… (Enter 发送)'"
        data-testid="agent-composer-input"
        @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
        @keydown="handleKeydown"
      />
      <div class="na-input-actions">
        <button
          v-if="running"
          type="button"
          class="na-stop-btn"
          data-testid="agent-stop-btn"
          @click="emit('stop')"
        >
          <Square :size="12" />
          <span>停止</span>
        </button>
        <button
          v-else
          type="button"
          class="na-send-btn"
          :disabled="!modelValue.trim()"
          data-testid="agent-send-btn"
          :aria-label="submitLabel || '发送消息'"
          :title="submitLabel || '发送消息'"
          @click="emit('submit')"
        >
          <ArrowUp :size="14" />
          <span v-if="submitLabel">{{ submitLabel }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.na-composer {
  flex-shrink: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--border);
  background: var(--background);
}
.na-composer-meta {
  flex-wrap: wrap;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.na-model-btn {
  flex: 1 1 200px;
  min-width: 0;
  white-space: nowrap;
  word-break: normal;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--muted-text);
  font-size: 11px;
  cursor: pointer;
}
.na-model-btn svg {
  flex-shrink: 0;
}
.na-model-btn span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.na-model-btn.unconfigured {
  border-color: color-mix(in srgb, #f59e0b 60%, var(--border));
  color: #d97706;
}
.na-model-override {
  flex: 0 1 190px;
  min-width: 0;
  max-width: min(190px, 100%);
  height: 22px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 11px;
}
.na-input-shell {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 8px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--secondary);
}
.na-textarea {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--foreground);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
}
.na-input-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}
.na-send-btn,
.na-stop-btn {
  flex-shrink: 0;
  white-space: nowrap;
  word-break: normal;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.na-send-btn {
  background: var(--primary);
  color: #fff;
}
.na-send-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.na-stop-btn {
  background: #dc2626;
  color: #fff;
}
</style>
