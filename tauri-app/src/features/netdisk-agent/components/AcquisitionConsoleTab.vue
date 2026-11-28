<script setup lang="ts">
import { asAppError } from '@/platform/native'
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Database, RefreshCw, ShieldBan, Sparkles, Trash2 } from 'lucide-vue-next'
import AcquisitionWorkspace from '@/features/acquisition/AcquisitionWorkspace.vue'
import {
  normalizeMediaAcquisitionPlatform,
  normalizeMediaAcquisitionRootFolder,
} from '@/features/media/electron/services/mediaAcquisition/capabilities'
import type {
  MediaAcquisitionRunView,
  MediaAcquisitionTrackingItem,
} from '@shared/types/mediaAcquisition'
import type {
  AgentMemoryItemView,
  PlatformCapabilityItem,
  RejectedResourceView,
  SecondaryDriveTargetInput,
  StagingCleanupReport,
  WorkMessageView,
} from '../types'
import { isPro } from '@/features/media/electron/utils/usageLimit'
import { useFileSourcesStore } from '@/stores/fileSources'
import { boxplayerRpc, scoutRpc } from '../runtime/mediaScoutTools'
import { useAgentStore } from '../state/useAgentStore'

const BACKUP_TARGETS_KEY = 'boxplayer.netdiskAgent.backupTargetIds'
const SUPPORTED_SCOUT_PROVIDERS = new Set(['115', 'quark', 'guangya', '123', 'aliyun', 'alipan-open', 'pikpak'])

const store = useAgentStore()
const sources = useFileSourcesStore()

const subTab = ref<'queue' | 'replace' | 'memory' | 'platforms'>('queue')
const tabId = `scout-console-${crypto.randomUUID()}`
const tabs = [
  { key: 'queue', label: '队列与暂存' },
  { key: 'replace', label: '换源与黑名单' },
  { key: 'memory', label: '找源记忆' },
  { key: 'platforms', label: '多盘与能力' },
] as const

function onTabKeydown(event: KeyboardEvent, index: number) {
  let next: number
  if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
  else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = tabs.length - 1
  else return
  event.preventDefault()
  subTab.value = tabs[next]!.key
  const buttons = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
  buttons?.[next]?.focus()
}

const queueView = ref<'tasks' | 'tracking' | 'notifications'>('tasks')

const runs = ref<MediaAcquisitionRunView[]>([])
const tracking = ref<MediaAcquisitionTrackingItem[]>([])
const capabilities = ref<PlatformCapabilityItem[]>([])
const memories = ref<AgentMemoryItemView[]>([])
const workMessages = ref<WorkMessageView[]>([])
const rejectedResources = ref<RejectedResourceView[]>([])
const cleanupReport = ref<StagingCleanupReport | null>(null)

const busyPatrol = ref(false)
const busyClean = ref(false)
const busyReplace = ref(false)
const busyMemory = ref(false)
const busyMultiCreate = ref(false)
const actionFeedback = ref('')
const actionError = ref('')
const refreshError = ref('')
const historyError = ref('')
const hasSnapshot = ref(false)
const historyTitleKey = ref('')
let refreshVersion = 0
let historyVersion = 0

// Replace request form state
const selectedTitleKey = ref('')
const replaceBody = ref('')
const replaceEpisodes = ref('')

// Multi-drive quick create & priority order
const primarySourceId = ref('')
const backupSourceIds = ref<string[]>([])
const quickTitle = ref('')
const quickTmdbId = ref('')
const quickMediaType = ref<'tv' | 'movie'>('tv')
const quickMode = ref<'download' | 'track'>('track')

const scoutAccounts = computed(() =>
  sources.accounts.filter(account => SUPPORTED_SCOUT_PROVIDERS.has(account.providerId)),
)

function workTitleKey(mediaType:string,tmdbId:number,targetId?:string){
  const nativeKey=targetId?.split('@')[0]
  return nativeKey&&/^tmdb_(?:movie|tv|anime)_\d+$/.test(nativeKey)?nativeKey:`tmdb_${mediaType==='movie'?'movie':'tv'}_${tmdbId}`
}

const knownWorks = computed(() => {
  const map = new Map<string, { titleKey: string; label: string; drive?: string }>()
  for (const item of tracking.value) {
    if (!item.tmdbId) continue
    const key = workTitleKey(item.mediaType,item.tmdbId,item.targetId)
    map.set(key, {
      titleKey: key,
      label: `${item.title} (${key})`,
      drive: item.targetId || undefined,
    })
  }
  for (const run of runs.value) {
    if (!run.target.tmdbId) continue
    const key = workTitleKey(run.target.mediaType,run.target.tmdbId,run.target.id)
    if (!map.has(key)) {
      map.set(key, {
        titleKey: key,
        label: `${run.target.title} (${key})`,
        drive: run.target.targetPlatform || undefined,
      })
    }
  }
  return [...map.values()]
})

function loadSavedBackups(): string[] {
  try {
    const raw = localStorage.getItem(BACKUP_TARGETS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function saveBackupOrder(ids: string[]) {
  backupSourceIds.value = ids.slice(0, 5)
  try {
    localStorage.setItem(BACKUP_TARGETS_KEY, JSON.stringify(backupSourceIds.value))
  } catch {}
}

function initializeDriveSelection() {
  const ids = scoutAccounts.value.map(a => a.id)
  if (!primarySourceId.value || !ids.includes(primarySourceId.value)) {
    primarySourceId.value = ids[0] || ''
  }
  const saved = loadSavedBackups().filter(id => ids.includes(id) && id !== primarySourceId.value)
  backupSourceIds.value = saved
}

function toggleBackupDrive(sourceId: string) {
  if (sourceId === primarySourceId.value) return
  const exists = backupSourceIds.value.includes(sourceId)
  if (exists) {
    saveBackupOrder(backupSourceIds.value.filter(id => id !== sourceId))
  } else if (backupSourceIds.value.length < 5) {
    saveBackupOrder([...backupSourceIds.value, sourceId])
  }
}

function moveBackupDrive(index: number, delta: -1 | 1) {
  const target = index + delta
  if (target < 0 || target >= backupSourceIds.value.length) return
  const next = [...backupSourceIds.value]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved!)
  saveBackupOrder(next)
}

async function refreshAll() {
  const version = ++refreshVersion
  try {
    // Commit a complete snapshot only after all reads succeed.
    const [runList, trackList, capList, memList] = await Promise.all([
      scoutRpc.listRuns(30),
      scoutRpc.listTracking(),
      scoutRpc.platformCapabilities(),
      scoutRpc.listAgentMemories({}),
    ])
    if (version !== refreshVersion) return
    runs.value = runList
    tracking.value = trackList
    capabilities.value = capList
    memories.value = memList
    hasSnapshot.value = true
    refreshError.value = ''
    if (!selectedTitleKey.value && knownWorks.value.length > 0) {
      // The watcher loads history for a newly selected work.
      selectedTitleKey.value = knownWorks.value[0]!.titleKey
    } else if (selectedTitleKey.value) {
      await refreshTitleWorkHistory(selectedTitleKey.value)
    }
    await store.refreshSummary()
  } catch (error) {
    if (version !== refreshVersion) return
    refreshError.value = `控制台刷新失败：${asAppError(error).message}`
    actionFeedback.value = ''
  }
}

async function refreshTitleWorkHistory(titleKey: string): Promise<boolean> {
  const version = ++historyVersion
  if (!titleKey) {
    workMessages.value = []
    rejectedResources.value = []
    historyTitleKey.value = ''
    historyError.value = ''
    return true
  }
  try {
    const [msgs, rejected] = await Promise.all([
      scoutRpc.listWorkMessages({ titleKey }),
      scoutRpc.listRejectedResources({ titleKey }),
    ])
    if (version !== historyVersion || titleKey !== selectedTitleKey.value) return false
    workMessages.value = msgs
    rejectedResources.value = rejected
    historyTitleKey.value = titleKey
    historyError.value = ''
    return true
  } catch (error) {
    if (version !== historyVersion || titleKey !== selectedTitleKey.value) return false
    historyError.value = `作品 ${titleKey} 历史读取失败：${asAppError(error).message}`
    actionFeedback.value = ''
    return false
  }
}

async function triggerPatrol() {
  busyPatrol.value = true
  actionError.value = ''
  actionFeedback.value = ''
  try {
    await scoutRpc.patrol()
    actionFeedback.value = '已触发立刻巡检，正在同步任务状态'
    await refreshAll()
  } catch (error) {
    actionError.value = asAppError(error).message
  } finally {
    busyPatrol.value = false
  }
}

async function triggerCleanStaging() {
  busyClean.value = true
  actionError.value = ''
  actionFeedback.value = ''
  try {
    const report = await scoutRpc.cleanStaging({})
    cleanupReport.value = report
    actionFeedback.value = `暂存巡检完成：扫描 ${report.scannedDrives} 盘，清理 ${report.removed} 个空目录，恢复队列 ${report.queued} 个，未匹配跳过 ${report.skippedUnmatched} 个，未移除 ${report.notRemoved} 个`
    await refreshAll()
  } catch (error) {
    actionError.value = asAppError(error).message
  } finally {
    busyClean.value = false
  }
}

async function handleSubmitReplace() {
  const titleKey = selectedTitleKey.value.trim()
  const body = replaceBody.value.trim()
  if (!titleKey || !body) {
    actionError.value = '请选择作品并填写换源/坏源说明'
    return
  }
  busyReplace.value = true
  actionError.value = ''
  actionFeedback.value = ''
  try {
    const episodeTags = replaceEpisodes.value
      .split(/[\s,，]+/)
      .map(s => s.trim().toUpperCase())
      .filter(Boolean)
    const res = await scoutRpc.submitReplaceRequest({
      titleKey,
      body,
      episodeTags,
    })
    replaceBody.value = ''
    replaceEpisodes.value = ''
    actionFeedback.value = `已提交换源工单 ${res.messageId}`
    if (await refreshTitleWorkHistory(titleKey)) await refreshAll()
  } catch (error) {
    actionError.value = asAppError(error).message
  } finally {
    busyReplace.value = false
  }
}

async function handleDeleteMemory(item: AgentMemoryItemView) {
  busyMemory.value = true
  actionError.value = ''
  try {
    await scoutRpc.deleteAgentMemory({
      scope: item.scope,
      titleKey: item.scope === 'title' ? item.titleKey || undefined : undefined,
      name: item.name,
    })
    memories.value = memories.value.filter(
      m => !(m.scope === item.scope && m.titleKey === item.titleKey && m.name === item.name),
    )
    actionFeedback.value = `已删除记忆：${item.name}`
  } catch (error) {
    actionError.value = asAppError(error).message
  } finally {
    busyMemory.value = false
  }
}

async function handleCreateMultiDriveRun() {
  const tmdbId = Number(quickTmdbId.value)
  const title = quickTitle.value.trim()
  const primary = scoutAccounts.value.find(a => a.id === primarySourceId.value)
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0 || !title || !primary) {
    actionError.value = '请填写有效的 TMDB ID、作品标题并选择主网盘'
    return
  }
  busyMultiCreate.value = true
  actionError.value = ''
  actionFeedback.value = ''
  try {
    const toTargetSpec = (account: typeof primary): SecondaryDriveTargetInput => {
      const platform = normalizeMediaAcquisitionPlatform(account.providerId === 'alipan-open' ? 'aliyun' : account.providerId)
      return {
        targetPlatform: platform,
        // Rust binds the native account UUID; remote userId is not an account key.
        targetUserId: account.id,
        targetDriveId: account.id,
        targetParentFileId: normalizeMediaAcquisitionRootFolder(platform, undefined),
      }
    }
    const primaryTarget = toTargetSpec(primary)
    const secondaryTargets: SecondaryDriveTargetInput[] = backupSourceIds.value
      .map(id => scoutAccounts.value.find(a => a.id === id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a))
      .slice(0, 5)
      .map(toTargetSpec)
    const run = await scoutRpc.createRun({
      kind: quickMediaType.value === 'movie' ? 'movie' : 'season',
      mode: quickMode.value,
      tmdbId,
      mediaType: quickMediaType.value,
      title,
      targetPlatform: primaryTarget.targetPlatform,
      targetUserId: primaryTarget.targetUserId,
      targetDriveId: primaryTarget.targetDriveId,
      targetParentFileId: primaryTarget.targetParentFileId,
      ...(secondaryTargets.length ? { secondaryTargets } : {}),
    })
    quickTitle.value = ''
    quickTmdbId.value = ''
    actionFeedback.value = `已创建多盘协同任务：${run.target.title}（主盘 ${primary.name}${secondaryTargets.length ? ` + ${secondaryTargets.length} 个备选盘` : ''}）`
    await refreshAll()
  } catch (error) {
    actionError.value = asAppError(error).message
  } finally {
    busyMultiCreate.value = false
  }
}

watch(selectedTitleKey, key => {
  void refreshTitleWorkHistory(key)
})

watch(
  () => store.scoutRevision,
  () => {
    void refreshAll()
  },
)

watch(
  () => sources.accounts,
  () => initializeDriveSelection(),
  { deep: true, immediate: true },
)

onMounted(async () => {
  await sources.refresh().catch(() => {})
  initializeDriveSelection()
  await refreshAll()
})

void boxplayerRpc
</script>

<template>
  <div class="na-acq-console" data-testid="acquisition-console-tab">
    <div class="na-acq-subtabs" role="tablist" aria-label="MediaScout 控制台子页签">
      <button
        v-for="(tab, index) in tabs"
        :id="`${tabId}-tab-${tab.key}`"
        :key="tab.key"
        type="button"
        role="tab"
        :aria-label="tab.label"
        :aria-selected="subTab === tab.key"
        :aria-controls="`${tabId}-panel-${tab.key}`"
        :tabindex="subTab === tab.key ? 0 : -1"
        :class="{ active: subTab === tab.key }"
        @click="subTab = tab.key"
        @keydown="onTabKeydown($event, index)"
      >{{ tab.label }}{{ tab.key === 'memory' ? ` (${memories.length})` : '' }}</button>
    </div>

    <p v-if="actionFeedback" class="na-feedback ok">{{ actionFeedback }}</p>
    <p v-if="actionError" role="alert" class="na-feedback err">{{ actionError }}</p>

    <p v-if="refreshError" role="alert" class="na-feedback err">{{ refreshError }}</p>
    <p v-if="historyError" role="alert" class="na-feedback err">{{ historyError }}</p>

    <div v-if="subTab === 'queue'" :id="`${tabId}-panel-queue`" role="tabpanel" :aria-labelledby="`${tabId}-tab-queue`" tabindex="0" class="na-acq-pane">
      <div class="na-acq-actions">
        <div class="na-view-pills">
          <button type="button" :class="{ active: queueView === 'tasks' }" @click="queueView = 'tasks'">任务</button>
          <button type="button" :class="{ active: queueView === 'tracking' }" @click="queueView = 'tracking'">追更</button>
          <button type="button" :class="{ active: queueView === 'notifications' }" @click="queueView = 'notifications'">通知</button>
        </div>
        <div class="na-ops-btns">
          <button
            type="button"
            class="na-op-btn"
            :disabled="busyPatrol"
            data-testid="scout-patrol-btn"
            @click="triggerPatrol"
          >
            <RefreshCw :size="12" :class="{ spinning: busyPatrol }" />
            <span>立即巡检</span>
          </button>
          <button
            type="button"
            class="na-op-btn"
            :disabled="busyClean"
            data-testid="scout-clean-staging-btn"
            @click="triggerCleanStaging"
          >
            <Trash2 :size="12" />
            <span>清理异常暂存</span>
          </button>
        </div>
      </div>

      <div v-if="cleanupReport" class="na-cleanup-report" data-testid="staging-cleanup-report">
        扫描 {{ cleanupReport.scannedDrives }} 盘 · 移除空暂存 {{ cleanupReport.removed }} · 调起恢复 {{ cleanupReport.queued }} · 未匹配跳过 {{ cleanupReport.skippedUnmatched }} · 未移除 {{ cleanupReport.notRemoved }} · 跳过深度 {{ cleanupReport.skippedDeep }}
      </div>

      <div class="na-embedded-acq">
        <AcquisitionWorkspace :view="queueView" />
      </div>
    </div>

    <div v-else-if="subTab === 'replace'" :id="`${tabId}-panel-replace`" role="tabpanel" :aria-labelledby="`${tabId}-tab-replace`" tabindex="0" class="na-acq-pane na-scroll">
      <section class="na-card">
        <h3><Sparkles :size="14" /> 提交对话式换源 / 坏源工单</h3>
        <div class="na-form-row">
          <label>
            <span>目标作品</span>
            <select v-model="selectedTitleKey" data-testid="replace-title-select">
              <option value="">选择作品或手动填写标识...</option>
              <option v-for="work in knownWorks" :key="work.titleKey" :value="work.titleKey">
                {{ work.label }}
              </option>
            </select>
          </label>
          <label>
            <span>作品 Key（如 tmdb_tv_123）</span>
            <input v-model="selectedTitleKey" placeholder="tmdb_tv_123" data-testid="replace-title-input" />
          </label>
          <label>
            <span>集数标签（可选，逗号分隔）</span>
            <input v-model="replaceEpisodes" placeholder="S01E01, S01E02" />
          </label>
          <label>
            <span>问题描述</span>
            <textarea v-model="replaceBody" rows="2" placeholder="例如：第2集字幕不对/缺中字，请重新找4K高码版本" data-testid="replace-body-input" />
          </label>
          <button
            type="button"
            class="na-primary-btn"
            :disabled="busyReplace || !selectedTitleKey.trim() || !replaceBody.trim()"
            data-testid="replace-submit-btn"
            @click="handleSubmitReplace"
          >
            提交换源请求
          </button>
        </div>
      </section>

      <section v-if="historyTitleKey === selectedTitleKey && selectedTitleKey" class="na-card">
        <h3>工单消息历史 ({{ workMessages.length }})</h3>
        <p v-if="!workMessages.length" class="na-muted">当前作品暂无工单沟通记录。</p>
        <ul v-else class="na-simple-list">
          <li v-for="msg in workMessages" :key="msg.id">
            <strong>[{{ msg.status }}] {{ msg.episodeTags.join(' ') || '全集/电影' }}</strong>
            <p>{{ msg.body }}</p>
            <p v-for="result in msg.results || []" :key="result.episode" class="na-reply" data-testid="replace-result-note"><strong>{{ result.episode }} · {{ result.outcome === 'replaced' ? '已落地新版本（旧版保留）' : '未找到可用替换' }}</strong><br />{{ result.note }}</p>
            <span v-if="msg.urgent" class="na-reply">已标为立即处理</span>
          </li>
        </ul>
      </section>

      <section v-if="historyTitleKey === selectedTitleKey && selectedTitleKey" class="na-card">
        <h3><ShieldBan :size="14" /> 已屏蔽坏源 ({{ rejectedResources.length }})</h3>
        <p v-if="!rejectedResources.length" class="na-muted">暂无坏源拉黑记录。</p>
        <ul v-else class="na-simple-list">
          <li v-for="rej in rejectedResources" :key="rej.id">
            <strong>{{ rej.label || rej.titleName || rej.id }}</strong>
            <span>{{ rej.episode || '全片' }} · {{ rej.reason }}</span>
          </li>
        </ul>
      </section>
    </div>

    <div v-else-if="subTab === 'memory'" :id="`${tabId}-panel-memory`" role="tabpanel" :aria-labelledby="`${tabId}-tab-memory`" tabindex="0" class="na-acq-pane na-scroll">
      <section class="na-card">
        <div class="na-card-head">
          <h3><Database :size="14" /> MediaScout 找源经验记忆</h3>
          <button type="button" class="na-op-btn" @click="refreshAll">
            <RefreshCw :size="12" />
            <span>刷新</span>
          </button>
        </div>
        <p v-if="hasSnapshot && !memories.length" class="na-muted">尚未积累找源策略或避坑记忆。</p>
        <ul v-else class="na-simple-list">
          <li v-for="item in memories" :key="`${item.scope}-${item.titleKey || 'global'}-${item.name}`" class="na-memory-row">
            <div class="na-memory-meta">
              <strong>{{ item.name }}</strong>
              <span class="na-pill">{{ item.scope === 'global' ? '全局' : item.titleName || item.titleKey }}</span>
              <span class="na-pill">{{ item.kind }}</span>
              <span v-if="item.provider" class="na-pill">{{ item.provider }}</span>
            </div>
            <p class="na-memory-desc">{{ item.description }}</p>
            <p class="na-memory-body">{{ item.body }}</p>
            <button
              type="button"
              class="na-danger-link"
              :disabled="busyMemory"
              :data-testid="`delete-memory-${item.name}`"
              @click="handleDeleteMemory(item)"
            >
              删除记忆
            </button>
          </li>
        </ul>
      </section>
    </div>

    <div v-else :id="`${tabId}-panel-platforms`" role="tabpanel" :aria-labelledby="`${tabId}-tab-platforms`" tabindex="0" class="na-acq-pane na-scroll">
      <section class="na-card">
        <h3>多网盘优先级转存（MultiDriveStorageV2）</h3>
        <p class="na-muted">主网盘空间不足或受限时，MediaScout 会按备选顺序自动续传（最多 5 盘）。</p>
        <div class="na-form-row">
          <label>
            <span>主目标网盘</span>
            <select v-model="primarySourceId">
              <option v-for="acc in scoutAccounts" :key="acc.id" :value="acc.id">
                {{ acc.name }} ({{ acc.providerId }})
              </option>
            </select>
          </label>
          <div class="na-backup-list">
            <span class="na-sub-label">备选网盘顺序：</span>
            <div v-if="backupSourceIds.length" class="na-ordered-backups">
              <div v-for="(id, idx) in backupSourceIds" :key="id" class="na-backup-item">
                <span>#{{ idx + 1 }} {{ scoutAccounts.find(a => a.id === id)?.name || id }}</span>
                <button type="button" :disabled="idx === 0" @click="moveBackupDrive(idx, -1)"><ArrowUp :size="11" /></button>
                <button type="button" :disabled="idx === backupSourceIds.length - 1" @click="moveBackupDrive(idx, 1)"><ArrowDown :size="11" /></button>
                <button type="button" @click="toggleBackupDrive(id)">移除</button>
              </div>
            </div>
            <div class="na-candidate-pills">
              <button
                v-for="acc in scoutAccounts.filter(a => a.id !== primarySourceId && !backupSourceIds.includes(a.id))"
                :key="acc.id"
                type="button"
                class="na-op-btn"
                @click="toggleBackupDrive(acc.id)"
              >
                + 备选 {{ acc.name }}
              </button>
            </div>
          </div>

          <div class="na-quick-multi-grid">
            <input v-model="quickTitle" placeholder="快速发起：作品名" />
            <input v-model="quickTmdbId" placeholder="TMDB ID" />
            <select v-model="quickMediaType">
              <option value="tv">剧集</option>
              <option value="movie">电影</option>
            </select>
            <select v-model="quickMode">
              <option value="track">追更</option>
              <option value="download">单次</option>
            </select>
          </div>
          <button
            type="button"
            class="na-primary-btn"
            :disabled="busyMultiCreate || !primarySourceId || !quickTitle.trim() || !quickTmdbId.trim()"
            data-testid="multi-drive-create-btn"
            @click="handleCreateMultiDriveRun"
          >
            {{ isPro() ? '发起多盘 MediaScout 任务' : '发起多盘任务（需 BoxPlayer Pro）' }}
          </button>
        </div>
      </section>

      <section class="na-card">
        <h3>各网盘 MediaScout 能力矩阵</h3>
        <div class="na-cap-list">
          <div v-for="cap in capabilities" :key="cap.platform" class="na-cap-item" :data-status="cap.status">
            <div class="na-cap-top">
              <strong>{{ cap.label }} ({{ cap.platform }})</strong>
              <span class="na-pill" :class="cap.status">
                {{ cap.status === 'enabled' ? '已启用' : '延后评估' }}
              </span>
            </div>
            <p class="na-muted">{{ cap.reason || (cap.status === 'enabled' ? '已支持 MediaScout 全流程转存与巡检' : '当前阶段延后接入') }}</p>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.na-acq-console {
  container: scout-acquisition / inline-size;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  gap: 8px;
}
.na-acq-console button {
  flex-shrink: 0;
  white-space: nowrap;
  word-break: normal;
}
.na-acq-console button svg {
  flex-shrink: 0;
}
.na-acq-subtabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px 0;
}
.na-acq-subtabs button,
.na-view-pills button,
.na-op-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 11px;
  cursor: pointer;
}
.na-acq-subtabs button.active,
.na-view-pills button.active {
  border-color: var(--primary);
  background: color-mix(in srgb, var(--primary) 14%, var(--background));
  color: var(--primary);
  font-weight: 600;
}
.na-acq-pane {
  min-width: 0;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.na-scroll {
  overflow-y: auto;
  padding: 6px 10px 16px;
  gap: 10px;
}
.na-acq-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 10px;
}
.na-view-pills,
.na-ops-btns {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 6px;
}
.na-op-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.na-cleanup-report,
.na-feedback {
  margin: 0 10px;
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 11px;
}
.na-cleanup-report,
.na-feedback.ok {
  background: color-mix(in srgb, var(--primary) 12%, var(--background));
  color: var(--primary);
}
.na-feedback.err {
  background: rgba(239, 68, 68, 0.12);
  color: #dc2626;
}
.na-embedded-acq {
  min-width: 0;
  flex: 1;
  min-height: 220px;
  overflow: hidden;
}
.na-card {
  min-width: 0;
  overflow-wrap: anywhere;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.na-card h3 {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.na-card-head {
  flex-wrap: wrap;
  gap: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.na-card-head h3 {
  flex: 1 1 160px;
  min-width: 0;
}
.na-form-row {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.na-form-row label {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  color: var(--muted-text);
}
.na-form-row input,
.na-form-row select,
.na-form-row textarea,
.na-quick-multi-grid input,
.na-quick-multi-grid select {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 12px;
}
.na-primary-btn {
  align-self: flex-start;
  padding: 6px 12px;
  border: 0;
  border-radius: 6px;
  background: var(--primary);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.na-primary-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.na-simple-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.na-simple-list li {
  border-top: 1px solid var(--border);
  padding-top: 8px;
  font-size: 12px;
}
.na-simple-list p {
  margin: 3px 0 0;
}
.na-reply {
  color: var(--primary);
}
.na-muted {
  margin: 0;
  font-size: 11px;
  color: var(--muted-text);
}
.na-memory-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.na-pill {
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  font-size: 10px;
  color: var(--muted-text);
}
.na-pill.enabled {
  color: var(--primary);
  border-color: var(--primary);
}
.na-pill.deferred {
  color: #d97706;
  border-color: color-mix(in srgb, #d97706 50%, var(--border));
}
.na-danger-link {
  margin-top: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #dc2626;
  font-size: 11px;
  cursor: pointer;
}
.na-backup-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.na-sub-label {
  font-size: 11px;
  color: var(--muted-text);
}
.na-ordered-backups,
.na-candidate-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.na-candidate-pills .na-op-btn {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.na-backup-item {
  max-width: 100%;
  flex-wrap: wrap;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  font-size: 11px;
}
.na-backup-item > span {
  flex: 1 1 120px;
  min-width: 0;
}
.na-quick-multi-grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) 80px 80px;
  gap: 6px;
}
.na-quick-multi-grid > * {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}
@container scout-acquisition (max-width: 560px) {
  .na-quick-multi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.na-cap-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.na-cap-item {
  border-top: 1px solid var(--border);
  padding-top: 6px;
}
.na-cap-top {
  flex-wrap: wrap;
  gap: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  margin-bottom: 2px;
}
.spinning {
  animation: na-spin 1s linear infinite;
}
@keyframes na-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
