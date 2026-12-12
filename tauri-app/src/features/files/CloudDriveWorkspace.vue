<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import FileSourceBrowser from './electron/FileSourceBrowser.vue'
import SourceWindowEntry from './adapters/SourceWindowEntry.vue'
import {useFilesPorts} from './adapters/filesPorts'
import {t} from './electron/i18n'
import BpIcon from '@/components/bp/BpIcon.vue'
const props=defineProps<{sourceId?:string;toolbarTarget?:string}>()
const emit=defineEmits<{title:[value:string];canGoBack:[value:boolean]}>()
const ports=useFilesPorts(()=>{}, {loadCatalog:false})
const source=computed(()=>ports.savedSources.value.find(source=>source.id===props.sourceId))
const adding=ref(false)
watch(source,value=>{emit('title',value?.name||t('filesOverview.cloud'));emit('canGoBack',false)},{immediate:true})
</script>
<template>
 <section class="cloud-drive-workspace" aria-label="网盘管理">
  <Teleport v-if="toolbarTarget" :to="toolbarTarget"><button class="cloud-add" @click="adding=true"><BpIcon name="add" size="sm" />{{t('unified.addSource')}}</button></Teleport>
  <FileSourceBrowser v-if="source" :key="source.id" :source="source"/>
  <div v-else class="cloud-empty"><h2>{{t('cloudWorkspace.empty')}}</h2><p>{{t('cloudWorkspace.hint')}}</p><button class="cloud-add" @click="adding=true"><BpIcon name="add" size="sm" />{{t('unified.addSource')}}</button></div>
  <SourceWindowEntry v-if="adding" visible :device-name="ports.deviceName" :sources="ports.savedSources.value" @close="adding=false" @connected="ports.refresh"/>
 </section>
</template>
<style scoped>
.cloud-drive-workspace{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;overflow:hidden;padding:12px var(--bp-space-page-x) 20px}.cloud-drive-workspace :deep(.share-browser){flex:1;min-height:0}.cloud-add{display:inline-flex;align-items:center;gap:6px;height:var(--bp-btn-md);border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-pill);background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);padding:0 14px;font-weight:var(--bp-weight-semibold);cursor:pointer}.cloud-add:hover{background:var(--bp-brand-primary-hover)}.cloud-empty{margin:auto;text-align:center;color:var(--bp-text-secondary)}.cloud-empty h2{color:var(--bp-text-primary)}
</style>
