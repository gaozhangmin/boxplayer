<script setup lang="ts">
import {ref,watch,nextTick} from 'vue'
import {Sparkles} from 'lucide-vue-next'
import { t } from '@/features/media/electron/i18n'
import PageGlobalSearch from '@/features/media/electron/layout/PageGlobalSearch.vue'
import {useAgentStore} from '@/features/netdisk-agent/state/useAgentStore'
const props=defineProps<{query?:string}>()
const page=ref<InstanceType<typeof PageGlobalSearch>>()
const root=ref<HTMLElement>()
const agentStore=useAgentStore()
watch(()=>props.query,async query=>{await nextTick();page.value?.setQuery(query||'')},{immediate:true})
watch([()=>props.query],([query])=>{
  if(!query?.trim())return
  void agentStore.refreshModelStatus()
})
function handoffToAgent(){
  const input=root.value?.querySelector<HTMLInputElement>('input')
  const searchQuery=(input?.value||props.query||'').trim()
  const hitTitles=Array.from(root.value?.querySelectorAll('.gs-item-title,.ph-card-title')||[])
    .map(el=>el.textContent?.trim()||'')
    .filter(Boolean)
    .slice(0,8)
  const ctx={
    kind:'global_search' as const,
    sourceId:null,
    providerId:null,
    folderId:null,
    folderName:null,
    selectedItems:[],
    searchQuery,
    searchHitSummary:hitTitles,
    updatedAt:new Date().toISOString()
  }
  const prompt=searchQuery
    ?`请基于全局搜索词「${searchQuery}」帮我对比当前网盘中是否已有资源，或匹配 TMDB 后委托 MediaScout 自动找源追更。`
    :'请结合我当前在全局搜索页查看的结果，协助规划下一步网盘搜源或查重。'
  void agentStore.handoffToMainAgent({
    title:searchQuery?`搜索：${searchQuery}`:'全局搜索协同',
    prompt,
    preferredMode:'workspace',
    boundContextJson:JSON.stringify(ctx)
  })
}
</script>
<template>
  <div ref="root" class="gs-workspace-host">
    <PageGlobalSearch ref="page"><template #actions>
      <button type="button" class="gs-handoff-btn" data-testid="global-search-handoff-btn" @click="handoffToAgent">
        <Sparkles :size="13" />
        <span>{{ t('search.agentHandoff') }}</span>
      </button>
    </template></PageGlobalSearch>
  </div>
</template>
<style scoped>
.gs-workspace-host{position:relative;display:flex;flex-direction:column;height:100%;min-height:0}
.gs-handoff-btn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border:1px solid var(--border);border-radius:999px;background:var(--background);color:var(--foreground);font-size:12px;font-weight:600;box-shadow:0 2px 10px rgba(0,0,0,.08);cursor:pointer}
.gs-handoff-btn:hover{border-color:var(--primary);color:var(--primary)}
</style>
