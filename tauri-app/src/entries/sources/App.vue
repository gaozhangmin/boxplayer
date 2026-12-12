<script setup lang="ts">
import {ref,computed,nextTick,onMounted,onUnmounted,watch} from 'vue'
import {listen} from '@tauri-apps/api/event'
import AppFrame from '@/components/AppFrame.vue'
import WindowBar from '@/components/WindowBar.vue'
import {ChevronLeft,PanelLeftClose,PanelLeftOpen,Sparkles} from 'lucide-vue-next'
import FileAgentDrawer from '@/features/netdisk-agent/components/FileAgentDrawer.vue'
import AddFileSourceModal from '@/features/files/electron/AddFileSourceModal.vue'
import TransferSidebar from '@/features/files/drive/TransferSidebar.vue'
import TransferWorkspace from '@/features/files/drive/TransferWorkspace.vue'
import {createTaskWorkspaceState,provideTaskWorkspace} from '@/features/files/drive/taskWorkspacePort'
import {useFilesPorts} from '@/features/files/adapters/filesPorts'
import {registerTransferEntryExecutor} from '@/features/files/drive/transferEntry'
import {createNativeTransferExecutor} from '@/features/files/drive/nativeTransfers'
import {isNative,asAppError} from '@/platform/native'
import {t} from '@/features/files/electron/i18n'
import {toast} from 'vue-sonner'
import {useI18n} from '@/lib/i18n'
const agentDrawerOpen=ref(false)
provideTaskWorkspace(createTaskWorkspaceState())
const {t:hostT}=useI18n()
const sidebarCollapsed=ref(false)
const sidebarStyle=computed(()=>({'--source-sidebar-width':sidebarCollapsed.value?'64px':'30%'}))
const ports=useFilesPorts(()=>{}, {loadCatalog:false})
const showingTransfers=ref(new URL(window.location.href).searchParams.get('view')==='transfers')
const sourceRoot=ref<HTMLElement>(), queuesRoot=ref<HTMLElement>()
let returnControl: HTMLElement | null = null
watch(showingTransfers, async (show, _, onCleanup) => {
  const previous = document.activeElement
  const leaving = show ? sourceRoot.value : queuesRoot.value
  if (!(previous instanceof HTMLElement) || !leaving?.contains(previous)) return
  if (show) returnControl = previous
  let cancelled = false
  onCleanup(() => { cancelled = true })
  await nextTick()
  if (cancelled || (document.activeElement !== document.body && document.activeElement !== previous)) return
  const target = show
    ? queuesRoot.value?.querySelector<HTMLElement>('.transfer-tab[aria-current="page"]') || queuesRoot.value?.querySelector<HTMLElement>('.transfer-tab')
    : returnControl?.isConnected ? returnControl : sourceRoot.value?.querySelector<HTMLElement>('.file-source-navigation button')
  target?.focus({preventScroll:true})
}, {flush:'pre'})
let disposed=false,stopView:(()=>void)|undefined,stopLibrary:(()=>void)|undefined,stopExecutor:(()=>void)|undefined
async function refresh(){try{await ports.refresh()}catch(error){toast.error(asAppError(error).message)}}
function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (agentDrawerOpen.value) {
      agentDrawerOpen.value = false
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (target?.closest('.electron-modal, [role="dialog"], [aria-modal="true"]')) return
    if (showingTransfers.value) {
      event.preventDefault()
      event.stopPropagation()
      showingTransfers.value = false
      return
    }
  }
}
onMounted(async()=>{
 window.addEventListener('keydown', onWindowKeydown)
 if(!isNative())return
 stopExecutor=registerTransferEntryExecutor(createNativeTransferExecutor())
 const view=await listen<string>('sources:view',event=>{showingTransfers.value=event.payload==='transfers'})
 if(disposed){view();return}stopView=view
 const library=await listen('library:changed',()=>void refresh());if(disposed){library();return}stopLibrary=library
 await refresh()
})
onUnmounted(()=>{disposed=true;window.removeEventListener('keydown', onWindowKeydown);stopView?.();stopLibrary?.();stopExecutor?.()})
</script>
<template>
 <AppFrame>
  <section ref="sourceRoot" v-show="!showingTransfers" class="source-window-content" :style="sidebarStyle">
   <WindowBar class="source-window-drag"/>
   <AddFileSourceModal embedded :sidebar-collapsed="sidebarCollapsed" :visible="true" :device-name="ports.deviceName" :sources="ports.savedSources.value" @connected="refresh" @transfers="showingTransfers=true"/>
  </section>
  <div ref="queuesRoot" v-if="showingTransfers" class="main-layout native-source-transfers" :class="{'source-sidebar-collapsed':sidebarCollapsed}" :style="sidebarStyle">
   <aside class="sidebar"><TransferSidebar :back-visible="false" :collapsed="sidebarCollapsed"/></aside>
   <main class="main-content">
    <WindowBar><div class="source-transfer-heading"><button type="button" :aria-label="t('unified.back')" @click="showingTransfers=false"><ChevronLeft :size="20"/></button><h1>{{t('transfer.title')}}</h1></div></WindowBar>
    <div class="content-body transfers-content"><TransferWorkspace external-navigation/></div>
   </main>
  </div>
  <button type="button" class="source-sidebar-toggle" :aria-label="hostT(sidebarCollapsed?'expand':'collapse')" :title="hostT(sidebarCollapsed?'expand':'collapse')" :aria-expanded="!sidebarCollapsed" @click="sidebarCollapsed=!sidebarCollapsed"><component :is="sidebarCollapsed?PanelLeftOpen:PanelLeftClose" :size="18"/></button>
  <button type="button" class="source-agent-toggle" data-testid="sources-agent-toggle" title="网盘助手（预览并交接至主窗）" @click="agentDrawerOpen=!agentDrawerOpen"><Sparkles :size="14"/><span>AI 助手</span></button>
  <FileAgentDrawer overlay-only :open="agentDrawerOpen" @close="agentDrawerOpen=false"/>
 </AppFrame>
</template>
<style scoped>
.source-window-content{height:100%;min-height:0;position:relative}
.source-window-drag{position:absolute;top:0;left:0;right:0;z-index:5;height:36px;min-height:36px;background:transparent;border:0;pointer-events:none}
.source-window-drag :deep(.window-bar-content){flex:none;width:calc(var(--source-sidebar-width,30%) - 18px);height:100%;pointer-events:auto}
.source-window-drag :deep(.window-controls){position:absolute;right:8px;top:2px;pointer-events:auto}
.source-transfer-heading{display:flex;align-items:center;gap:12px}
.source-transfer-heading h1{font-size:15px;font-weight:600;margin:0}
.source-transfer-heading button{display:grid;place-items:center;width:32px;height:32px;border:1px solid var(--border);border-radius:50%;background:var(--secondary);color:var(--foreground);cursor:pointer}
.native-source-transfers{grid-template-columns:var(--source-sidebar-width,30%) minmax(0,1fr)}
.native-source-transfers>.sidebar{padding-top:48px;padding-bottom:64px}
.source-sidebar-collapsed>.sidebar{padding-inline:8px}
.source-sidebar-toggle{position:absolute;left:16px;bottom:16px;z-index:6;display:grid;place-items:center;width:32px;height:32px;border:0;border-radius:var(--bp-radius-sm);background:transparent;color:var(--foreground);cursor:pointer}
.source-sidebar-toggle:hover{background:var(--muted)}
.source-sidebar-toggle:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.source-agent-toggle{position:absolute;right:16px;bottom:16px;z-index:6;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid var(--border);border-radius:999px;background:var(--background);color:var(--foreground);font-size:12px;font-weight:600;box-shadow:0 4px 12px rgba(0,0,0,.15);cursor:pointer}
.source-agent-toggle:hover{border-color:var(--primary);color:var(--primary)}
</style>
