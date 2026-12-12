<template>
  <a-modal :visible="visible" :footer="false" :closable="false" :mask-closable="!running" :width="820" modal-class="server-speed-modal" @cancel="close">
    <div class="speed-header">
      <button type="button" :aria-label="t('unified.back')" @click="target ? backToBrowser() : stack.length ? up() : close()"><ChevronLeft :size="20" /></button>
      <h2>{{ target ? t('mediaServer.speedTest') : stack[stack.length - 1]?.title || server.name }}</h2>
      <button v-if="target" type="button" class="start-button" @click="running ? stop() : start()">{{ t(running ? 'mediaServer.stopTest' : 'mediaServer.startTest') }}</button>
      <button v-else type="button" class="view-button" :aria-label="t(viewMode === 'list' ? 'mediaServer.gridView' : 'mediaServer.listView')" @click="viewMode = viewMode === 'list' ? 'grid' : 'list'"><LayoutGrid v-if="viewMode === 'list'" :size="18" /><List v-else :size="18" /></button>
    </div>
    <div v-if="!target" class="speed-browser">
      <div v-if="loading && !items.length" class="browser-loading"><MediaLoadingIndicator :size="72" /></div>
      <div v-else-if="error && !items.length" role="alert" class="browser-message error">{{ error }} <button type="button" @click="retry">{{ t('mediaServer.retry') }}</button></div>
      <p v-else-if="!items.length" class="browser-message">{{ t('mediaServer.speedEmpty') }}</p>
      <div v-else class="file-browser" :class="{ 'file-browser-grid': viewMode === 'grid' }">
        <FileBrowserCard v-for="item in items" :key="item.id" :name="item.title" :directory="isFolder(item)" :thumbnail="itemImage(item)" :mode="viewMode" @open="select(item)" />
        <button v-if="hasNextPage" type="button" class="load-more" :disabled="loading" @click="loadMore"><MediaLoadingIndicator v-if="loading" :size="28" />{{ loading ? '' : t('mediaServer.speedMore') }}</button>
      </div>
      <div v-if="error && items.length" role="alert" class="browser-message error">{{ error }} <button type="button" @click="retry">{{ t('mediaServer.retry') }}</button></div>
    </div>
    <div v-else class="speed-results">
      <h3>{{ target.fileName }}</h3>
      <p>{{ (bytes / 1048576).toFixed(1) }} MiB<span v-if="target.fileSize"> / {{ (target.fileSize / 1048576).toFixed(1) }} MiB</span></p>
      <progress v-if="target.fileSize" :value="bytes" :max="target.fileSize" />
      <div class="speed-metrics"><div>{{ t('mediaServer.speedCurrent') }}<strong>{{ current.toFixed(2) }} Mbps</strong></div><div>{{ t('mediaServer.speedAverage') }}<strong>{{ average.toFixed(2) }} Mbps</strong></div><div>{{ t('mediaServer.speedMinimum') }}<strong>{{ minimum.toFixed(2) }} Mbps</strong></div></div>
      <svg class="speed-chart" viewBox="0 0 640 240" preserveAspectRatio="none" role="img" :aria-label="t('mediaServer.speedCurve')"><path v-for="y in [0, 60, 120, 180, 240]" :key="y" :d="`M 0 ${y} H 640`" class="grid" /><polyline v-if="samples.length" :points="chartPoints" /></svg>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
    </div>
  </a-modal>
</template>

<script setup lang="ts">
import {nativeCall} from '@/platform/native'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronLeft, LayoutGrid, List } from 'lucide-vue-next'
import FileBrowserCard from './FileBrowserCard.vue'
import MediaLoadingIndicator from './MediaLoadingIndicator.vue'
import { toMsCacheUrl } from '../adapters/serverBrowse'
import { t } from './i18n'
import type { MediaServerConfig } from '../adapters/types'
import type { MediaServerLibraryNode, MediaServerDownloadInfo } from '../adapters/serverBrowse'
import { getMediaServerDownloadInfo, getMediaServerLibraries, getMediaServerLibraryPagedItems } from '../adapters/serverBrowse'

const props = defineProps<{ visible: boolean; server: MediaServerConfig }>()
const emit = defineEmits<{ (event: 'update:visible', value: boolean): void }>()
const items = ref<MediaServerLibraryNode[]>([])
const stack = ref<MediaServerLibraryNode[]>([])
const page = ref(0)
const hasNextPage = ref(false)
const loading = ref(false)
const error = ref('')
const target = ref<MediaServerDownloadInfo | null>(null)
const running = ref(false)
const bytes = ref(0)
const current = ref(0)
const average = ref(0)
const minimum = ref(0)
const samples = ref<number[]>([])
const viewMode = ref<'list' | 'grid'>('list')
const chartPoints = computed(() => {
  const max = Math.max(1, ...samples.value)
  return samples.value.map((value, index) => `${(index * 640 / Math.max(1, samples.value.length - 1)).toFixed(1)},${(240 - value / max * 228).toFixed(1)}`).join(' ')
})
let testId='',speedTimer:ReturnType<typeof setTimeout>|undefined,speedGeneration=0
let requestNumber = 0

const isFolder = (item: MediaServerLibraryNode) => item.kind === 'folder' || item.kind === 'series' || item.kind === 'season'
const itemImage = (item: MediaServerLibraryNode) => isFolder(item) ? '' : toMsCacheUrl(props.server.id, item.images?.primary || item.images?.thumb || item.poster || '')

async function loadRoot() {
  const current = ++requestNumber
  loading.value = true
  error.value = ''
  try {
    const result = await getMediaServerLibraries(props.server)
    if (current === requestNumber) { items.value = result; hasNextPage.value = false }
  } catch (cause) { if (current === requestNumber) error.value = String(cause) }
  finally { if (current === requestNumber) loading.value = false }
}

async function loadDirectory(parent: MediaServerLibraryNode, nextPage = 0) {
  const current = ++requestNumber
  loading.value = true
  error.value = ''
  try {
    const result = await getMediaServerLibraryPagedItems(props.server, parent.id, nextPage, { collectionType: parent.collectionType })
    if (current === requestNumber) {
      items.value = nextPage ? [...items.value, ...result.items] : result.items
      hasNextPage.value = result.hasNextPage
      page.value = nextPage
    }
  } catch (cause) { if (current === requestNumber) error.value = String(cause) }
  finally { if (current === requestNumber) loading.value = false }
}

async function select(item: MediaServerLibraryNode) {
  if (isFolder(item)) { stack.value.push(item); await loadDirectory(item); return }
  loading.value = true
  error.value = ''
  try { target.value = await getMediaServerDownloadInfo(props.server, item.id) }
  catch (cause) { error.value = String(cause) }
  finally { loading.value = false }
}

async function up() {
  stack.value.pop()
  const parent = stack.value[stack.value.length - 1]
  if (parent) await loadDirectory(parent)
  else await loadRoot()
}
function loadMore() { const parent = stack.value[stack.value.length - 1]; if (parent && !loading.value) void loadDirectory(parent, page.value + 1) }
function retry() { const parent = stack.value[stack.value.length - 1]; if (parent) void loadDirectory(parent, page.value); else void loadRoot() }
function stop(){speedGeneration++;if(speedTimer)clearTimeout(speedTimer);if(testId)void nativeCall('server_speed_cancel',{testId}).catch(()=>{});testId='';running.value=false}
function backToBrowser() { stop(); target.value = null; error.value = '' }
function close() { stop(); emit('update:visible', false) }

interface SpeedSnapshot{id:string;status:string;bytes:number;currentMbps:number;averageMbps:number;minimumMbps:number;samples:number[];error?:string}
function applySpeed(value:SpeedSnapshot){testId=value.id;bytes.value=value.bytes;current.value=value.currentMbps;average.value=value.averageMbps;minimum.value=value.minimumMbps;samples.value=value.samples;running.value=value.status==='running';error.value=value.error||''}
async function start(){if(!target.value||running.value)return;const version=++speedGeneration;running.value=true;error.value='';try{const value=await nativeCall<SpeedSnapshot>('server_speed_start',{requestId:crypto.randomUUID(),accountId:props.server.id,itemId:target.value.itemId});if(version!==speedGeneration){await nativeCall('server_speed_cancel',{testId:value.id});return}applySpeed(value);async function poll(){try{const current=await nativeCall<SpeedSnapshot>('server_speed_state',{testId});if(version!==speedGeneration)return;applySpeed(current);if(running.value)speedTimer=setTimeout(()=>void poll(),250)}catch(cause){error.value=String(cause);running.value=false}}if(running.value)speedTimer=setTimeout(()=>void poll(),250)}catch(cause){if(version===speedGeneration){error.value=String(cause);running.value=false}}}

watch(() => props.visible, (visible) => {
  if (visible) { stack.value = []; target.value = null; void loadRoot() }
  else { requestNumber++; stop() }
}, { immediate: true })
onBeforeUnmount(stop)
</script>

<style>
.server-speed-modal.arco-modal,:root.dark .arco-modal.server-speed-modal{width:min(820px,calc(100vw - 32px))!important;min-width:min(820px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:hidden;background: var(--bp-surface-overlay) !important;color:var(--bp-text-primary)}
.server-speed-modal .arco-modal-body{box-sizing:border-box;width:100%;min-width:0;padding:0!important}
</style>
<style scoped>
.speed-header{display:grid;grid-template-columns:44px 1fr auto;align-items:center;gap:12px;padding:10px 16px;min-height:58px;border-bottom:1px solid var(--bp-border-subtle)}.speed-header h2{margin:0;text-align:left;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.speed-header button{display:grid;place-items:center;min-width:34px;min-height:34px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-pill);background:var(--bp-surface-subtle);color:var(--bp-text-primary);cursor:pointer}.speed-header .start-button{padding:0 16px;border-radius:var(--bp-radius-pill);white-space:nowrap;background:var(--bp-brand-primary);border-color:var(--bp-brand-primary);color:var(--bp-brand-on-primary)}.speed-browser{min-height:300px;max-height:min(72vh,720px);overflow:auto;background:var(--bp-surface-canvas)}.browser-loading{min-height:300px;display:grid;place-items:center}.file-browser{display:flex;flex-direction:column;padding:0 16px}.file-browser-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(174px,1fr));gap:24px 20px;padding:20px}.file-browser-grid :deep(.folder-browser-card){width:174px}.browser-message{padding:32px 24px;color:var(--bp-text-secondary)}.browser-message button,.load-more{border:0;background:transparent;color:var(--bp-brand-primary);cursor:pointer}.load-more{min-height:60px;display:flex;align-items:center;justify-content:center;padding:16px;text-align:center}.speed-results{padding:24px;min-height:300px;max-height:65vh;overflow:auto}.speed-results h3{font-size:18px}.speed-results progress{width:100%;accent-color:var(--bp-brand-primary)}.speed-metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:24px 0}.speed-metrics div{padding:16px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-md);background:var(--bp-surface-elevated)}.speed-metrics strong{display:block;margin-top:8px;color:var(--bp-brand-primary);font-size:18px}.speed-chart{width:100%;height:240px;background:var(--bp-surface-subtle);border-radius:var(--bp-radius-md)}.speed-chart .grid{stroke:var(--bp-border-subtle);stroke-width:1}.speed-chart polyline{fill:none;stroke:var(--bp-brand-primary);stroke-width:3}.error{color:var(--bp-status-danger)}
</style>
