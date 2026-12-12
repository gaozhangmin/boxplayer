<script setup lang="ts">
import SavedSourceEditor from '@/features/sources/SavedSourceEditor.vue'
import {useFileSourcesStore} from '@/stores/fileSources'
import { computed, nextTick, ref, watch, onUnmounted } from 'vue'
import { Folder, Network, ChevronRight, ChevronLeft, Plus, Monitor, X, ArrowDownUp, Pencil } from 'lucide-vue-next'
import FileSourceBrowser from './FileSourceBrowser.vue'
import UserLogin from './UserLogin.vue'
import ServerRegistry from '../adapters/NativeServerRegistry.vue'
import type { MediaServerConfig, MediaServerType } from '../adapters/serverTypes'
import type { IAliGetFileModel } from '../adapters/sourceServices'
import MediaServerIcon from './MediaServerIcon.vue'
import { getDriveProviderMeta } from '../adapters/sourceServices'
import { useMediaLibraryStore } from '../adapters/sourceServices'
import {message,chooseLocal,cancelLocal,saveChosenLocalFolder,type LocalFolderSelection} from '../adapters/sourceServices'
import { t } from './i18n'
import { nativeCall, asAppError } from '@/platform/native'

const props = defineProps<{ embedded?: boolean; sidebarCollapsed?: boolean; visible: boolean; deviceName: string; sources: Array<{ id: string; name: string; icon?: string; favorite?: boolean; driveServerId?: string; server?: MediaServerConfig; folder: IAliGetFileModel; drives?: Array<{ label: string; folder: IAliGetFileModel }> }> }>()
const emit = defineEmits<{ 'toggle-root': [id: string]; close: []; connected: []; transfers: [] }>()
const editingId=ref(''),sourceStore=useFileSourcesStore()
const editingAccount=computed(()=>sourceStore.accounts.find(account=>account.id===editingId.value))
const selected = ref('add')
function openTransfers(){emit('transfers')}
type Detail = { kind: 'cloud'; provider: string } | { kind: 'server'; type: MediaServerType } | { kind: 'local' }
const detail = ref<Detail>()
const sourcePane = ref<HTMLElement>()
const picker = ref<HTMLElement>()
let previousChoice: { key: string; scrollTop: number } | undefined
function rememberChoice(event: MouseEvent) {
  const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-source-choice]') : null
  if (button?.dataset.sourceChoice) previousChoice = { key: button.dataset.sourceChoice, scrollTop: picker.value?.scrollTop ?? 0 }
}
watch(detail, async (next, previous) => {
  await nextTick()
  if (!props.visible || selected.value !== 'add' || detail.value !== next || !sourcePane.value?.isConnected) return
  if (next && !previous) {
    sourcePane.value.querySelector<HTMLButtonElement>('button.file-source-back,button.sheet-back')?.focus({ preventScroll: true })
  } else if (!next && previous && previousChoice && picker.value) {
    const choice = previousChoice
    previousChoice = undefined
    picker.value.scrollTop = choice.scrollTop
    picker.value.querySelector<HTMLButtonElement>(`[data-source-choice="${choice.key}"]`)?.focus({ preventScroll: true })
  }
})
const authorizing = ref(false)
const sourceName = ref('')
const localSelection = ref<LocalFolderSelection>()
const localPath = computed(() => localSelection.value?.path ?? '')
function clearLocalSelection() {
  const selection = localSelection.value
  localSelection.value = undefined
  if (selection) void cancelLocal(selection.id)
}
const savingLocal = ref(false)
const cloud139Pending = ref('')
const selectedSource = computed(() => props.sources.find(s => s.id === selected.value))
const clouds = ['google', 'dropbox', 'onedrive', 'box', 'aliyun', 'cloud123', '115', 'baidu', 'pikpak', 'quark', '139', '189', 'guangya'].map(getDriveProviderMeta)
const detailLabel = computed(() => detail.value?.kind === 'cloud' ? getDriveProviderMeta(detail.value.provider).label : detail.value?.kind === 'local' ? t('source.folder') : '')
const remote = computed(() => detail.value?.kind === 'cloud' && ['smb', 'ftp', 'nfs', 'webdav', 'alist'].includes(detail.value.provider))
function cancelCloud139() {
  const requestId = cloud139Pending.value
  cloud139Pending.value = ''
  if (requestId) void nativeCall('auth_cancel', { requestId }).catch(() => {})
}
function resetDetail() { cancelCloud139(); clearLocalSelection(); detail.value = undefined; authorizing.value = false; sourceName.value = '' }
function selectSource(id: string) { editingId.value=''; if (savingLocal.value) return; previousChoice = undefined; resetDetail(); selected.value = id }
function openCloud(provider: string) {
  resetDetail()
  detail.value = { kind: 'cloud', provider }
  sourceName.value = t('source.defaultName', { type: getDriveProviderMeta(provider).label })
}
function connected() { resetDetail(); emit('connected') }
async function connectSource() {
  const target = detail.value
  if (target?.kind === 'local') return saveLocalFolder()
  if (target?.kind !== 'cloud') return
  if (target.provider !== '139') { authorizing.value = true; return }
  if (cloud139Pending.value) return
  const requestId = crypto.randomUUID()
  cloud139Pending.value = requestId
  try {
    await nativeCall('cloud139_web_login', { requestId, name: sourceName.value.trim() || t('source.defaultName', { type: detailLabel.value }) })
    if (cloud139Pending.value === requestId) {
      cloud139Pending.value = ''
      connected()
    }
  } catch (cause) {
    if (cloud139Pending.value === requestId) message.error(asAppError(cause).message)
  } finally {
    if (cloud139Pending.value === requestId) cloud139Pending.value = ''
  }
}
async function chooseLocalFolder() {
  try { const selection=await chooseLocal();if(!selection)return;localSelection.value=selection;if(!sourceName.value.trim())sourceName.value=selection.name }
  catch(error){message.error(asAppError(error).message)}
}
onUnmounted(()=>{cancelCloud139();clearLocalSelection()})
async function saveLocalFolder() {
  const selection = localSelection.value
  if (!selection || savingLocal.value || useMediaLibraryStore().isScanning) return
  savingLocal.value = true
  try {
    await saveChosenLocalFolder(selection, sourceName.value.trim() || undefined)
    localSelection.value = undefined
    connected()
  }
  catch (error) { message.error(asAppError(error).message) }
  finally { savingLocal.value = false }
}
watch(() => props.visible, () => { if (!savingLocal.value) { previousChoice = undefined; selected.value = 'add'; resetDetail() } })
</script>

<template>
  <component :is="embedded ? 'section' : 'a-modal'" :class="{'add-file-source-modal native-source-content':embedded}" modal-class="add-file-source-modal" :visible="visible" :closable="false" :width="840" :footer="false" :mask-closable="!savingLocal" unmount-on-close @cancel="emit('close')">
    <div class="file-source-layout" :class="{'is-sidebar-collapsed':sidebarCollapsed}">
      <button v-if="!embedded" class="file-source-close" :disabled="savingLocal" :aria-label="t('common.close')" @click="emit('close')"><X :size="18" :stroke-width="1.75" /></button>
      <aside class="file-source-sidebar">
        <div class="file-source-navigation">
          <button :disabled="savingLocal" :aria-label="t('transfer.title')" @click="openTransfers"><ArrowDownUp :size="20"/><span>{{ t('transfer.title') }}</span></button>
          <p>{{ t('source.saved') }}</p>
          <button :disabled="savingLocal" :aria-label="t('source.addShare')" :class="{ selected: selected === 'add' }" :aria-current="selected === 'add' ? 'page' : undefined" @click="selectSource('add')"><Plus :size="20" /><span>{{ t('source.addShare') }}</span></button>
          <button :disabled="savingLocal" :aria-label="deviceName" :class="{ selected: selected === 'device' }" :aria-current="selected === 'device' ? 'page' : undefined" @click="selectSource('device')"><Monitor :size="20" /><span>{{ deviceName }}</span></button>
          <div v-for="source in sources" :key="source.id" class="saved-source-row" :class="{selected:selected===source.id}"><button :aria-label="source.name" :aria-current="selected === source.id ? 'page' : undefined" :disabled="savingLocal" @click="selectSource(source.id)"><img v-if="source.icon" :src="source.icon" alt=""/><Folder v-else :size="20"/><span>{{source.name}}</span></button><button class="saved-source-edit" :disabled="savingLocal" :aria-label="t('mediaServer.editServer',{type:source.name})" @click="selectSource(source.id);editingId=source.id"><Pencil :size="15"/></button></div>
        </div>
      </aside>
      <main ref="sourcePane" class="file-source-main">
        <SavedSourceEditor v-if="editingAccount" :key="editingAccount.id" :account="editingAccount" @saved="emit('connected')" @removed="editingId='';selectSource('add');emit('connected')"/>
        <ServerRegistry v-else-if="selected === 'add' && detail?.kind === 'server'" :key="detail.type" form-only embedded :default-type="detail.type" @close="resetDetail" @saved="connected" />
        <template v-else>
          <header class="file-source-heading">
            <button v-if="detail" class="file-source-back" :disabled="savingLocal" :aria-label="t('unified.back')" @click="resetDetail"><ChevronLeft :size="20" /></button>
            <h2>{{ detail?.kind === 'local' ? t('unified.addLocalFolder') : detail ? t('source.add', { type: detailLabel }) : selected === 'add' ? t('source.addTitle') : selected === 'device' ? deviceName : selectedSource?.name }}</h2>
          </header>
          <FileSourceBrowser v-if="selected !== 'add'" :device="selected === 'device'" :source="selectedSource" @toggle-root="emit('toggle-root', selected)" />
          <UserLogin v-else-if="detail?.kind === 'cloud' && (authorizing || remote)" :key="detail.provider" embedded :provider="detail.provider" :source-name="sourceName.trim() || t('source.defaultName', { type: detailLabel })" @connected="connected" @cancel="resetDetail" />
          <form v-else-if="detail" class="source-connection-form" @submit.prevent="connectSource">
            <div class="source-field"><label for="source-name">{{ t('mediaServer.name') }}</label><input id="source-name" v-model="sourceName" :disabled="savingLocal" :placeholder="t('source.defaultName', { type: detailLabel })" autocomplete="off" /></div>
            <div class="source-field"><label>{{ t('mediaServer.protocol') }}</label><span>{{ detail.kind === 'local' ? deviceName : detailLabel }}</span></div>
            <div v-if="detail.kind === 'local'" class="source-field source-local-path"><label>{{ t('source.folder') }}</label><div><span>{{ localPath }}</span><button type="button" :disabled="savingLocal" @click="chooseLocalFolder">{{ t('source.chooseFolder') }}</button></div></div>
            <div class="source-actions"><button type="submit" :disabled="savingLocal || !!cloud139Pending || (detail.kind === 'local' && (!localPath || useMediaLibraryStore().isScanning))">{{ detail.kind === 'local' ? t('common.save') : t('mediaServer.connect') }}</button></div>
          </form>
          <div v-else ref="picker" class="source-picker" @click.capture="rememberChoice">
            <h3>{{ t('source.local') }}</h3>
            <div class="source-group"><button data-glass-control="off" data-source-choice="local" @click="detail = { kind: 'local' }"><Folder class="local-source-icon" :size="28" /><span>{{ t('unified.addLocalFolder') }}</span><ChevronRight :size="16" /></button></div>
            <h3>{{ t('source.network') }}</h3>
            <div class="source-group"><button data-glass-control="off" v-for="provider in ['smb', 'ftp', 'nfs', 'webdav', 'alist']" :data-source-choice="provider" :key="provider" @click="openCloud(provider)"><img :src="getDriveProviderMeta(provider).icon" alt="" /><span>{{ getDriveProviderMeta(provider).label }}</span><ChevronRight :size="16" /></button></div>
            <h3>{{ t('source.cloud') }}</h3>
            <div class="source-group"><button data-glass-control="off" v-for="provider in clouds" :data-source-choice="provider.key" :key="provider.key" @click="openCloud(provider.key)"><img :src="provider.icon" alt="" /><span>{{ provider.label }}</span><ChevronRight :size="16" /></button></div>
            <h3>{{ t('source.servers') }}</h3>
            <div class="source-group"><button data-glass-control="off" v-for="type in (['plex', 'emby', 'jellyfin'] as const)" :data-source-choice="type" :key="type" @click="detail = { kind: 'server', type }"><MediaServerIcon :server="{ type }" :size="28" /><span>{{ type === 'plex' ? 'Plex' : type === 'emby' ? 'Emby' : 'Jellyfin' }}</span><ChevronRight :size="16" /></button></div>
          </div>
        </template>
      </main>
    </div>
  </component>
</template>

<style scoped>
.source-picker{flex:1;overflow:auto;padding:0 30px 24px}
.source-picker h3{font-size:12px;color:var(--color-text-3);font-weight:500;margin:20px 0 10px}
.source-group button{display:flex;align-items:center;gap:14px;width:100%;min-height:44px;padding:8px 0;background:transparent;color:var(--color-text-1);font:inherit;font-size:14px;font-weight:500;border:0;text-align:left;cursor:pointer}
.source-group button:hover{background:var(--color-fill-2)}
.source-group button:focus-visible{outline:2px solid var(--bp-border-focus);outline-offset:-2px}
.source-group button>span{flex:1}.source-group button>img{width:28px;height:28px;object-fit:contain}.source-group button>svg:last-child{color:var(--color-text-3)}.local-source-icon{color:var(--bp-brand-primary)}
.file-source-heading{position:relative;display:flex;align-items:center;justify-content:center;min-height:64px;flex-shrink:0;padding:0 55px}
.file-source-heading h2{font-size:17px;font-weight:600;text-align:center;margin:0;color:var(--color-text-1)}
.file-source-back{position:absolute;left:20px;top:16px;width:32px;height:32px;border:1px solid var(--color-border-2);border-radius:50%;display:grid;place-items:center;background:var(--color-fill-2);color:var(--color-text-1);cursor:pointer}
.source-connection-form{max-width:520px;width:100%;box-sizing:border-box;align-self:center;padding:56px 28px 32px;overflow:auto}
.source-field{display:grid;grid-template-columns:100px minmax(0,1fr);gap:16px;align-items:center;min-height:40px;font-size:14px}.source-field label{color:var(--color-text-2);text-align:right}.source-field input{width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-sm);background:var(--bp-surface-subtle);color:var(--color-text-1);font:inherit;padding:8px 12px}.source-field input:focus-visible{outline:2px solid var(--bp-border-focus);outline-offset:1px}.source-field>span{color:var(--color-text-3);padding:8px 4px}
.source-actions{display:flex;gap:12px;margin:24px 0 0 116px}.source-actions button,.source-local-path button{min-height:36px;border-radius:var(--bp-radius-sm);padding:6px 16px;border:1px solid var(--color-border-2);font:inherit;background:var(--color-fill-2);color:var(--color-text-1);cursor:pointer}.source-actions button[type=submit]{background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);border-color:transparent;min-width:130px;font-weight:600}.source-actions button:disabled{opacity:var(--bp-disabled-opacity);cursor:default}.source-local-path>div{display:flex;align-items:flex-start;flex-direction:column;gap:10px;overflow-wrap:anywhere;min-width:0}.file-source-main :deep(.media-server-registry-panel){flex:1;min-height:0;display:flex;flex-direction:column}
@media(max-width:600px){.source-picker{padding-inline:14px}.source-field{grid-template-columns:72px minmax(0,1fr);gap:12px}.source-actions{margin-left:84px}}
</style>
<style>
.arco-modal.add-file-source-modal{width:840px!important;max-width:calc(100vw - 40px)!important;overflow:hidden;border-radius:var(--bp-radius-lg);box-sizing:border-box}
.arco-modal.add-file-source-modal>.arco-modal-header{display:none}.arco-modal.add-file-source-modal>.arco-modal-body{padding:0!important}
.add-file-source-modal .file-source-layout{position:relative;display:grid;grid-template-columns:30% minmax(0,1fr);height:min(78vh,680px);min-height:360px}
.add-file-source-modal .file-source-sidebar{position:relative;background:var(--color-fill-1);border-right:1px solid var(--color-border-1);padding:24px 16px 20px;overflow:auto}
.add-file-source-modal .file-source-close{position:absolute;right:20px;top:16px;z-index:3;width:32px;height:32px;border:1px solid var(--bp-border-subtle);border-radius:50%;display:grid;place-items:center;background:var(--bp-surface-subtle);color:var(--bp-text-primary);cursor:pointer}
.add-file-source-modal .file-source-navigation p{font-size:11px;color:var(--color-text-3);margin:16px 8px 8px}.add-file-source-modal .file-source-navigation button{display:flex;align-items:center;gap:10px;width:100%;min-height:34px;padding:7px 8px;border:0;border-radius:var(--bp-radius-sm);background:transparent;color:var(--color-text-1);font:inherit;font-size:13px;text-align:left;cursor:pointer}.add-file-source-modal .file-source-navigation button.selected,.add-file-source-modal .file-source-navigation button:hover{background:var(--color-fill-3)}.add-file-source-modal .file-source-navigation button svg{color:var(--bp-brand-primary);flex-shrink:0}.add-file-source-modal .file-source-navigation button img{width:20px;height:20px;object-fit:contain}.add-file-source-modal .file-source-navigation button span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.add-file-source-modal .file-source-main{min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--app-overlay-bg)}
@media(max-width:600px){.add-file-source-modal .file-source-layout{grid-template-columns:130px minmax(0,1fr)}.add-file-source-modal .file-source-sidebar{padding-inline:8px}}
</style>

<style>
.native-source-content{height:100%;min-height:0;overflow:hidden}
.native-source-content .file-source-layout{height:100%;min-height:0}
.native-source-content .file-source-sidebar{padding-top:64px;background:var(--sidebar-surface)}
</style>

<style>
.native-source-content .file-source-layout.is-sidebar-collapsed{grid-template-columns:64px minmax(0,1fr)}
.native-source-content .file-source-sidebar{padding-bottom:64px}
.native-source-content .is-sidebar-collapsed .file-source-sidebar{padding-inline:8px}
.native-source-content .is-sidebar-collapsed .file-source-navigation p,.native-source-content .is-sidebar-collapsed .file-source-navigation button span{display:none}
.native-source-content .is-sidebar-collapsed .file-source-navigation button{justify-content:center;padding-inline:8px}
</style>

<style scoped>.saved-source-row{display:flex;align-items:center;border-radius:var(--bp-radius-sm)}.saved-source-row.selected{background:var(--secondary)}.saved-source-row>button{display:flex;align-items:center;gap:10px;min-height:36px;padding:7px 8px;border:0;background:transparent;color:inherit;cursor:pointer}.saved-source-row>button:first-child{flex:1;min-width:0;text-align:left}.saved-source-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.saved-source-row img{width:20px;height:20px;object-fit:contain}.saved-source-row .saved-source-edit{flex:none;width:32px;padding:8px;color:var(--muted-foreground)}</style>
