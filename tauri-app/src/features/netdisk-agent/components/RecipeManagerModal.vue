<script setup lang="ts">
import { asAppError } from '@/platform/native'
import { computed, onMounted, ref } from 'vue'
import { CalendarClock, Cpu, Play, Plus, ShieldAlert, Sparkles, Trash2, X } from 'lucide-vue-next'
import { useAgentContextBridge } from '../state/useAgentContextBridge'
import { useAgentStore } from '../state/useAgentStore'
import type { AgentModelTier, AgentRecipeRecord, AgentScheduleRecord } from '../types'

const emit = defineEmits<{
  close: []
}>()

const store = useAgentStore()
const bridge = useAgentContextBridge()

const activeTab = ref<'recipes' | 'schedules'>('recipes')
const errorText = ref<string | null>(null)
const statusText = ref<string | null>(null)
const saving = ref(false)

// Recipe form state
const editingRecipeId = ref<string | null>(null)
const recipeTitle = ref('')
const recipeSlug = ref('')
const recipeDescription = ref('')
const recipePrompt = ref('')
const recipeTier = ref<AgentModelTier>('balanced')
const recipeProviderId = ref('')

// Schedule form state
const scheduleRecipeId = ref('')
const scheduleSlotsText = ref('09:00, 21:00')
const scheduleEnabled = ref(true)

const activeScopeSummary = computed(() => {
  const ctx = bridge.activeContext
  if (!ctx?.sourceId) return '当前未绑定特定目录（触发时按工作区当前上下文）'
  return `${ctx.sourceName || ctx.sourceId} / ${ctx.folderName || ctx.folderId || '根目录'}`
})

function resetRecipeForm() {
  editingRecipeId.value = null
  recipeTitle.value = ''
  recipeSlug.value = ''
  recipeDescription.value = ''
  recipePrompt.value = ''
  recipeTier.value = 'balanced'
  recipeProviderId.value = ''
}

function editRecipe(recipe: AgentRecipeRecord) {
  editingRecipeId.value = recipe.id
  recipeTitle.value = recipe.title
  recipeSlug.value = recipe.slug
  recipeDescription.value = recipe.description
  recipeTier.value = recipe.defaultModelTier
  recipeProviderId.value = recipe.providerId || ''
  try {
    const parsed = JSON.parse(recipe.schemaJson || '{}') as { prompt?: string }
    recipePrompt.value = parsed.prompt || ''
  } catch {
    recipePrompt.value = ''
  }
}

function providerLabel(providerId: string | null): string {
  if (!providerId) return '跟随全局默认模型'
  const found = store.availableByokModels.find(
    m => m.id === providerId || m.providerSetting === providerId,
  )
  return found ? `${found.name} (${found.modelId})` : providerId
}

function formatSlots(cronSlotsJson: string): string {
  try {
    const parsed = JSON.parse(cronSlotsJson) as string[]
    if (Array.isArray(parsed)) return parsed.join(' / ')
  } catch {}
  return cronSlotsJson
}

function recipeTitleById(recipeId: string): string {
  return store.recipes.find(r => r.id === recipeId)?.title || recipeId
}

async function handleSaveRecipe() {
  errorText.value = null
  statusText.value = null
  const title = recipeTitle.value.trim()
  const slug =
    recipeSlug.value.trim() ||
    `custom-${Date.now().toString(36)}`
  if (!title) {
    errorText.value = '请填写 Recipe 名称'
    return
  }
  saving.value = true
  try {
    let existingSchema: Record<string, unknown> = {}
    if (editingRecipeId.value) {
      const prev = store.recipes.find(r => r.id === editingRecipeId.value)
      if (prev) {
        try {
          existingSchema = JSON.parse(prev.schemaJson || '{}')
        } catch {}
      }
    }
    const schemaJson = JSON.stringify({
      ...existingSchema,
      prompt: recipePrompt.value.trim() || `请执行「${title}」并生成待审批 Diff`,
    })
    await store.saveRecipe({
      id: editingRecipeId.value,
      slug,
      title,
      description: recipeDescription.value.trim() || '自定义声明式网盘工作流',
      schemaJson,
      defaultModelTier: recipeTier.value,
      providerId: recipeProviderId.value || null,
      allowedToolsJson: JSON.stringify([
        'source_list_directory',
        'organize_generate_diff',
        'doc_insight_analyze',
        'recipe_hygiene_scan',
        'recipe_media_repair',
      ]),
    })
    statusText.value = editingRecipeId.value ? `已更新 Recipe「${title}」` : `已创建 Recipe「${title}」`
    resetRecipeForm()
  } catch (error) {
    errorText.value = asAppError(error).message
  } finally {
    saving.value = false
  }
}

async function handleDeleteRecipe(recipe: AgentRecipeRecord) {
  errorText.value = null
  statusText.value = null
  try {
    await store.removeRecipe(recipe.id)
    statusText.value = `已删除自定义 Recipe「${recipe.title}」`
  } catch (error) {
    errorText.value = asAppError(error).message
  }
}

async function handleRunRecipe(recipe: AgentRecipeRecord) {
  emit('close')
  await store.runRecipeRecord(recipe)
}

async function handleSaveSchedule() {
  errorText.value = null
  statusText.value = null
  const targetRecipeId = scheduleRecipeId.value || store.recipes[0]?.id || ''
  if (!targetRecipeId) {
    errorText.value = '请先选择一个关联 Recipe'
    return
  }
  const slots = scheduleSlotsText.value
    .split(/[,，\s/]+/)
    .map(s => s.trim())
    .filter(Boolean)
  if (!slots.length) {
    errorText.value = '请至少输入一个北京时间时点（如 09:00, 21:00）'
    return
  }
  saving.value = true
  try {
    const ctx = bridge.activeContext
    const scopeJson = JSON.stringify({
      sourceId: ctx?.sourceId || null,
      folderId: ctx?.folderId || '',
      folderName: ctx?.folderName || ctx?.sourceName || '',
    })
    await store.saveSchedule({
      recipeId: targetRecipeId,
      scopeJson,
      cronSlotsJson: JSON.stringify(slots),
      enabled: scheduleEnabled.value,
    })
    statusText.value = `已保存北京时间定时巡检（${slots.join(' / ')}）`
  } catch (error) {
    errorText.value = asAppError(error).message
  } finally {
    saving.value = false
  }
}

async function handleToggleSchedule(schedule: AgentScheduleRecord) {
  errorText.value = null
  try {
    await store.saveSchedule({
      id: schedule.id,
      recipeId: schedule.recipeId,
      scopeJson: schedule.scopeJson,
      cronSlotsJson: schedule.cronSlotsJson,
      enabled: !schedule.enabled,
    })
  } catch (error) {
    errorText.value = asAppError(error).message
  }
}

async function handleDeleteSchedule(scheduleId: string) {
  errorText.value = null
  try {
    await store.removeSchedule(scheduleId)
    statusText.value = '已删除定时巡检规则'
  } catch (error) {
    errorText.value = asAppError(error).message
  }
}

async function handleTriggerNow(scheduleId: string) {
  errorText.value = null
  statusText.value = null
  try {
    const event = await store.triggerScheduleNow(scheduleId)
    statusText.value = `已发出「${event.recipeTitle}」待审批 Diff 提醒（绝不自动执行写盘）`
  } catch (error) {
    errorText.value = asAppError(error).message
  }
}

onMounted(async () => {
  await Promise.all([store.refreshRecipesAndSchedules(), store.refreshModelStatus()])
  if (!scheduleRecipeId.value && store.recipes.length > 0) {
    scheduleRecipeId.value = store.recipes[0]!.id
  }
})
</script>

<template>
  <div class="na-modal-backdrop" data-testid="recipe-manager-modal" tabindex="-1" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <div class="na-modal-card" role="dialog" aria-label="Recipes 与定时巡检管理">
      <header class="na-modal-head">
        <div class="na-modal-title">
          <Sparkles :size="15" />
          <strong>Recipes 与定时巡检</strong>
        </div>
        <button type="button" class="na-close-btn" aria-label="关闭" @click="emit('close')">
          <X :size="15" />
        </button>
      </header>

      <div class="na-modal-tabs" role="tablist">
        <button
          type="button"
          :class="{ active: activeTab === 'recipes' }"
          data-testid="rm-tab-recipes"
          role="tab"
          :aria-selected="activeTab === 'recipes'"
          @click="activeTab = 'recipes'"
        >
          <Cpu :size="13" />
          <span>声明式 Recipes ({{ store.recipes.length }})</span>
        </button>
        <button
          type="button"
          :class="{ active: activeTab === 'schedules' }"
          data-testid="rm-tab-schedules"
          role="tab"
          :aria-selected="activeTab === 'schedules'"
          @click="activeTab = 'schedules'"
        >
          <CalendarClock :size="13" />
          <span>北京时间定时巡检 ({{ store.schedules.length }})</span>
        </button>
      </div>

      <div v-if="errorText" class="na-banner error" data-testid="rm-error">{{ errorText }}</div>
      <div v-if="statusText" class="na-banner ok" data-testid="rm-status">{{ statusText }}</div>

      <div v-if="activeTab === 'recipes'" class="na-modal-body">
        <section class="na-list-section">
          <div
            v-for="recipe in store.recipes"
            :key="recipe.id"
            class="na-row-card"
            :data-testid="`recipe-item-${recipe.slug}`"
          >
            <div class="na-row-main">
              <div class="na-row-head">
                <strong>{{ recipe.title }}</strong>
                <span class="na-tag">{{ recipe.isBuiltin ? '内置' : '自定义' }}</span>
                <span class="na-tag tier">{{ recipe.defaultModelTier }}</span>
                <span class="na-tag provider">{{ providerLabel(recipe.providerId) }}</span>
              </div>
              <p class="na-row-desc">{{ recipe.description }}</p>
            </div>
            <div class="na-row-actions">
              <button
                type="button"
                class="na-btn primary"
                :data-testid="`recipe-run-${recipe.slug}`"
                @click="handleRunRecipe(recipe)"
              >
                <Play :size="12" />
                <span>运行</span>
              </button>
              <button type="button" class="na-btn" @click="editRecipe(recipe)">配置模型</button>
              <button
                v-if="!recipe.isBuiltin"
                type="button"
                class="na-btn danger"
                :data-testid="`recipe-delete-${recipe.slug}`"
                :aria-label="`删除 Recipe ${recipe.title}`"
                @click="handleDeleteRecipe(recipe)"
              >
                <Trash2 :size="12" />
              </button>
            </div>
          </div>
        </section>

        <section class="na-form-section">
          <h4>{{ editingRecipeId ? '编辑 Recipe 与 BYOK 路由' : '新建自定义 Recipe' }}</h4>
          <div class="na-form-grid">
            <label>
              <span>名称</span>
              <input
                v-model="recipeTitle"
                type="text"
                placeholder="例如：合同 PDF 归档命名"
                data-testid="rm-recipe-title"
              />
            </label>
            <label>
              <span>唯一 Slug（英文/数字/-）</span>
              <input
                v-model="recipeSlug"
                type="text"
                :disabled="Boolean(editingRecipeId)"
                placeholder="例如：contract-archive"
                data-testid="rm-recipe-slug"
              />
            </label>
            <label>
              <span>模型档位</span>
              <select v-model="recipeTier" data-testid="rm-recipe-tier">
                <option value="fast">fast（轻量快速）</option>
                <option value="balanced">balanced（均衡）</option>
                <option value="strong">strong（强推理）</option>
              </select>
            </label>
            <label>
              <span>指定 BYOK 供应商（按 Recipe 路由，零明文密钥）</span>
              <select v-model="recipeProviderId" data-testid="rm-recipe-provider">
                <option value="">跟随全局默认模型</option>
                <option
                  v-for="opt in store.availableByokModels"
                  :key="opt.id"
                  :value="opt.id"
                >
                  {{ opt.name }} · {{ opt.modelId }}{{ opt.supportsEmbedding ? ' [Embedding]' : '' }}
                </option>
              </select>
            </label>
          </div>
          <label class="na-full-field">
            <span>简介</span>
            <input v-model="recipeDescription" type="text" placeholder="说明该 Recipe 的整理/巡检目的" />
          </label>
          <label class="na-full-field">
            <span>提示词指令</span>
            <textarea
              v-model="recipePrompt"
              rows="2"
              placeholder="描述希望生成的待审批 Diff 规则..."
              data-testid="rm-recipe-prompt"
            />
          </label>
          <div class="na-form-actions">
            <button v-if="editingRecipeId" type="button" class="na-btn" @click="resetRecipeForm">
              取消编辑
            </button>
            <button
              type="button"
              class="na-btn primary"
              :disabled="saving"
              data-testid="rm-save-recipe"
              @click="handleSaveRecipe"
            >
              <Plus :size="12" />
              <span>{{ editingRecipeId ? '保存修改' : '保存 Recipe' }}</span>
            </button>
          </div>
        </section>
      </div>

      <div v-else class="na-modal-body">
        <div class="na-safety-note">
          <ShieldAlert :size="14" />
          <span>安全边界：北京时间到点仅提醒；点击提醒中的「生成待审批 Diff」才开始检查并生成计划，文件改动仍需审批。</span>
        </div>

        <section class="na-list-section">
          <p v-if="!store.schedules.length" class="na-empty-hint">
            尚未配置定时巡检。可在下方为常用 Recipe 绑定每日北京时间槽位（如 09:00 / 21:00）。
          </p>
          <div
            v-for="sch in store.schedules"
            :key="sch.id"
            class="na-row-card"
            :data-testid="`schedule-item-${sch.id}`"
          >
            <div class="na-row-main">
              <div class="na-row-head">
                <strong>{{ recipeTitleById(sch.recipeId) }}</strong>
                <span class="na-tag">{{ formatSlots(sch.cronSlotsJson) }} (UTC+8)</span>
                <span class="na-tag" :class="{ off: !sch.enabled }">
                  {{ sch.enabled ? '已启用' : '已暂停' }}
                </span>
              </div>
              <p class="na-row-desc">
                上次触发：{{ sch.lastRunAt ? new Date(sch.lastRunAt).toLocaleString() : '尚未触发' }}
              </p>
            </div>
            <div class="na-row-actions">
              <button
                type="button"
                class="na-btn primary"
                :data-testid="`schedule-trigger-${sch.id}`"
                @click="handleTriggerNow(sch.id)"
              >
                立即发送提醒
              </button>
              <button type="button" class="na-btn" @click="handleToggleSchedule(sch)">
                {{ sch.enabled ? '暂停' : '启用' }}
              </button>
              <button type="button" class="na-btn danger" :aria-label="`删除定时巡检 ${recipeTitleById(sch.recipeId)}`" @click="handleDeleteSchedule(sch.id)">
                <Trash2 :size="12" />
              </button>
            </div>
          </div>
        </section>

        <section class="na-form-section">
          <h4>新增定时巡检（北京时间 UTC+8）</h4>
          <div class="na-form-grid">
            <label>
              <span>关联 Recipe</span>
              <select v-model="scheduleRecipeId" data-testid="rm-schedule-recipe">
                <option v-for="r in store.recipes" :key="r.id" :value="r.id">
                  {{ r.title }}
                </option>
              </select>
            </label>
            <label>
              <span>北京时间时点槽位（逗号分隔 HH:MM）</span>
              <input
                v-model="scheduleSlotsText"
                type="text"
                placeholder="09:00, 21:00"
                data-testid="rm-schedule-slots"
              />
            </label>
          </div>
          <p class="na-scope-hint">绑定作用域：{{ activeScopeSummary }}</p>
          <div class="na-form-actions">
            <label class="na-check-inline">
              <input v-model="scheduleEnabled" type="checkbox" />
              <span>保存后立即启用</span>
            </label>
            <button
              type="button"
              class="na-btn primary"
              :disabled="saving"
              data-testid="rm-save-schedule"
              @click="handleSaveSchedule"
            >
              <Plus :size="12" />
              <span>添加定时任务</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.na-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.45);
}
.na-modal-card {
  width: min(740px, 94vw);
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
  overflow: hidden;
}
.na-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}
.na-modal-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}
.na-close-btn {
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  border-radius: 6px;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.na-modal-tabs {
  display: flex;
  gap: 6px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--secondary) 55%, var(--background));
}
.na-modal-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--muted-text);
  font-size: 12px;
  cursor: pointer;
}
.na-modal-tabs button.active {
  border-color: var(--primary);
  color: var(--primary);
  font-weight: 600;
}
.na-banner {
  margin: 8px 16px 0;
  padding: 7px 10px;
  border-radius: var(--bp-radius-sm);
  font-size: 12px;
}
.na-banner.error {
  background: color-mix(in srgb, #dc2626 14%, var(--background));
  color: #dc2626;
}
.na-banner.ok {
  background: color-mix(in srgb, #16a34a 14%, var(--background));
  color: #15803d;
}
.na-modal-body {
  overflow-y: auto;
  padding: 12px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.na-safety-note {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, #f59e0b 45%, var(--border));
  background: color-mix(in srgb, #f59e0b 10%, var(--background));
  font-size: 12px;
  color: var(--foreground);
}
.na-list-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.na-row-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--secondary) 45%, var(--background));
}
.na-row-main {
  min-width: 0;
  flex: 1;
}
.na-row-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.na-row-desc {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--muted-text);
}
.na-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: var(--bp-radius-xs);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--muted-text);
}
.na-tag.tier {
  color: var(--primary);
}
.na-tag.off {
  opacity: 0.6;
}
.na-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.na-form-section {
  padding: 12px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.na-form-section h4 {
  margin: 0;
  font-size: 13px;
}
.na-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.na-form-section label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  color: var(--muted-text);
}
.na-form-section input[type='text'],
.na-form-section select,
.na-form-section textarea {
  padding: 6px 8px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font-size: 12px;
}
.na-full-field {
  width: 100%;
}
.na-form-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.na-check-inline {
  flex-direction: row !important;
  align-items: center;
  margin-right: auto;
  color: var(--foreground) !important;
}
.na-scope-hint,
.na-empty-hint {
  margin: 0;
  font-size: 11px;
  color: var(--muted-text);
}
.na-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border-radius: var(--bp-radius-sm);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font-size: 12px;
  cursor: pointer;
}
.na-btn.primary {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
.na-btn.danger {
  color: #dc2626;
}
</style>
