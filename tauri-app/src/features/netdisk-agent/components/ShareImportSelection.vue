<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {nativeCall,asAppError} from '@/platform/native'
import {useAgentStore} from '../state/useAgentStore'
import type {PlanCreateReceipt} from '../types'
interface Item {id:string;parentId:string;name:string;isDir:boolean;size:number}
interface Listing {reference:string;items:Item[];targetName:string;folderId:string}
const props=defineProps<{runId:string;sourceId:string;parentId:string;sessionId:string}>()
const emit=defineEmits<{close:[]}>()
const store=useAgentStore(),url=ref(''),password=ref(''),reference=ref(''),items=ref<Item[]>([]),selected=ref<Record<string,Item>>({}),targetName=ref(props.parentId),busy=ref(false),error=ref('')
const folders=ref([{id:'0',name:'分享根目录'}])
const count=computed(()=>Object.keys(selected.value).length)
let disposed=false
watch(()=>store.activeSessionId,id=>{if(id!==props.sessionId)emit('close')})
onBeforeUnmount(()=>{disposed=true;password.value='';url.value='';selected.value={}})
async function inspect(folder='0',name='分享根目录',back=false){
 if(busy.value)return
 busy.value=true;error.value=''
 try{
  const result=await nativeCall<Listing>('agent_share_import_inspect',{runId:props.runId,sourceId:props.sourceId,parentId:props.parentId,url:url.value,password:password.value||null,reference:reference.value||null,folderId:folder})
  if(disposed)return
  reference.value=result.reference;items.value=result.items;targetName.value=result.targetName;url.value='';password.value=''
  if(back)folders.value=folders.value.slice(0,-1);else if(folders.value.at(-1)?.id!==folder)folders.value.push({id:folder,name})
 }catch(e){if(!disposed)error.value=asAppError(e).message}finally{if(!disposed)busy.value=false}
}
function toggle(item:Item){if(item.isDir||busy.value)return;if(selected.value[item.id])delete selected.value[item.id];else selected.value[item.id]=item}
async function propose(){
 if(!count.value||busy.value)return
 busy.value=true;error.value=''
 try{
  await nativeCall<PlanCreateReceipt>('agent_share_import_propose',{reference:reference.value,selectedIds:Object.keys(selected.value)})
  if(disposed)return
  await store.selectSession(props.sessionId);store.workspaceRightOpen=true;store.workspaceRightTab='staging'
  emit('close')
 }catch(e){if(!disposed)error.value=asAppError(e).message}finally{if(!disposed)busy.value=false}
}
</script>
<template>
 <div class="share-import-scrim" tabindex="-1" @click.self="!busy&&emit('close')" @keydown.esc.stop="!busy&&emit('close')">
  <section role="dialog" aria-modal="true" aria-labelledby="share-import-heading" class="share-import-dialog">
   <h2 id="share-import-heading">夸克分享转存</h2>
   <p>目标：{{targetName}}。链接和提取码仅交给原生端，不发送给 AI 模型。</p>
   <form v-if="!reference" @submit.prevent="inspect()">
    <label>分享链接<input v-model="url" type="url" autocomplete="off" required :disabled="busy" /></label>
    <label>提取码<input v-model="password" type="password" autocomplete="off" :disabled="busy" /></label>
    <button type="submit" :disabled="busy||!url">读取分享</button>
   </form>
   <template v-else>
    <nav>{{folders.map(folder=>folder.name).join(' / ')}} <button v-if="folders.length>1" :disabled="busy" @click="inspect(folders.at(-2)!.id,'',true)">上一级</button></nav>
    <p>仅转存勾选文件；目录请展开选择。最多 100 个文件，同名冲突即停止。</p>
    <ul><li v-for="item in items" :key="item.id"><button v-if="item.isDir" :disabled="busy" @click="inspect(item.id,item.name)">📁 {{item.name}}</button><label v-else><input type="checkbox" :checked="!!selected[item.id]" :disabled="busy" @change="toggle(item)"/>{{item.name}} · {{item.size}} B</label></li></ul>
    <button :disabled="busy||!count||count>100" @click="propose">生成 L2 待审批 Diff（{{count}} 个文件）</button>
   </template>
   <p v-if="error" role="alert">{{error}}</p>
   <p>生成方案不会写入网盘。需在主窗批准；本次转存暂无自动撤销。</p>
   <button :disabled="busy" @click="emit('close')">关闭</button>
  </section>
 </div>
</template>
<style scoped>
.share-import-scrim{position:fixed;inset:0;z-index:10000;background:#0008;display:grid;place-items:center;padding:24px}.share-import-dialog{background:var(--background,#191c21);color:var(--foreground,#eee);border:1px solid #7775;border-radius:16px;padding:24px;width:min(620px,100%);max-height:85vh;overflow:auto}.share-import-dialog h2{font-size:18px}.share-import-dialog p{font-size:13px;margin:12px 0}.share-import-dialog form label{display:block;margin:12px 0}.share-import-dialog input:not([type=checkbox]){display:block;width:100%;padding:8px;border:1px solid #7778;border-radius:6px;background:transparent}.share-import-dialog button{border:1px solid #7778;border-radius:6px;padding:7px 10px;margin:4px}.share-import-dialog button:disabled{opacity:.5}.share-import-dialog ul{max-height:35vh;overflow:auto;padding:8px;list-style:none}.share-import-dialog li{margin:6px 0}.share-import-dialog [role=alert]{color:#ffaaa0}
</style>
