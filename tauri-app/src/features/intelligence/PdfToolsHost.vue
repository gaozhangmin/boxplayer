<script setup lang="ts">
import {onMounted,onUnmounted,ref} from 'vue'
import {listen} from '@tauri-apps/api/event'
import {isNative} from '@/platform/native'
import PdfTools from '@/features/media/electron/rss/pdf/RssPdfTools.vue'
import {validPdfToolFile,type PdfToolFile} from './pdfTools'
const file=ref<PdfToolFile>(),tools=ref<InstanceType<typeof PdfTools>>()
let off:(()=>void)|undefined,disposed=false
function accept(value:unknown){if(validPdfToolFile(value))file.value=value}
function open(event:Event){accept((event as CustomEvent).detail)}
function close(){tools.value?.cancel();file.value=undefined}
onMounted(()=>{window.addEventListener('boxplayer:open-pdf-tools',open);if(isNative())void listen<PdfToolFile>('intelligence:open-pdf-tools',event=>accept(event.payload)).then(stop=>{if(disposed)stop();else off=stop})})
onUnmounted(()=>{disposed=true;off?.();window.removeEventListener('boxplayer:open-pdf-tools',open)})
</script>
<template><section v-if="file" class="pdf-tools-host" role="dialog" aria-label="PDF 工具"><header data-tauri-drag-region><strong>PDF 工具 · OpenDataLoader</strong><div><button :disabled="!tools?.converting&&!tools?.loadingPdf" @click="tools?.cancel()">停止解析</button><button @click="close">关闭 PDF 工具</button></div></header><p v-if="tools?.status" role="alert">{{tools.status}}</p><PdfTools ref="tools" :initial-file="file"/></section></template>
<style scoped>.pdf-tools-host{position:absolute;inset:0;z-index:95;background:var(--background);color:var(--foreground);display:flex;flex-direction:column;min-height:0}.pdf-tools-host>header{display:flex;justify-content:space-between;align-items:center;min-height:50px;padding:0 18px 0 110px;border-bottom:1px solid var(--border);gap:20px}.pdf-tools-host>header>div{display:flex;gap:10px}.pdf-tools-host>p{margin:0;padding:10px 20px;background:var(--secondary);font-size:13px}.pdf-tools-host>:deep(.pdf-tools-page){flex:1;min-height:0}.pdf-tools-host button{color:var(--foreground);background:var(--secondary);border:1px solid var(--border);border-radius:8px;padding:6px 12px;cursor:pointer;-webkit-app-region:no-drag}.pdf-tools-host button:disabled{opacity:.45;cursor:default}</style>
