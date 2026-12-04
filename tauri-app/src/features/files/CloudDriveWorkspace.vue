<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import FileSourceBrowser from './electron/FileSourceBrowser.vue'
import SourceWindowEntry from './adapters/SourceWindowEntry.vue'
import {useFilesPorts} from './adapters/filesPorts'
import {t} from './electron/i18n'
const props=defineProps<{sourceId?:string;toolbarTarget?:string}>()
const emit=defineEmits<{title:[value:string];canGoBack:[value:boolean]}>()
const ports=useFilesPorts(()=>{}, {loadCatalog:false})
const source=computed(()=>ports.savedSources.value.find(source=>source.id===props.sourceId))
const adding=ref(false)
watch(source,value=>{emit('title',value?.name||t('filesOverview.cloud'));emit('canGoBack',false)},{immediate:true})
</script>
<template>
 <section class="cloud-drive-workspace" aria-label="网盘管理">
  <Teleport v-if="toolbarTarget" :to="toolbarTarget"><button class="cloud-add" @click="adding=true">＋ {{t('unified.addSource')}}</button></Teleport>
  <FileSourceBrowser v-if="source" :key="source.id" :source="source"/>
  <div v-else class="cloud-empty"><h2>{{t('cloudWorkspace.empty')}}</h2><p>{{t('cloudWorkspace.hint')}}</p><button class="cloud-add" @click="adding=true">＋ {{t('unified.addSource')}}</button></div>
  <SourceWindowEntry v-if="adding" visible :device-name="ports.deviceName" :sources="ports.savedSources.value" @close="adding=false" @connected="ports.refresh"/>
 </section>
</template>
<style scoped>
.cloud-drive-workspace{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;overflow:hidden;padding:12px 24px 20px}.cloud-drive-workspace :deep(.share-browser){flex:1;min-height:0}.cloud-add{border:1px solid var(--border);border-radius:8px;background:var(--background);color:var(--primary);padding:8px 14px;cursor:pointer}.cloud-empty{margin:auto;text-align:center;color:var(--muted-text)}.cloud-empty h2{color:var(--foreground)}
</style>
