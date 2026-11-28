<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount,watch,toRaw,computed} from 'vue'
import {listen,type UnlistenFn} from '@tauri-apps/api/event'
import {ArrowLeft,Plus,Trash2,Check,RefreshCw,ChevronDown} from 'lucide-vue-next'
import {DropdownMenuRoot,DropdownMenuTrigger,DropdownMenuPortal,DropdownMenuContent,DropdownMenuItem} from 'reka-ui'
import ProviderCatalog from './ProviderCatalog.vue'
import ProviderAuth from './ProviderAuth.vue'
import type {CatalogPreset} from './catalog'
import {listProviders,upsertProvider,selectProviderModel,selectBuiltInModel,BUILT_IN_MODELS,configuredModels,deleteProvider,type GatewayProvider} from './providerConfig'
import {useMembershipStore} from '@/stores/membership'
import {isPro} from '@/features/media/electron/utils/usageLimit'
import {probeProvider,type FetchedModel,type ProbeResult} from './probe'
import useSettings from '@/features/media/electron/setting/settingstore'
import {toast} from 'vue-sonner'
const props=withDefaults(defineProps<{mode?:'manage'|'add';page?:boolean}>(),{mode:'manage',page:false})
const emit=defineEmits<{navigate:[mode:'manage'|'add']}>()
const providers=ref<GatewayProvider[]>([]),adding=ref(props.mode==='add'),editing=ref(false),busy=ref(false)
const modelField=ref<HTMLElement>()
const draft=ref<GatewayProvider>(empty()),models=ref<FetchedModel[]>([]),checking=ref<''|'models'|'test'>(''),probeMessage=ref(''),probeFailed=ref(false)
let probeAbort:AbortController|undefined,unlisten:UnlistenFn|undefined,disposed=false
function empty():GatewayProvider{return{id:crypto.randomUUID(),name:'',baseUrl:'',apiKey:'',modelId:'',embeddingModelId:'',apiFormat:'openai_chat'}}
const settings=useSettings()
const membership=useMembershipStore()
const cloudAccountName=computed(()=>membership.accounts.find(account=>account.id===membership.selectedId)?.name)
const cloudStatus=computed(()=>{
 if(membership.accountsLoading||membership.loading)return '正在读取账号与会员状态…'
 if(membership.accountsError||membership.error)return '无法验证会员状态，请重试'
 if(!cloudAccountName.value)return '尚未登录 BoxPlayer 账号'
 return `${builtInAvailable.value?'Pro 已可用':'需要 Pro'} · ${cloudAccountName.value}`
})
const boundCloudName=computed(()=>membership.accounts.find(account=>account.id===settings.apiAICloudAccountId)?.name||'绑定账号已移除')
const selectedCloudActive=computed(()=>builtInActive.value&&(!settings.apiAICloudAccountId||settings.apiAICloudAccountId===membership.selectedId))
const builtInAvailable=computed(()=>isPro())
const builtInActive=computed(()=>settings.apiAIModelProvider==='boxplayer-cloud'||(!settings.apiAIModelProvider&&builtInAvailable.value))
const activeProvider=computed(()=>providers.value.find(provider=>'cc-switch:'+provider.id===settings.apiAIModelProvider||'legacy:'+settings.apiAIModelProvider===provider.id))
const currentModel=computed(()=>builtInActive.value?`BoxPlayer 内置 · ${BUILT_IN_MODELS.find(model=>model.id===settings.apiAIModelId)?.name||BUILT_IN_MODELS[0].name}${settings.apiAICloudAccountId?' · '+boundCloudName.value:''}`:activeProvider.value?`${activeProvider.value.name} · ${settings.apiAIModelId||activeProvider.value.modelId}`:'尚未选择模型')
function active(provider:GatewayProvider){return settings.apiAIModelProvider==='cc-switch:'+provider.id&&settings.apiAIModelId===provider.modelId||settings.apiAIModelProvider===provider.id.replace(/^legacy:/,'')&&settings.apiAIModelId===provider.modelId}
async function refresh(){const rows=await listProviders();if(!disposed)providers.value=rows}
onMounted(async()=>{try{await refresh();const stop=await listen('intelligence:config-changed',()=>{void refresh().catch(error=>toast.error((error as Error).message))});if(disposed)stop();else unlisten=stop}catch(error){toast.error((error as Error).message)}})
function cancelProbe(){probeAbort?.abort();probeAbort=undefined;checking.value='';probeMessage.value=''}
onBeforeUnmount(()=>{disposed=true;cancelProbe();unlisten?.()})
async function modelCacheKey(provider:GatewayProvider){
 const config=JSON.stringify([provider.baseUrl.trim().replace(/\/+$/,''),provider.apiFormat,provider.providerType,provider.authBinding?.accountId,provider.apiKey])
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(config))
 return Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join('')
}
const modelCacheStorage='boxplayer.ai.fetched-models.v1'
function readModelCache():Record<string,string[]>{
 try{return JSON.parse(localStorage.getItem(modelCacheStorage)||'{}')||{}}catch{return {}}
}
let modelVersion=0
function restoreModels(provider:GatewayProvider){
 const version=++modelVersion
 models.value=(provider.modelIds||[]).map(id=>({id}))
 void modelCacheKey(provider).then(key=>{
  const cached=readModelCache()[key]
  if(!disposed&&version===modelVersion&&Array.isArray(cached)){
   models.value=cached.filter(id=>typeof id==='string'&&id.length>0).map(id=>({id}))
  }
 }).catch(()=>{})
}
async function rememberModels(provider:GatewayProvider,rows:FetchedModel[]){
 try{
  const key=await modelCacheKey(provider)
  const cache=Object.entries(readModelCache()).filter(([entry])=>entry!==key).slice(-31)
  localStorage.setItem(modelCacheStorage,JSON.stringify(Object.fromEntries([...cache,[key,rows.map(model=>model.id)]])))
 }catch{/* The fetched list remains usable when local storage is unavailable. */}
}
watch(()=>[draft.value.baseUrl,draft.value.apiKey,draft.value.apiFormat,draft.value.authBinding?.accountId],()=>{
 cancelProbe()
 restoreModels({...draft.value,modelIds:undefined})
},{flush:'sync'})
watch(()=>draft.value.modelId,()=>{if(checking.value==='test')cancelProbe()},{flush:'sync'})
function add(){cancelProbe();draft.value=empty();adding.value=true;editing.value=false;emit('navigate','add')}
function select(preset?:CatalogPreset){draft.value={...empty(),name:preset?.name||'',baseUrl:preset?.baseUrl||'',apiFormat:preset?.apiFormat||'openai_chat',modelId:preset?.modelRoutes?.[0]?.upstreamModel||'',presetName:preset?.name,icon:preset?.icon,providerType:preset?.providerType};restoreModels(draft.value);editing.value=true}
function edit(provider:GatewayProvider){draft.value={...provider,modelIds:configuredModels(provider)};restoreModels(draft.value);adding.value=true;editing.value=true}
function apply(config:Record<string,any>){settings.$patch(config.settings||{})}
async function activate(provider:GatewayProvider){busy.value=true;try{apply(await selectProviderModel(provider,provider.modelId));await refresh();toast.success('已切换当前 AI 模型')}catch(error){toast.error((error as Error).message)}finally{busy.value=false}}
async function activateBuiltIn(modelId:string){if(!builtInAvailable.value)return toast.error('内置 AI 需要 Pro');busy.value=true;try{apply(await selectBuiltInModel(modelId,membership.selectedId));toast.success('已切换为内置模型')}catch(error){toast.error((error as Error).message)}finally{busy.value=false}}
async function save(){
 if(!draft.value.name.trim()||!draft.value.modelId.trim())return toast.error('请填写名称和模型 ID')
 let endpoint:URL;try{endpoint=new URL(draft.value.baseUrl);if(!['https:','http:'].includes(endpoint.protocol)||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error()}catch{return toast.error('请填写有效的 API 地址')}
 if(draft.value.apiFormat==='vercel_gateway'&&draft.value.baseUrl!=='https://ai-gateway.vercel.sh/v3/ai')return toast.error('Vercel Gateway SDK 地址须为 https://ai-gateway.vercel.sh/v3/ai')
 if(draft.value.providerType&&!draft.value.authBinding)return toast.error('请先完成供应商账号授权')
 busy.value=true
 try{const provider=structuredClone(toRaw(draft.value));provider.modelIds=[...new Set([...configuredModels(provider),...models.value.map(model=>model.id)])];apply(await upsertProvider(provider));await refresh();adding.value=false;cancelProbe();emit('navigate','manage')}catch(error){toast.error((error as Error).message)}finally{busy.value=false}
}
async function remove(provider:GatewayProvider){busy.value=true;try{apply(await deleteProvider(provider));await refresh()}catch(error){toast.error((error as Error).message)}finally{busy.value=false}}
async function probe(operation:'models'|'test'){
 cancelProbe();const abort=new AbortController();probeAbort=abort;checking.value=operation;probeFailed.value=false
 try{const result=await probeProvider<FetchedModel[]|ProbeResult>(structuredClone(toRaw(draft.value)),operation,abort.signal);if(abort.signal.aborted||disposed)return;if(Array.isArray(result)){++modelVersion;models.value=result;await rememberModels(draft.value,result);if(abort.signal.aborted||disposed)return;probeMessage.value=`已获取 ${result.length} 个模型`}else{probeMessage.value=`连接成功 · ${result.elapsedMs} ms`}}
 catch(error){if(!abort.signal.aborted&&!disposed){probeFailed.value=true;probeMessage.value=(error as Error).message}}
 finally{if(probeAbort===abort){probeAbort=undefined;checking.value=''}}
}
function close(){cancelProbe();adding.value=false;emit('navigate','manage')}
function back(){cancelProbe();if(editing.value)editing.value=false;else{adding.value=false;emit('navigate','manage')}}
</script>
<template>
 <section class="cc-provider-manager" :class="{'cc-provider-page':page,'cc-provider-manage':!adding}">
  <template v-if="adding">
   <header v-if="!page||editing"><button aria-label="返回" @click="back"><ArrowLeft :size="18"/></button><h2 v-if="!page">添加供应商</h2><span v-if="editing">{{draft.name||'自定义配置'}}</span></header>
   <ProviderCatalog v-if="!editing" @select="select"/>
   <form v-else @submit.prevent="save" class="cc-provider-form">
    <label>名称<input v-model="draft.name" required/></label>
    <label>API 地址<input v-model="draft.baseUrl" type="url" required placeholder="https://api.example.com/v1"/></label>
    <label v-if="!draft.providerType">API Key<input v-model="draft.apiKey" type="password" autocomplete="new-password" placeholder="本地模型可留空"/></label>
    <label>API 格式<select v-model="draft.apiFormat"><option value="vercel_gateway">Vercel AI Gateway SDK</option><option value="openai_chat">OpenAI Chat Completions</option><option value="openai_responses">OpenAI Responses</option><option value="anthropic">Anthropic Messages</option><option value="gemini_native">Gemini Native</option></select></label>
    <ProviderAuth v-if="draft.providerType" :key="draft.id" :provider-type="draft.providerType" :account-id="draft.authBinding?.accountId" @select="draft.authBinding=$event;cancelProbe()"/>
    <div class="cc-model-group"><label for="cc-model-id">模型 ID</label>
    <div class="cc-model-input">
      <div ref="modelField" class="cc-model-field">
        <input id="cc-model-id" v-model="draft.modelId" aria-label="模型 ID" :class="{'has-model-options':models.length}" required/>
        <DropdownMenuRoot v-if="models.length">
          <DropdownMenuTrigger as-child :disabled="busy">
            <button type="button" class="cc-model-toggle" aria-label="选择模型"><ChevronDown :size="16"/></button>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent class="cc-model-options" :reference="modelField" align="start" :side-offset="4">
              <DropdownMenuItem v-for="model in models" :key="model.id" class="cc-model-option" @select="draft.modelId=model.id">
                {{model.id}}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
      </div>
      <button type="button" :disabled="!!checking||busy||(!!draft.providerType&&!draft.authBinding)" @click="probe('models')"><RefreshCw :size="15"/>{{checking==='models'?'获取中…':'获取模型'}}</button>
    </div>
    </div>
    <div class="cc-probe-actions"><button type="button" :disabled="!!checking||busy||(!!draft.providerType&&!draft.authBinding)" @click="probe('test')">{{checking==='test'?'连接测试中…':'测试连接'}}</button><button v-if="checking" type="button" @click="cancelProbe">取消请求</button><span v-if="probeMessage" :class="{'cc-probe-error':probeFailed}" role="status">{{probeMessage}}</span></div>
    <label>Embedding 模型 ID<input v-model="draft.embeddingModelId" placeholder="留空时不启用向量检索"/></label>
    <footer><button type="button" @click="close">取消</button><button class="primary" :disabled="busy||(!!draft.providerType&&!draft.authBinding)">{{busy?'保存中…':'保存并使用'}}</button></footer>
   </form>
  </template>
  <template v-else>
   <header><h2 v-if="!page">AI 供应商</h2><button class="primary" @click="add"><Plus :size="16"/>添加供应商</button></header>
   <div class="cc-current-model" role="status"><span>当前使用</span><strong>{{currentModel}}</strong></div>
   <h3>内置模型</h3>
   <article v-for="model in BUILT_IN_MODELS" :key="model.id" class="cc-saved-provider"><div><strong>{{model.name}}</strong><p>BoxPlayer 内置 · {{cloudStatus}}</p><button v-if="membership.accountsError||membership.error" type="button" @click="membership.syncAccounts()">重试</button></div><button @click="activateBuiltIn(model.id)" :disabled="busy||!builtInAvailable"><Check v-if="selectedCloudActive" :size="16"/>{{selectedCloudActive?'使用中':'使用此模型'}}</button></article>
   <h3>已添加的供应商与模型</h3><p class="cc-empty">选择模型后点击“使用此模型”，作为 AI 搜索、文档及图书问答的默认模型。</p>
   <p v-if="!providers.length" class="cc-empty">还没有添加供应商。点击上方“添加供应商”开始配置。</p>
   <article v-for="provider in providers" :key="provider.id" class="cc-saved-provider"><div><strong>{{provider.name}}</strong><label class="cc-saved-model"><span>模型</span><select v-model="provider.modelId" :aria-label="provider.name+'的模型'" :disabled="busy"><option v-for="id in configuredModels(provider)" :key="id" :value="id">{{id}}</option></select></label></div><button @click="activate(provider)" :disabled="busy"><Check v-if="active(provider)" :size="16"/>{{active(provider)?'使用中':'使用此模型'}}</button><button aria-label="编辑供应商" @click="edit(provider)">编辑</button><button aria-label="移除供应商" @click="remove(provider)" :disabled="busy"><Trash2 :size="16"/></button></article>
  </template>
 </section>
</template>
<style scoped>
.cc-provider-manager{color:var(--foreground);padding:4px 0 24px}.cc-provider-page{height:100%;min-height:0;display:flex;flex-direction:column;padding:0}.cc-provider-page>:deep(.cc-switch-catalog){flex:1;height:100%;min-height:0}.cc-provider-page .cc-provider-form{overflow:auto;padding:0 4px 24px;width:100%;margin:0 auto}.cc-provider-page>header{flex-shrink:0}.cc-provider-manager header{display:flex;align-items:center;gap:12px;margin:0 0 20px}.cc-provider-manager h2{font-size:18px;font-weight:600;margin:0;flex:1}.cc-provider-manager button{display:inline-flex;align-items:center;gap:7px;background:var(--secondary);border:1px solid var(--border);border-radius:8px;padding:8px 12px;color:var(--foreground)}.cc-provider-manager button:hover{filter:brightness(.94)}.cc-provider-manager .primary{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary)}.cc-provider-form{max-width:720px;display:grid;gap:18px}.cc-provider-form label{display:grid;gap:8px;font-size:14px}.cc-provider-form input,.cc-provider-form select{border:1px solid var(--control-border);border-radius:6px;padding:10px 12px;background:var(--background);color:var(--foreground)}.cc-model-input{display:flex;gap:8px}.cc-model-input input{flex:1;min-width:0}.cc-probe-actions{display:flex;align-items:center;gap:10px;font-size:13px}.cc-probe-error{color:#c23b36}.cc-provider-form footer{display:flex;justify-content:flex-end;gap:10px}.cc-saved-provider{display:flex;align-items:center;gap:10px;padding:16px;margin:12px 0;border:1px solid var(--border);border-radius:12px;background:var(--background)}.cc-saved-provider>div{flex:1;min-width:0}.cc-saved-provider p,.cc-empty{color:var(--muted-text);font-size:13px;margin:6px 0 0}
</style>
<style scoped>
.cc-current-model{display:grid;gap:6px;padding:18px;border:1px solid var(--border);border-radius:12px;background:var(--secondary);margin-bottom:24px}.cc-current-model span{font-size:12px;color:var(--muted-text)}.cc-current-model strong{font-size:15px;overflow-wrap:anywhere}.cc-provider-manager h3{font-size:14px;font-weight:600;margin:18px 0 8px}.cc-saved-model{display:flex;align-items:center;gap:8px;margin-top:9px;font-size:12px;color:var(--muted-text)}.cc-saved-model select{max-width:100%;min-width:0;padding:7px 9px;border:1px solid var(--control-border);border-radius:7px;background:var(--background);color:var(--foreground)}@media(max-width:680px){.cc-saved-provider{flex-wrap:wrap}.cc-saved-provider>div{flex-basis:100%}}
</style>
<style scoped>.cc-provider-page.cc-provider-manage{display:block;overflow:auto;padding-right:6px}</style>

<style scoped>
.cc-model-group{display:grid;gap:8px}
.cc-model-field{position:relative;flex:1;min-width:0}
.cc-model-field input{box-sizing:border-box;width:100%}
.cc-model-field input.has-model-options{padding-inline-end:42px}
.cc-provider-manager .cc-model-toggle{position:absolute;inset-block:4px;inset-inline-end:4px;justify-content:center;width:34px;padding:0;background:transparent;border:0}
:global(.cc-model-options){box-sizing:border-box;z-index:3100;width:var(--reka-dropdown-menu-trigger-width,240px);max-width:calc(100vw - 32px);max-height:min(280px,var(--reka-dropdown-menu-content-available-height,280px));overflow:auto;padding:4px;background-color:var(--background,#fff);color:var(--foreground,#242424);border:1px solid var(--control-border,#d8d8da);border-radius:8px;box-shadow:0 6px 20px #0003}
:global(.cc-model-option){padding:8px 12px;border-radius:4px;cursor:pointer;overflow-wrap:anywhere}
:global(.cc-model-option[data-highlighted]){background:var(--secondary);outline:none}
</style>
