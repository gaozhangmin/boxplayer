<script setup lang="ts">
import {computed,markRaw,onMounted,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.js?url'
import {FileText,FolderOpen,Plus,RefreshCw,Trash2,X,PanelLeftClose,PanelLeftOpen} from 'lucide-vue-next'
import PdfViewPanel from './PdfViewPanel.vue'
import message from '../../utils/message'
import {nativeCall,asAppError} from '@/platform/native'
import {choosePdfToolsFiles,preparePdfToolsFile,convertPdfTools,releasePdfResult,validPdfToolFile,type PdfToolFile,type PdfToolResult} from '@/features/intelligence/pdfTools'
;(pdfjsLib as any).GlobalWorkerOptions.workerSrc=pdfWorkerUrl
const props=defineProps<{initialFile?:PdfToolFile}>()
const STORAGE_KEY='boxplayer.tauri.pdfTools.files.v1'
const fileList=ref<PdfToolFile[]>([]),currentId=ref(''),sidebarCollapsed=ref(false),converting=ref(false),loadingPdf=ref(false),status=ref('')
const pdfDoc=shallowRef<any>(null),resultJson=ref<any>(null),resultHtml=ref(''),resultMd=ref(''),resultText=ref('')
const current=computed(()=>fileList.value.find(file=>file.id===currentId.value)||null)
const resultCache=new Map<string,PdfToolResult>()
let revision=0,controller:AbortController|undefined,loadingTask:any,inputUrl='',disposed=false
function saveFiles(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(fileList.value))}catch{message.warning('PDF文件列表无法保存')}}
function apply(result?:PdfToolResult){resultJson.value=result?.json??null;resultHtml.value=result?.html||'';resultMd.value=result?.md||'';resultText.value=result?.text||''}
function cancel(){controller?.abort();status.value='PDF解析已取消';void loadingTask?.destroy?.();loadingTask=undefined}
function clearViewer(){cancel();void pdfDoc.value?.destroy?.();pdfDoc.value=null;apply();if(inputUrl){void nativeCall('media_release',{url:inputUrl}).catch(()=>{});inputUrl=''}}
function addFile(file:PdfToolFile){if(!validPdfToolFile(file))return;const old=fileList.value.find(item=>item.id===file.id);if(old)old.lastUsedAt=Date.now();else{if(fileList.value.length>=10){message.warning('最多保留10份PDF，请先移除旧文件');return}fileList.value.unshift(file)}currentId.value=file.id;saveFiles()}
async function handleSelectFile(){try{for(const file of await choosePdfToolsFiles())addFile(file)}catch(error){status.value=asAppError(error).message;message.error(status.value)}}
function removeFile(id:string,event?:Event){event?.stopPropagation();const index=fileList.value.findIndex(file=>file.id===id);if(index<0)return;const [removed]=fileList.value.splice(index,1);if(removed.grantId)void nativeCall('pdf_tools_forget',{grantId:removed.grantId}).catch(()=>{});const result=resultCache.get(id);resultCache.delete(id);void releasePdfResult(result);saveFiles();if(id===currentId.value){currentId.value=(fileList.value[index]||fileList.value[index-1])?.id||''}}
async function runConvert(force=false){const file=current.value;if(!file||converting.value||!inputUrl)return;const epoch=revision;if(!controller||controller.signal.aborted)controller=new AbortController();const signal=controller.signal;status.value='';if(!force&&resultCache.has(file.id)){apply(resultCache.get(file.id));return}converting.value=true
 try{const result=await convertPdfTools(inputUrl,signal);if(disposed||epoch!==revision){await releasePdfResult(result);return}const old=resultCache.get(file.id);resultCache.set(file.id,result);await releasePdfResult(old);while(resultCache.size>3){const [id,value]=resultCache.entries().next().value!;resultCache.delete(id);await releasePdfResult(value)}apply(result)}
 catch(error){if(!disposed&&epoch===revision){status.value=signal.aborted?'PDF解析已取消':asAppError(error).message;if(!signal.aborted)message.error(status.value)}}finally{if(epoch===revision)converting.value=false}
}
async function loadCurrent(){const epoch=++revision;clearViewer();converting.value=false;loadingPdf.value=false;status.value='';const file=current.value;if(!file)return;file.lastUsedAt=Date.now();saveFiles();controller=new AbortController();const signal=controller.signal;loadingPdf.value=true
 try{const url=await preparePdfToolsFile(file);if(disposed||epoch!==revision||signal.aborted){await nativeCall('media_release',{url}).catch(()=>{});return}inputUrl=url;loadingTask=pdfjsLib.getDocument({url,withCredentials:false});const doc=await loadingTask.promise;if(disposed||epoch!==revision||signal.aborted){await doc.destroy();return}pdfDoc.value=markRaw(doc);loadingTask=undefined;loadingPdf.value=false;await runConvert(false)}
 catch(error){if(!disposed&&epoch===revision&&!signal.aborted){status.value=asAppError(error).message;message.error(status.value);loadingPdf.value=false;if(inputUrl)await runConvert(false)}}finally{if(epoch===revision)loadingPdf.value=false}
}
async function handleDownload(tab:string){const result=current.value?resultCache.get(current.value.id):undefined;const formats:Record<string,string[]>={json:['json'],html:['html','htm'],md:['md','markdown'],preview:['txt'],annot:['txt'],pdf:['pdf']};if(tab==='pdf'&&inputUrl){message.info('原PDF请通过文件来源保存');return}const file=result?.files.find(file=>formats[tab]?.includes(file.format));if(!file?.url){message.info('暂无该格式解析产物');return}try{await nativeCall('pdf_tools_export',{sourceUrl:file.url})}catch(error){message.error(asAppError(error).message)}}
watch(currentId,()=>void loadCurrent())
watch(()=>props.initialFile,file=>{if(file)addFile(file)})
onMounted(()=>{try{const saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||'[]');if(Array.isArray(saved))fileList.value=saved.filter(validPdfToolFile).slice(0,10)}catch{}if(props.initialFile)addFile(props.initialFile)})
onBeforeUnmount(()=>{disposed=true;revision++;clearViewer();for(const result of resultCache.values())void releasePdfResult(result);resultCache.clear()})
defineExpose({cancel,converting,loadingPdf,status})
</script>

<template>
  <div class="pdf-tools-page">
    <!-- 左侧文件列表 -->
    <aside class="pdf-tools-sidebar" :class="{ collapsed: sidebarCollapsed }">
      <div class="pdf-tools-sidebar-header">
        <span v-if="!sidebarCollapsed" class="pdf-tools-sidebar-title">PDF 文件</span>
        <button class="pdf-tools-side-toggle" :title="sidebarCollapsed ? '展开' : '收起'" @click="sidebarCollapsed = !sidebarCollapsed">
          <PanelLeftOpen v-if="sidebarCollapsed" :size="16" />
          <PanelLeftClose v-else :size="16" />
        </button>
      </div>

      <template v-if="!sidebarCollapsed">
        <button class="pdf-tools-add-btn" @click="handleSelectFile">
          <Plus :size="14" />
          <span>添加 PDF…</span>
        </button>

        <div class="pdf-tools-file-list">
          <div
            v-for="item in fileList"
            :key="item.id"
            :class="['pdf-tools-file-item', { active: item.id === currentId }]"
            @click="currentId = item.id"
          >
            <div class="pdf-tools-file-thumb">
              <FileText :size="22" />
            </div>
            <div class="pdf-tools-file-meta">
              <div class="pdf-tools-file-name" :title="item.path">{{ item.name }}</div>
            </div>
            <button class="pdf-tools-file-remove" title="移除" @click="removeFile(item.id, $event)">
              <X :size="14" />
            </button>
          </div>

          <div v-if="!fileList.length" class="pdf-tools-empty-list">
            <FolderOpen :size="28" />
            <span>暂无文件</span>
          </div>
        </div>
      </template>
    </aside>

    <!-- 右侧主内容 -->
    <main class="pdf-tools-main">
      <!-- 空状态 -->
      <div v-if="!current" class="pdf-tools-empty">
        <div class="pdf-tools-empty-icon"><FolderOpen :size="56" /></div>
        <h2 class="pdf-tools-empty-title">打开 PDF 文件</h2>
        <p class="pdf-tools-empty-desc">选择一个本地 PDF 文件，查看 PDF 渲染、结构标注、HTML、Markdown 与 JSON 数据</p>
        <button class="pdf-tools-empty-btn" @click="handleSelectFile">选择文件…</button>
      </div>

      <!-- 主操作面板 -->
      <template v-else>
        <div class="pdf-tools-topbar">
          <div class="pdf-tools-topbar-left">
            <FileText :size="16" />
            <span class="pdf-tools-topbar-name" :title="current.path">{{ current.name }}</span>
          </div>
          <div class="pdf-tools-topbar-right">
            <button class="pdf-tools-topbar-btn" :disabled="converting" title="重新转换" @click="runConvert(true)">
              <RefreshCw :size="14" :class="{ 'pdf-spin': converting }" />
              <span>{{ converting ? '转换中…' : '重新转换' }}</span>
            </button>
            <button class="pdf-tools-topbar-btn" title="移除" @click="removeFile(current.id)">
              <Trash2 :size="14" />
            </button>
          </div>
        </div>

        <div class="pdf-tools-workspace">
          <PdfViewPanel
            class="pdf-tools-pane pdf-tools-pane-left"
            :pdf-doc="pdfDoc"
            :pdf-name="current.name"
            :result-json="resultJson"
            :result-html="resultHtml"
            :result-md="resultMd"
            :result-text="resultText"
            :default-tab="'pdf'"
            :loading="converting || loadingPdf"
            @download="handleDownload"
          />
          <PdfViewPanel
            class="pdf-tools-pane pdf-tools-pane-right"
            :pdf-doc="pdfDoc"
            :pdf-name="current.name"
            :result-json="resultJson"
            :result-html="resultHtml"
            :result-md="resultMd"
            :result-text="resultText"
            :default-tab="'json'"
            :loading="converting || loadingPdf"
            @download="handleDownload"
          />
        </div>
      </template>
    </main>
  </div>
</template>

<style scoped>
.pdf-tools-page {
  display: flex;
  height: 100%;
  min-height: 0;
  background: var(--color-bg-1);
  color: var(--color-text-1);
}

/* ===== Sidebar ===== */
.pdf-tools-sidebar {
  width: 220px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--color-border-2);
  background: var(--color-bg-2);
  transition: width 0.2s ease;
  overflow: hidden;
}
.pdf-tools-sidebar.collapsed {
  width: 44px;
}
.pdf-tools-sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 12px 8px;
  flex-shrink: 0;
}
.pdf-tools-sidebar-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--color-text-1);
}
.pdf-tools-side-toggle {
  width: 26px;
  height: 26px;
  border: 1px solid var(--color-border-2);
  border-radius: 5px;
  background: var(--color-bg-1);
  color: var(--color-text-2);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.pdf-tools-side-toggle:hover {
  color: rgb(var(--primary-6));
  border-color: rgb(var(--primary-6));
}

.pdf-tools-add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 0 10px 8px;
  padding: 6px 0;
  border: 1px dashed var(--color-border-2);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.pdf-tools-add-btn:hover {
  border-color: rgb(var(--primary-6));
  color: rgb(var(--primary-6));
}

.pdf-tools-file-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pdf-tools-file-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-2);
  cursor: pointer;
  text-align: left;
  position: relative;
  transition: background 0.15s, border-color 0.15s;
}
.pdf-tools-file-item:hover {
  background: var(--color-fill-2);
}
.pdf-tools-file-item:hover .pdf-tools-file-remove {
  opacity: 1;
}
.pdf-tools-file-item.active {
  background: rgba(var(--primary-6), 0.12);
  color: rgb(var(--primary-6));
  border-color: rgba(var(--primary-6), 0.25);
}

.pdf-tools-file-thumb {
  width: 30px;
  height: 38px;
  border-radius: 4px;
  background: var(--color-bg-1);
  border: 1px solid var(--color-border-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgb(var(--primary-6));
  flex-shrink: 0;
}
.pdf-tools-file-item.active .pdf-tools-file-thumb {
  background: #fff;
}
.pdf-tools-file-meta {
  flex: 1;
  min-width: 0;
}
.pdf-tools-file-name {
  font-size: 12.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}
.pdf-tools-file-item.active .pdf-tools-file-name {
  font-weight: 600;
}

.pdf-tools-file-remove {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  opacity: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: opacity 0.15s, background 0.15s;
}
.pdf-tools-file-remove:hover {
  background: var(--color-fill-3);
  color: rgb(var(--danger-6));
}

.pdf-tools-empty-list {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 36px 0;
  color: var(--color-text-4);
  font-size: 12px;
}

/* ===== Main ===== */
.pdf-tools-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.pdf-tools-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 40px 20px;
}
.pdf-tools-empty-icon {
  color: var(--color-text-4);
  margin-bottom: 4px;
}
.pdf-tools-empty-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  color: var(--color-text-1);
}
.pdf-tools-empty-desc {
  margin: 0;
  max-width: 380px;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-3);
  line-height: 1.5;
}
.pdf-tools-empty-btn {
  margin-top: 8px;
  padding: 9px 26px;
  border: none;
  border-radius: 8px;
  background: rgb(var(--primary-6));
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.pdf-tools-empty-btn:hover {
  opacity: 0.9;
}

.pdf-tools-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--color-border-2);
  background: var(--color-bg-2);
  flex-shrink: 0;
}
.pdf-tools-topbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--color-text-1);
}
.pdf-tools-topbar-name {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pdf-tools-topbar-right {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.pdf-tools-topbar-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border: 1px solid var(--color-border-2);
  border-radius: 6px;
  background: var(--color-bg-1);
  color: var(--color-text-2);
  font-size: 12.5px;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}
.pdf-tools-topbar-btn:hover:not(:disabled) {
  color: rgb(var(--primary-6));
  border-color: rgb(var(--primary-6));
}
.pdf-tools-topbar-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.pdf-tools-workspace {
  flex: 1;
  display: flex;
  min-height: 0;
  overflow: hidden;
}
.pdf-tools-pane {
  min-width: 0;
}
.pdf-tools-pane-left {
  border-right: 1px solid var(--color-border-2);
}

.pdf-spin {
  animation: pdf-rotate 1s linear infinite;
}
@keyframes pdf-rotate {
  from { transform: rotate(0); }
  to { transform: rotate(360deg); }
}
</style>
