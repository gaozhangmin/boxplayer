<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref} from 'vue'
import type {MusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'
import {ARCHIVES_CHANGED,archiveCodec,readVisualArchives,saveVisualArchives,newVisualArchive,musicFxToSnapshot,importVisualArchive,type VisualArchive} from './visualArchives'
const props=defineProps<{config:MusicFxConfig}>()
const emit=defineEmits<{apply:[config:MusicFxConfig]}>()
const archives=ref<VisualArchive[]>([]),draft=ref(''),notice=ref(''),readFailed=ref(false),busy=ref(false),renaming=ref(''),name=ref(''),fileInput=ref<HTMLInputElement>(),shareInput=ref<HTMLTextAreaElement>(),deleted=ref<VisualArchive>()
function refresh(){try{archives.value=readVisualArchives();readFailed.value=false}catch{readFailed.value=true;notice.value='暂时无法读取视觉存档，原数据已保留。请稍后刷新重试。'}}
function change(update:(rows:VisualArchive[])=>VisualArchive[],message:string){if(readFailed.value)return;try{const next=update(readVisualArchives());saveVisualArchives(next);archives.value=next;notice.value=message}catch{notice.value='未能保存，本次修改尚未写入。请稍后重试。'}}
function create(){change(rows=>[...rows,newVisualArchive(`存档 ${rows.length+1}`)],'已新建空白存档')}
function save(slot:VisualArchive){change(rows=>rows.map(row=>row.id===slot.id?{...row,config:{...props.config},snapshot:musicFxToSnapshot(props.config,row.snapshot),updatedAt:Date.now()}:row),'已保存当前视觉')}
function rename(slot:VisualArchive){renaming.value=slot.id;name.value=slot.name}
function finishRename(){const nextName=name.value.replace(/\s+/g,' ').trim().slice(0,28);if(!nextName)return;const target=renaming.value;change(rows=>rows.map(row=>row.id===target?{...row,name:nextName}:row),'已更新名称');renaming.value=''}
function remove(slot:VisualArchive){change(rows=>{deleted.value=rows.find(row=>row.id===slot.id);return rows.filter(row=>row.id!==slot.id)},'已删除存档')}
function undoDelete(){const row=deleted.value;if(!row)return;change(rows=>rows.some(item=>item.id===row.id)?rows:[...rows,row],'已恢复存档');deleted.value=undefined}
async function run(action:()=>Promise<void>){if(busy.value)return;busy.value=true;try{await action()}catch{notice.value='未能读取这份存档，请检查短码或选择有效的 JSON 文件。'}finally{busy.value=false}}
async function importText(text:string){await run(async()=>{const slot=await importVisualArchive(text);change(rows=>[...rows,slot],`已导入 ${slot.name}`)})}
async function copy(slot:VisualArchive){if(!slot.config)return;await run(async()=>{draft.value=await archiveCodec.encode({snapshot:slot.snapshot||musicFxToSnapshot(slot.config!)});try{await navigator.clipboard.writeText(draft.value);notice.value='已复制 MR2 短码'}catch{shareInput.value?.focus();shareInput.value?.select();notice.value='短码已生成，请在上方手动复制。'}})}
async function paste(){try{draft.value=await navigator.clipboard.readText();shareInput.value?.focus()}catch{shareInput.value?.focus();notice.value='请将短码粘贴到输入框。'}}
async function importFile(file?:File){if(!file)return;if(file.size>2_000_000){notice.value='文件过大，请选择视觉存档 JSON。';return}await importText(await file.text())}
async function selectFile(event:Event){try{await importFile((event.target as HTMLInputElement).files?.[0])}catch{notice.value='暂时无法读取该文件，请重新选择。'}finally{(event.target as HTMLInputElement).value=''}}
async function drop(event:DragEvent){try{await importFile(event.dataTransfer?.files[0])}catch{notice.value='暂时无法读取该文件，请重新选择。'}}
function exportFile(slot:VisualArchive){if(!slot.config)return;const blob=new Blob([JSON.stringify({type:'mineradio-user-fx-archive',schema:1,name:slot.name,savedAt:slot.updatedAt,snapshot:slot.snapshot||musicFxToSnapshot(slot.config)},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=slot.name.replace(/[\\/:*?"<>|]/g,'_')+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function storageChanged(event:StorageEvent){if(event.key===null||event.key==='pm.visualFxSlots')refresh()}
onMounted(()=>{refresh();window.addEventListener(ARCHIVES_CHANGED,refresh);window.addEventListener('storage',storageChanged)})
onBeforeUnmount(()=>{window.removeEventListener(ARCHIVES_CHANGED,refresh);window.removeEventListener('storage',storageChanged)})
</script>
<template>
 <div class="user-archive-grid" aria-label="用户视觉存档" @dragover.prevent @drop.prevent="drop">
  <div class="user-archive-toolbar"><div class="user-archive-note">主入口使用 MR2 短代码复制 / 粘贴；旧 JSON 仍可拖拽或作为兼容备份导入。</div><div class="user-archive-tools"><button class="fx-mini-btn ghost" :disabled="readFailed" @click="create">新建</button><button class="fx-mini-btn ghost" @click="paste">粘贴码</button><button class="fx-mini-btn ghost" @click="fileInput?.click()">导入 JSON</button></div><input ref="fileInput" type="file" accept="application/json,.json" hidden @change="selectFile"/></div>
  <div class="user-archive-share-panel"><textarea ref="shareInput" v-model="draft" class="user-archive-share-input" aria-label="视觉存档短码" placeholder="把 MR2 短代码粘到这里，也兼容旧 JSON 存档" spellcheck="false" @keydown.ctrl.enter.prevent="importText(draft)" @keydown.meta.enter.prevent="importText(draft)"/><div class="user-archive-share-actions"><button @click="paste">从剪贴板粘贴</button><button :disabled="busy||!draft.trim()||readFailed" @click="importText(draft)">导入短码</button><button @click="draft=''">清空</button></div></div>
  <p v-if="notice" class="archive-notice" role="status">{{notice}} <button v-if="readFailed" @click="refresh">重试</button><button v-if="deleted" @click="undoDelete">撤销删除</button></p>
  <article v-for="slot in archives" :key="slot.id" class="user-archive-slot" :class="{'has-save':!!slot.config}">
   <template v-if="renaming===slot.id"><input v-model="name" class="user-archive-input" aria-label="存档名称" maxlength="28" @keydown.enter.prevent="finishRename" @keydown.esc.stop="renaming=''"/><div class="user-archive-actions"><button @click="finishRename">确定</button><button @click="renaming=''">取消</button></div></template>
   <template v-else><div class="user-archive-name" :title="slot.name">{{slot.name}}</div><div class="user-archive-meta">{{slot.config?new Date(slot.updatedAt).toLocaleString():'空白存档，点击保存写入当前视觉'}}</div><div class="user-archive-actions"><button :disabled="!slot.config" @click="slot.config&&emit('apply',slot.config)">应用</button><button :disabled="readFailed" @click="save(slot)">保存</button><button :disabled="!slot.config||busy" @click="copy(slot)">复制码</button><button :disabled="readFailed" @click="rename(slot)">命名</button><button :disabled="!slot.config" @click="exportFile(slot)">文件</button><button :disabled="readFailed" @click="remove(slot)">删除</button></div></template>
  </article>
  <button class="user-archive-slot is-new" :disabled="readFailed" @click="create"><strong>＋ 新建空白存档</strong><span class="user-archive-meta">可继续创建，不限制 4 个</span></button>
 </div>
</template>
<style scoped>
.user-archive-grid{color:#edf1f7}.archive-notice{grid-column:1 / -1;font-size:11px;line-height:1.5;color:#c2cfde;margin:0;padding:8px;border-radius:8px;background:#ffffff0a}.archive-notice button{font:inherit;border:0;border-radius:5px;background:#ffffff14;color:inherit;margin-left:6px;padding:4px 8px;cursor:pointer}.user-archive-grid input,.user-archive-grid textarea{box-sizing:border-box}.user-archive-grid button:disabled{opacity:.35;cursor:default}.user-archive-actions{flex-wrap:wrap}.user-archive-actions button{flex:1;min-width:42px}.user-archive-slot{min-width:0}.user-archive-meta{overflow:hidden;text-overflow:ellipsis}.user-archive-grid .user-archive-share-input{color:#edf1f7;background:#080b10}.user-archive-grid .user-archive-input{color:#edf1f7;background:#080b10}
</style>
