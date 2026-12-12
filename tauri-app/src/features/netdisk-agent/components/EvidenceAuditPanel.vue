<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowRightLeft, Database, Download, FileCheck2, ShieldCheck, Trash2 } from 'lucide-vue-next'
import type { DownloadRecord } from '@/features/files/drive/nativeTransfers'
import { useAgentStore } from '../state/useAgentStore'
import { readDownloadBatchRecords } from '../tools/transferBridge'
import { searchLocalIndex } from '../agentClient'
import { asAppError } from '@/platform/native'
import type { IndexSearchResult } from '../types'
import { useFileSourcesStore } from '@/stores/fileSources'

const store = useAgentStore()
const sources=useFileSourcesStore()
function sourceName(id:string){return sources.accounts.find(account=>account.id===id)?.name||sources.snapshot.localFolders.find(folder=>folder.id===id)?.name||id}
const liveDownloads = ref<Record<string, DownloadRecord[]>>({})
let pollTimer: ReturnType<typeof setInterval> | null = null
const indexQuery=ref(''),indexSource=ref(''),indexBusy=ref(false),indexError=ref('')
const indexResult=ref<IndexSearchResult|null>(null)
watch([indexQuery,indexSource],()=>{indexResult.value=null;indexError.value=''})
let disposed=false
async function searchSnapshot(){
  if(indexBusy.value||!indexQuery.value.trim())return
  indexBusy.value=true;indexError.value='';indexResult.value=null
  try{
    const result=await searchLocalIndex({query:indexQuery.value.trim(),...(indexSource.value?{sourceId:indexSource.value}:{}),limit:100})
    if(!disposed)indexResult.value=result
  }catch(error){if(!disposed)indexError.value=asAppError(error).message}
  finally{if(!disposed)indexBusy.value=false}
}

async function refreshDownloads() {
  if (!store.downloadBatches.length) return
  for (const batch of store.downloadBatches) {
    const records = await readDownloadBatchRecords(batch.downloadIds).catch(() => [])
    liveDownloads.value = {
      ...liveDownloads.value,
      [batch.id]: records,
    }
  }
}

watch(
  () => store.downloadBatches.length,
  len => {
    if (len > 0) void refreshDownloads()
  },
  { immediate: true },
)

onMounted(() => {
  void store.refreshIndexStats()
  void store.refreshRelayJobs()
  pollTimer = setInterval(() => {
    if (store.downloadBatches.length > 0) {
      void refreshDownloads()
    }
  }, 2500)
})

onUnmounted(() => {
  disposed=true
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
})

function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(0, Math.round(bytes / 1024))} KB`
}
</script>

<template>
  <div class="na-evidence-panel" data-testid="evidence-audit-panel">
    <section v-if="store.relayJobs.length" class="na-ev-section" data-testid="ev-relay-section">
      <h3>
        <ArrowRightLeft :size="13" />
        <span>跨盘接力搬运 ({{ store.relayJobs.length }})</span>
      </h3>
      <ul class="na-ev-list">
        <li v-for="job in store.relayJobs" :key="job.id" :data-testid="`relay-job-${job.id}`">
          <div class="na-ev-row-head">
            <strong>{{ job.sourceName }}</strong>
            <span class="na-ev-pill">{{ job.stage }}</span>
          </div>
          <span>{{ job.sourceProviderId }} → {{ job.targetProviderId }} · 冲突策略 {{ job.conflict }}</span>
          <code v-if="job.verifiedSha256">SHA-256: {{ job.verifiedSha256.slice(0, 16) }}…</code>
          <span v-if="job.errorMessage" class="na-ev-err">{{ job.errorMessage }}</span>
          <div class="na-ev-actions">
            <button
              v-if="job.stage === 'downloading' || job.stage === 'uploading'"
              type="button"
              class="na-ev-btn"
              @click="store.pauseRelay(job.id)"
            >
              暂停
            </button>
            <button
              v-if="job.stage === 'paused'"
              type="button"
              class="na-ev-btn primary"
              :data-testid="`relay-resume-${job.id}`"
              @click="store.resumeRelay(job.id)"
            >
              断点续传
            </button>
            <button
              v-if="!['completed', 'cancelled', 'failed'].includes(job.stage)"
              type="button"
              class="na-ev-btn"
              @click="store.cancelRelay(job.id)"
            >
              取消并清缓存
            </button>
          </div>
        </li>
      </ul>
    </section>

    <section class="na-ev-section" data-testid="ev-fts-index-section">
      <h3>
        <Database :size="13" />
        <span>本地 FTS5 目录快照索引 ({{ store.indexStats.length }} 个来源)</span>
      </h3>
      <form class="na-index-search" @submit.prevent="searchSnapshot">
        <label>快照关键词<input v-model="indexQuery" :disabled="indexBusy" aria-label="快照关键词" /></label>
        <fieldset class="na-index-sources"><legend>快照来源</legend><button type="button" class="na-ev-btn" :aria-pressed="indexSource===''" :disabled="indexBusy" @click="indexSource=''">所有已索引来源</button><button v-for="stat in store.indexStats" :key="stat.sourceId" type="button" class="na-ev-btn" :data-source-id="stat.sourceId" :aria-pressed="indexSource===stat.sourceId" :disabled="indexBusy" @click="indexSource=stat.sourceId">{{sourceName(stat.sourceId)}}</button></fieldset>
        <button class="na-ev-btn" :disabled="indexBusy||!indexQuery.trim()">{{indexBusy?'检索中…':'仅搜索本地快照'}}</button>
      </form>
      <p>搜索不调用 AI 或网盘 API；可离线检索已保存快照。收藏目录在后台低速更新，清除来源索引会暂停该来源的后台更新直至应用重启；写入前仍需实时校验。</p>
      <p v-if="indexError" role="alert" class="na-ev-err">{{indexError}}</p>
      <template v-if="indexResult">
        <p role="status">命中 {{indexResult.entries.length}} 项 · {{indexResult.elapsedMs}} ms · 已索引 {{indexResult.totalIndexed}} 项</p>
        <ul class="na-ev-list"><li v-for="entry in indexResult.entries" :key="entry.entryKey"><strong>{{entry.name}}</strong><span>{{entry.sourceId}} · {{entry.size}} B</span><code>文件 {{entry.fileId}} · 父目录 {{entry.parentId}}</code></li></ul>
      </template>
      <p v-if="!store.indexStats.length" class="na-ev-empty">
        收藏目录或由助手列出的网盘目录会建立只读元数据快照（写前仍强制实时 Pre-flight）。
      </p>
      <ul v-else class="na-ev-list">
        <li v-for="stat in store.indexStats" :key="stat.sourceId">
          <div class="na-ev-row-head">
            <strong>{{ stat.sourceId }}</strong>
            <button
              type="button"
              class="na-ev-btn"
              :data-testid="`clear-source-index-${stat.sourceId}`"
              @click="store.clearSourceIndex(stat.sourceId)"
            >
              <Trash2 :size="11" />
              <span>清除索引</span>
            </button>
          </div>
          <span>已索引 {{ stat.entryCount }} 条（含 {{ stat.dirCount }} 目录 · {{ formatSize(stat.totalBytes) }}）</span>
        </li>
      </ul>
    </section>

    <section v-if="store.downloadBatches.length" class="na-ev-section">
      <h3>
        <Download :size="13" />
        <span>原生下载入队进度 ({{ store.downloadBatches.length }})</span>
      </h3>
      <ul class="na-ev-list">
        <li v-for="batch in store.downloadBatches" :key="batch.id">
          <strong>{{ batch.accountName }} → {{ batch.destination }}</strong>
          <span>共 {{ batch.downloadIds.length }} 项（后台原生队列持久运行）</span>
          <div
            v-for="item in liveDownloads[batch.id] || []"
            :key="item.id"
            class="na-dl-item"
          >
            <span>{{ item.destination.split(/[\\/]/).at(-1) || item.fileId }}</span>
            <span>{{ item.status }} · {{ formatSize(item.offset) }} / {{ formatSize(item.size) }}</span>
          </div>
        </li>
      </ul>
    </section>

    <section class="na-ev-section">
      <h3>
        <FileCheck2 :size="13" />
        <span>执行核销回执 ({{ store.activePlanReceipts.length }})</span>
      </h3>
      <p v-if="!store.activePlanReceipts.length" class="na-ev-empty">当前方案尚未执行写操作。</p>
      <ul v-else class="na-ev-list">
        <li v-for="rcpt in store.activePlanReceipts" :key="rcpt.id">
          <strong>{{ rcpt.status }} · action={{ rcpt.actionId }}</strong>
          <code>idempotency={{ rcpt.idempotencyKey }}</code>
          <span v-if="rcpt.verificationJson" class="na-ev-mono">
            核销：{{ rcpt.verificationJson }}
          </span>
          <span v-if="rcpt.errorMessage" class="na-ev-err">{{ rcpt.errorMessage }}</span>
        </li>
      </ul>
    </section>

    <section class="na-ev-section">
      <h3>
        <ShieldCheck :size="13" />
        <span>已签发 ScopedHandle ({{ store.activeHandles.length }})</span>
      </h3>
      <p v-if="!store.activeHandles.length" class="na-ev-empty">本会话暂无工具返回的 Handle。</p>
      <ul v-else class="na-ev-list">
        <li v-for="handle in store.activeHandles" :key="handle.handleId">
          <strong>{{ handle.name }}</strong>
          <code>{{ handle.handleId }}</code>
          <span>{{ handle.isDir ? '目录' : '文件' }} · provider={{ handle.providerId }}</span>
        </li>
      </ul>
    </section>

    <section class="na-ev-section">
      <h3>运行轨迹 ({{ store.activeDetail?.runs.length || 0 }})</h3>
      <ul class="na-ev-list">
        <li v-for="run in store.activeDetail?.runs || []" :key="run.id">
          <strong>{{ run.subagentKind }} · {{ run.status }}</strong>
          <code>{{ run.id }}</code>
          <span v-if="run.errorMessage" class="na-ev-err">{{ run.errorMessage }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.na-evidence-panel {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.na-ev-section h3 {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0 0 8px;
  font-size: 12px;
}
.na-ev-empty {
  margin: 0;
  font-size: 12px;
  color: var(--muted-text);
}
.na-ev-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.na-ev-list li {
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--background);
  font-size: 11px;
}
.na-ev-list code,
.na-ev-mono {
  font-family: var(--bp-font-mono);
  font-size: 10px;
  color: var(--muted-text);
  word-break: break-all;
}
.na-dl-item {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding-top: 3px;
  border-top: 1px dashed var(--border);
}
.na-ev-err {
  color: #dc2626;
}
.na-ev-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}
.na-ev-row-head strong { flex: 1 1 130px; min-width: 0; overflow-wrap: anywhere; }
.na-ev-pill {
  flex: 0 0 auto;
  white-space: nowrap;
  padding: 1px 6px;
  border-radius: var(--bp-radius-xs);
  border: 1px solid var(--border);
  background: var(--secondary);
  font-size: 10px;
}
.na-ev-actions {
  display: flex;
  gap: 6px;
  margin-top: 3px;
}
.na-ev-btn {
  flex: 0 0 auto;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 7px;
  border-radius: var(--bp-radius-xs);
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 10px;
  cursor: pointer;
}
.na-ev-btn.primary {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
.na-index-search{display:flex;flex-wrap:wrap;gap:8px;align-items:end}
.na-index-search label{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 150px}
.na-index-search input{min-width:0;width:100%;box-sizing:border-box;border:1px solid var(--border);border-radius:var(--bp-radius-xs);padding:5px;background:var(--background);color:var(--foreground)}
.na-index-sources{flex:1 1 100%;min-width:0;margin:0;padding:6px;border:1px solid var(--border);display:flex;flex-wrap:wrap;gap:6px}
.na-index-sources button[aria-pressed=true]{border-color:var(--primary);color:var(--primary)}
</style>
