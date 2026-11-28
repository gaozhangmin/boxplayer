<script setup lang="ts">
import {onMounted,onUnmounted,ref,nextTick} from 'vue'
import type {DocumentInsightLaunchContext} from '@/features/media/electron/services/documents/insight'
import {documentInsightSourceId,isDocumentInsightFile} from '@/features/media/electron/services/documents/insight'
import {parseDocument,type ParsedDocument} from '@/features/media/electron/services/documents/parser'
import {readDocumentSource} from './documentSource'
import {listen} from '@tauri-apps/api/event'
import {isNative} from '@/platform/native'
import DocumentAIModal from '@/features/media/electron/components/DocumentAIModal.vue'
const context=ref<DocumentInsightLaunchContext>(),preview=ref<ParsedDocument>(),location=ref(''),error=ref(''),loading=ref(false)
let revision=0,controller:AbortController|undefined,off:(()=>void)|undefined,disposed=false
function close(){revision++;controller?.abort();context.value=undefined;preview.value=undefined;error.value=''}
function open(){
 const raw=sessionStorage.getItem('boxplayer:pending-document-ai');sessionStorage.removeItem('boxplayer:pending-document-ai');if(!raw)return
 try{const value=JSON.parse(raw) as DocumentInsightLaunchContext;if(!Array.isArray(value.sources))throw Error('文档来源无效');const sources=value.sources.filter(source=>source&&typeof source.userId==='string'&&isDocumentInsightFile(source.file)).slice(0,10);if(!sources.length)throw Error('没有可分析的文档');close();context.value={...value,sources}}
 catch(reason){error.value=(reason as Error).message}
}
async function jump(target:string,sourceId:string,added?:DocumentInsightLaunchContext['sources'][number]){
 controller?.abort();controller=new AbortController();const signal=controller.signal,epoch=revision
 const candidates=[...(context.value?.sources||[]),...(added?[added]:[])]
 const source=candidates.find(source=>sourceId===documentInsightSourceId(source)||sourceId.startsWith(documentInsightSourceId(source)+':sha256:'));if(!source){error.value='引用来源已移除';return}
 loading.value=true;error.value=''
 try{const data=await readDocumentSource(source.userId,source.file.file_id,signal);if(sourceId.includes(':sha256:')){const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),byte=>byte.toString(16).padStart(2,'0')).join('');if(!sourceId.endsWith(':sha256:'+digest))throw Error('文档内容已更新，请重新分析后查看引用')}const parsed=await parseDocument(source.file.name||source.file.file_name,data,signal);signal.throwIfAborted();if(epoch!==revision)return;preview.value=parsed;location.value=target;await nextTick();document.getElementById('document-original-selected')?.scrollIntoView?.({block:'center'})}
 catch(reason){if(!signal.aborted&&epoch===revision)error.value=(reason as Error).message}
 finally{if(epoch===revision)loading.value=false}
}
onMounted(()=>{window.addEventListener('boxplayer:open-document-ai',open);open();if(isNative())void listen<DocumentInsightLaunchContext>('intelligence:open-document',event=>{sessionStorage.setItem('boxplayer:pending-document-ai',JSON.stringify(event.payload));open()}).then(stop=>{if(disposed)stop();else off=stop})})
onUnmounted(()=>{disposed=true;off?.();window.removeEventListener('boxplayer:open-document-ai',open);controller?.abort()})
</script>
<template><div v-if="context" class="document-ai-host" role="dialog" aria-label="文档分析"><DocumentAIModal :visible="true" :sources="context.sources" :available-sources="context.availableSources" :scope-name="context.scopeName" :initial-prompt="context.initialPrompt" mode="workspace" @update:visible="value=>{if(!value)close()}" @jump-to-location="jump"/><aside v-if="preview" class="document-original" aria-label="文档原文"><header><strong>{{preview.fileName}}</strong><button @click="preview=undefined">关闭原文</button></header><article v-for="section in preview.sections" :id="section.location===location?'document-original-selected':undefined" :key="section.index" :class="{selected:section.location===location}"><h3>{{section.title}}</h3><p>{{section.text}}</p></article></aside><p v-if="loading" class="document-state" role="status">正在打开原文…</p><p v-if="error" class="document-state" role="alert">{{error}}<button @click="error=''">关闭</button></p></div></template>
<style scoped>.document-ai-host{position:absolute;inset:0;z-index:90;display:flex;min-width:0;background:var(--background);color:var(--foreground);-webkit-app-region:no-drag}.document-ai-host>:deep(.document-ai){flex:1;min-width:0}.document-original{width:min(45vw,600px);overflow:auto;border-left:1px solid var(--border);padding:20px;background:var(--background)}.document-original header{display:flex;gap:12px;justify-content:space-between;position:sticky;top:0;background:var(--background);padding-bottom:12px}.document-original article{padding:12px;border-radius:10px}.document-original article.selected{outline:2px solid var(--primary);background:var(--secondary)}.document-original p{white-space:pre-wrap;line-height:1.8}.document-state{position:absolute;bottom:20px;left:20px;padding:12px;background:var(--background);border:1px solid var(--border);border-radius:8px}.document-ai-host button{background:var(--secondary);color:var(--foreground);border:1px solid var(--border);border-radius:8px;padding:6px 10px;cursor:pointer}</style>
