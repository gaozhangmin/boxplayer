<script setup lang="ts">
import ShareBackupAdvanced from '@/features/sources/ShareBackupAdvanced.vue'
import {computed,onUnmounted,ref,watch} from 'vue'
import {retryWithFocus} from '@/lib/retryFocus'
import {nativeCall,asAppError} from '@/platform/native'
import {useFileSourcesStore} from '@/stores/fileSources'
import type {Account} from './contracts'
import {t,useLocale} from '@/features/files/electron/i18n'
import SourceFormPresentation from './SourceFormPresentation.vue'
import { Button } from '@/components/ui/button'
import ServerEndpoints from '@/features/servers/ServerEndpoints.vue'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
import MediaServerSpeedTestModal from '@/features/files/electron/MediaServerSpeedTestModal.vue'
const props=defineProps<{account:Account}>(),emit=defineEmits<{saved:[];removed:[]}>(),sources=useFileSourcesStore()
const name=ref(props.account.name),address=ref(props.account.baseUrl),userAgent=ref(''),username=ref(''),password=ref(''),rootPath=ref('/'),backupAddresses=ref<string>(),busy=ref(false),loading=ref(true),error=ref(''),removing=ref(false),endpoints=ref(false),testing=ref(false),status=ref('')
const locale=useLocale(),en=computed(()=>locale.value.startsWith('en'))
const endpointLabel=computed(()=>en.value?'Edit Endpoint':'编辑端点')
const server=computed(()=>['jellyfin','emby','plex'].includes(props.account.providerId))
const network=computed(()=>['webdav','smb','nfs','ftp'].includes(props.account.providerId))
const requestId=crypto.randomUUID()
const region=ref<HTMLElement>(), loadError=ref(''), waitingForList=ref<'saved'|'removed'>()
let alive=true, scope=0
const current=(id:number)=>alive&&id===scope
onUnmounted(()=>{alive=false;++scope;password.value='';void nativeCall('auth_cancel',{requestId}).catch(()=>{})})
async function loadConnection() {
  const id=++scope,account=props.account
  loading.value=true;loadError.value='';error.value=''
  try {
    if(server.value||network.value) {
      const info=await nativeCall<{username?:string;userAgent?:string;url?:string;rootPath?:string;backupAddresses?:string}>(
        server.value?'server_connection_info':account.providerId==='webdav'?'webdav_connection_info':'network_share_connection_info',{accountId:account.id})
      if(!current(id))return
      if(!info||typeof info!=='object')throw Error(en.value?'Invalid connection details.':'无法读取连接信息。')
      userAgent.value=info.userAgent||'';username.value=info.username||'';address.value=info.url||account.baseUrl;rootPath.value=info.rootPath||'/';backupAddresses.value=info.backupAddresses||''
    }
  }catch(cause){if(current(id))loadError.value=asAppError(cause).message}
  finally{if(current(id))loading.value=false}
}
watch([()=>props.account.id,()=>props.account.providerId,()=>props.account.baseUrl],(next,prior)=>{
  // A completed edit may publish a new account object (or the new address) during refresh.
  // It is still the same confirmed operation, not a transition to another editor.
  if(waitingForList.value==='saved'&&busy.value&&next[0]===prior?.[0]&&next[1]===prior?.[1])return
  name.value=props.account.name;address.value=props.account.baseUrl;userAgent.value='';username.value='';password.value='';rootPath.value='/';backupAddresses.value=undefined
  waitingForList.value=undefined;removing.value=false;endpoints.value=false;testing.value=false;busy.value=false
  void loadConnection()
},{immediate:true})
const afterRead=(event:MouseEvent)=>retryWithFocus(event,region.value,loadConnection,'.source-form input:not(:disabled)')
async function reloadConfirmed(id:number){
  const action=waitingForList.value
  if(!action||!current(id))return
  try{
    await sources.refresh()
    if(!current(id))return
    waitingForList.value=undefined;error.value=''
    if(action==='saved')emit('saved');else emit('removed')
  }catch(cause){if(current(id))error.value=asAppError(cause).message}
}
async function retryConfirmed(){
  if(busy.value||!waitingForList.value)return
  const id=scope;busy.value=true
  try{await reloadConfirmed(id)}finally{if(current(id))busy.value=false}
}
async function save(){
  if(busy.value||loading.value||loadError.value||waitingForList.value||(network.value&&backupAddresses.value===undefined))return
  const id=scope,accountId=props.account.id;busy.value=true;error.value=''
  try {
    if(server.value)await nativeCall('server_update_connection',{requestId,accountId,name:name.value,username:username.value,password:password.value||null,...(props.account.providerId==='emby'?{userAgent:userAgent.value.trim()}:{})})
    else if(network.value)await nativeCall(props.account.providerId==='webdav'?'webdav_update_connection':'network_share_update_connection',{accountId,name:name.value,url:address.value,username:username.value,password:password.value||null,rootPath:rootPath.value,backupAddresses:backupAddresses.value})
    else await nativeCall('account_update_metadata',{accountId,name:name.value,baseUrl:props.account.baseUrl})
    if(!current(id))return
    password.value='';waitingForList.value='saved';await reloadConfirmed(id)
  }catch(cause){if(current(id))error.value=asAppError(cause).message}
  finally{if(current(id))busy.value=false}
}
async function remove(){
  if(busy.value||waitingForList.value)return
  const id=scope;busy.value=true;error.value=''
  try {
    await nativeCall('account_remove',{accountId:props.account.id})
    if(!current(id))return
    removing.value=false;password.value='';waitingForList.value='removed';await reloadConfirmed(id)
  }catch(cause){if(current(id))error.value=asAppError(cause).message}
  finally{if(current(id))busy.value=false}
}
const speedServer=computed(()=>({id:props.account.id,type:props.account.providerId as 'emby'|'jellyfin'|'plex',name:props.account.name,baseUrl:props.account.baseUrl,createdAt:0,updatedAt:0}))
</script>
<template><section ref="region" class="saved-editor" tabindex="-1"><header><h2>{{account.name}}</h2><button class="remove-share" type="button" :disabled="busy||!!waitingForList" @click="removing=true">{{t('mediaServer.removeShare')}}</button></header><div v-if="waitingForList" class="source-refresh-notice source-read-state" role="status">
  <strong>{{waitingForList==='saved'?(en?'Changes saved.':'更改已保存。'):(en?'Source removed.':'来源已移除。')}}</strong>
  <p>{{error?(en?'The source list could not be refreshed. This will not repeat your action.':'暂时无法刷新来源列表。重试只会读取列表，不会重复刚才的操作。'):(en?'Refreshing sources…':'正在刷新来源列表…')}}</p>
  <p v-if="error">{{error}}</p><Button v-if="error" type="button" class="source-refresh-retry" :disabled="busy" @click="retryConfirmed">{{en?'Refresh list':'刷新列表'}}</Button>
</div>
<div v-else-if="loadError" class="source-read-state" role="alert"><strong>{{en?'Connection details could not be loaded.':'未能读取连接信息。'}}</strong><p>{{loadError}}</p><Button type="button" class="source-load-retry" @click="afterRead">{{en?'Retry':'重试'}}</Button></div>
<p v-else-if="loading" role="status" class="source-read-state">{{en?'Loading connection details…':'正在读取连接信息…'}}</p>
<SourceFormPresentation v-show="!loading&&!loadError&&!waitingForList" v-model:name="name" :provider="account.providerId" :disabled="busy||loading||!!loadError||!!waitingForList||(network&&backupAddresses===undefined)" name-required :submit-label="t('common.save')" @submit="save"><label v-if="server||network">{{t('mediaServer.host')}}<input v-model="address" :disabled="busy||loading" :readonly="!network"/></label><template v-if="server||network"><label>{{t('mediaServer.username')}}<input v-model="username" :disabled="busy||loading||account.providerId==='nfs'" autocomplete="username"/></label><label>{{t('mediaServer.password')}}<input v-model="password" :disabled="busy||loading" type="password" autocomplete="new-password" placeholder="••••••••"/></label><label v-if="account.providerId==='emby'">User-Agent<input v-model="userAgent" :disabled="busy" :placeholder="t('mediaServer.agentHint')" :title="t('mediaServer.agentInvalid')" pattern="[ -~]{0,256}" autocomplete="off" autocapitalize="off" spellcheck="false" /></label><label v-if="network">{{t('mediaServer.path')}}<input v-model="rootPath" :disabled="busy||loading"/></label></template><ShareBackupAdvanced v-if="network" v-model="backupAddresses" :disabled="busy||loading||backupAddresses===undefined" /><p v-if="error" role="alert">{{error}}</p><p v-if="status" role="status">{{status}}</p><template #actions><Button v-if="server" type="button" :disabled="busy||loading" @click="testing=true">{{t('mediaServer.speedTest')}}</Button><Button v-if="server" type="button" :disabled="busy||loading" @click="endpoints=true">{{endpointLabel}}</Button></template></SourceFormPresentation><ServerEndpoints v-if="endpoints" :account="account" @close="endpoints=false"/><MediaServerSpeedTestModal v-if="testing" :visible="testing" :server="speedServer" @update:visible="testing=$event"/><ElectronModal v-if="removing" :title="t('mediaServer.removeShare')" :busy="busy" @close="removing=false"><div class="remove-source-prompt"><strong>{{account.name}}</strong><p>{{en?'Remove this source from BoxPlayer? Media records will be unlinked, but local files are preserved.':'从 BoxPlayer 移除此来源？媒体记录将解除关联，但不会删除本地文件。'}}</p></div><p v-if="error" role="alert">{{error}}</p><template #footer><button type="button" :disabled="busy" @click="removing=false">{{t('common.cancel')}}</button><button type="button" class="danger" :disabled="busy" @click="remove">{{t('common.confirm')}}</button></template></ElectronModal></section></template>
<style scoped>.saved-editor{height:100%;min-width:0;padding:0 24px;overflow:auto}.saved-editor header{position:relative;display:flex;justify-content:center;align-items:center;min-height:58px}.saved-editor h2{font-size:16px;text-align:center}.remove-share{position:absolute;right:0;top:12px;border:1px solid var(--control-border);border-radius:22px;background:var(--secondary);color:var(--foreground);padding:8px 14px}.saved-editor [role=alert]{color:var(--destructive,#d43838)}.saved-editor button{cursor:pointer}.saved-editor button:disabled{opacity:.5}
.remove-source-prompt{display:flex;flex-direction:column;gap:8px}
.remove-source-prompt p{margin:0;color:var(--muted-text);font-size:13px;line-height:1.5}
:deep(.electron-modal-footer button.danger){background:var(--destructive,#ef4444);color:white}
</style>

<style scoped>.source-read-state {max-width:520px;margin:28px auto;display:grid;justify-items:start;gap:8px;overflow-wrap:anywhere}.source-read-state p{margin:0;color:var(--muted-text)}</style>
