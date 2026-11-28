<script setup lang="ts">
import { computed } from 'vue'
import {
  CalendarClock,
  Download,
  FileText,
  Film,
  FolderCog,
  HardDrive,
  HeartPulse,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  Wrench,
} from 'lucide-vue-next'
import { useAgentContextBridge } from '../state/useAgentContextBridge'
import { useAgentStore } from '../state/useAgentStore'
import type { OrganizeRecipeKind } from '../types'

const props = withDefaults(
  defineProps<{
    compact?: boolean
    overlayOnly?: boolean
  }>(),
  { compact: false, overlayOnly: false },
)

const emit = defineEmits<{
  handoffRecipe: [prompt: string]
}>()

const store = useAgentStore()
const bridge = useAgentContextBridge()

const hasDirectorySource = computed(() => Boolean(bridge.activeContext?.sourceId))
const isCloudDirectory = computed(
  () => Boolean(bridge.activeContext?.sourceId && !bridge.activeContext.local),
)
const downloadableSelectionCount = computed(() =>
  bridge.activeContext && !bridge.activeContext.local
    ? bridge.activeContext.selectedItems.length
    : 0,
)

const RECIPES: Array<{ id: OrganizeRecipeKind; label: string; title: string; icon: typeof Tv }> = [
  { id: 'organize_tv', label: '剧集分季', title: '按季建文件夹并标准化 SxxExx 命名', icon: Tv },
  { id: 'archive_movies', label: '电影归档', title: '识别电影年份并建独立文件夹归档', icon: Film },
  { id: 'rename_episodes', label: '批量命名', title: '仅标准化剧集文件名（不建文件夹）', icon: FolderCog },
  { id: 'clean_junk', label: '清理样本', title: '检索 sample/广告/空文件并生成 L3 回收站预览', icon: Trash2 },
]

function triggerRecipe(recipe: OrganizeRecipeKind, label: string) {
  if (props.overlayOnly) {
    emit('handoffRecipe', `请为当前目录执行「${label}」并生成可审批 Staging Diff`)
    return
  }
  void store.runOrganizeRecipe(recipe)
}

function triggerSpace() {
  if (props.overlayOnly) {
    emit('handoffRecipe', '查询各网盘容量与可用写入状态')
    return
  }
  void store.sendPrompt('查询全部已连接网盘空间与本地来源能力状态', {
    directAction: 'space_overview',
  })
}

function triggerDocInsight() {
  if (props.overlayOnly) {
    emit('handoffRecipe', '阅读当前目录文档并生成摘要与智能重命名 Diff')
    return
  }
  void store.runDocInsight()
}

function triggerHygiene() {
  if (props.overlayOnly) {
    emit('handoffRecipe', '对当前目录执行资产体检、重复文件检测与空目录审计')
    return
  }
  void store.runHygieneRecipe()
}

function triggerMediaRepair() {
  if (props.overlayOnly) {
    emit('handoffRecipe', '检查媒体库 unmatched 条目并生成 TMDB 自愈重命名 Diff')
    return
  }
  void store.runMediaRepairRecipe()
}

function triggerIncrementalUpload() {
  if (props.overlayOnly) {
    emit('handoffRecipe', '对比本地与目标网盘目录并执行增量去重上传')
    return
  }
  void store.runIncrementalUpload()
}
</script>

<template>
  <div
    class="na-recipe-bar"
    :class="{ compact: props.compact }"
    data-testid="agent-recipe-bar"
    aria-label="快捷网盘 Recipes"
  >
    <span class="na-recipe-lead">
      <Sparkles :size="12" />
      <span>Recipes</span>
    </span>
    <button
      v-for="item in RECIPES"
      :key="item.id"
      type="button"
      class="na-recipe-btn"
      :title="item.title"
      :disabled="!hasDirectorySource || store.isRunning || store.executionBusy"
      :data-testid="`recipe-btn-${item.id}`"
      @click="triggerRecipe(item.id, item.label)"
    >
      <component :is="item.icon" :size="12" />
      <span>{{ item.label }}</span>
    </button>

    <button
      type="button"
      class="na-recipe-btn"
      title="阅读当前目录/所选 PDF/DOCX/EPUB/TXT/MD 生成摘要与智能重命名 Diff（200 MiB 上限）"
      :disabled="!hasDirectorySource || store.isRunning || store.executionBusy"
      data-testid="recipe-btn-doc-insight"
      @click="triggerDocInsight"
    >
      <FileText :size="12" />
      <span>文档摘要</span>
    </button>

    <button
      type="button"
      class="na-recipe-btn"
      title="哈希去重、超大文件与空目录体检（仅回收站可写来源生成默认未勾选 L3 预览）"
      :disabled="!hasDirectorySource || store.isRunning || store.executionBusy"
      data-testid="recipe-btn-hygiene"
      @click="triggerHygiene"
    >
      <HeartPulse :size="12" />
      <span>资产体检</span>
    </button>

    <button
      type="button"
      class="na-recipe-btn"
      title="排查媒体库 unmatched 条目并结合 TMDB 生成修复重命名 Diff（执行后自动重扫）"
      :disabled="store.isRunning || store.executionBusy"
      data-testid="recipe-btn-media-repair"
      @click="triggerMediaRepair"
    >
      <Wrench :size="12" />
      <span>媒体自愈</span>
    </button>

    <button
      v-if="isCloudDirectory"
      type="button"
      class="na-recipe-btn"
      title="选择本地文件/目录与当前云盘目录对比去重并增量上传"
      :disabled="store.isRunning || store.executionBusy"
      data-testid="recipe-btn-upload"
      @click="triggerIncrementalUpload"
    >
      <Upload :size="12" />
      <span>增量上传</span>
    </button>

    <button
      type="button"
      class="na-recipe-btn"
      title="查看已连接网盘剩余空间"
      :disabled="store.isRunning || store.executionBusy"
      data-testid="recipe-btn-space"
      @click="triggerSpace"
    >
      <HardDrive :size="12" />
      <span>空间概览</span>
    </button>

    <button
      v-if="!props.overlayOnly"
      type="button"
      class="na-recipe-btn"
      title="管理自定义 Recipes、BYOK 模型路由与北京时间定时巡检"
      data-testid="recipe-btn-manager"
      @click="store.recipeManagerOpen = true"
    >
      <CalendarClock :size="12" />
      <span>管理 & 定时</span>
    </button>

    <button
      v-if="downloadableSelectionCount > 0 && !props.overlayOnly"
      type="button"
      class="na-recipe-btn primary"
      title="将文件列表中选中的网盘项目加入原生下载队列"
      :disabled="store.isRunning || store.executionBusy"
      data-testid="recipe-btn-download"
      @click="store.queueDownloadFromContext()"
    >
      <Download :size="12" />
      <span>下载所选 ({{ downloadableSelectionCount }})</span>
    </button>
  </div>
</template>

<style scoped>
.na-recipe-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--secondary) 55%, var(--background));
}
.na-recipe-bar.compact {
  padding: 6px 10px;
}
.na-recipe-lead {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-text);
  margin-right: 2px;
}
.na-recipe-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font-size: 11px;
  cursor: pointer;
}
.na-recipe-btn:hover:not(:disabled) {
  border-color: var(--primary);
}
.na-recipe-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.na-recipe-btn.primary {
  border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
  background: color-mix(in srgb, var(--primary) 12%, var(--background));
  color: var(--primary);
  font-weight: 600;
}
</style>
