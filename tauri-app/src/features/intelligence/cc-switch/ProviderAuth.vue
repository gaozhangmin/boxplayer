<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,computed} from 'vue'
import {nativeCall} from '@/platform/native'
import {openExternal} from '@/platform/external'
interface Account{id:string;login:string;requires_reauth?:boolean;reauth_required?:boolean}
interface Authorization{sessionId:string;userCode:string;verificationUri:string;expiresIn:number;interval:number}
const props=defineProps<{providerType:string;accountId?:string}>()
const emit=defineEmits<{select:[value:{providerType:string;accountId:string}|undefined]}>()
const supported=computed(()=>['xai_oauth','github_copilot','codex_oauth'].includes(props.providerType)),providerName=computed(()=>props.providerType==='github_copilot'?'GitHub':props.providerType==='codex_oauth'?'ChatGPT':'xAI')
const needsReauth=(account:Account)=>!!(account.requires_reauth||account.reauth_required)
const accounts=ref<Account[]>([]),device=ref<Authorization>(),busy=ref(false),message=ref(''),error=ref('')
let disposed=false,generation=0,timer:ReturnType<typeof setTimeout>|undefined,sessionId:string|undefined
const call=<T>(operation:string,args:Record<string,unknown>={})=>nativeCall<T>('intelligence_auth',{operation,args:{...args,providerType:props.providerType}})
async function refresh(){const list=await call<Account[]>('list');if(disposed)return;accounts.value=list;if(props.accountId&&!list.some(account=>account.id===props.accountId&&!needsReauth(account)))emit('select',undefined)}
onMounted(()=>{if(supported.value)void refresh().catch(cause=>error.value=(cause as Error).message)})
function cancel(){generation++;if(timer)clearTimeout(timer);timer=undefined;const id=sessionId;sessionId=undefined;device.value=undefined;busy.value=false;if(id)void call('cancel',{sessionId:id}).catch(()=>{})}
onBeforeUnmount(()=>{disposed=true;cancel()})
async function begin(method:'device'|'browser'='device'){
 cancel();const current=generation;busy.value=true;error.value='';message.value='正在申请授权码…';const id=crypto.randomUUID();sessionId=id
 try{const result=await call<Authorization>('begin',{sessionId:id,...(method==='browser'?{method}: {})});if(disposed||current!==generation)return;device.value=result;message.value='请在浏览器中完成授权';schedule(current,result.interval)}catch(cause){if(!disposed&&current===generation){error.value=(cause as Error).message;message.value='';busy.value=false;sessionId=undefined}}
}
function schedule(current:number,seconds:number){timer=setTimeout(()=>void poll(current),Math.max(1,Math.min(seconds,60))*1000)}
async function poll(current:number){
 const id=sessionId;if(!id||disposed||current!==generation)return
 try{const result=await call<{status:'pending'|'authorized';account?:Account}>('poll',{sessionId:id});if(disposed||current!==generation)return;if(result.status==='authorized'&&result.account){sessionId=undefined;device.value=undefined;busy.value=false;message.value='授权成功';await refresh();emit('select',{providerType:props.providerType,accountId:result.account.id})}else schedule(current,device.value?.interval||5)}catch(cause){if(!disposed&&current===generation){error.value=(cause as Error).message;cancel();message.value=''}}
}
async function remove(account:Account){try{await call('remove',{accountId:account.id});await refresh();if(props.accountId===account.id)emit('select',undefined)}catch(cause){error.value=(cause as Error).message}}
async function open(){try{if(device.value)await openExternal(device.value.verificationUri)}catch(cause){error.value=(cause as Error).message}}
</script>
<template>
 <section class="provider-auth" aria-label="供应商账号授权">
  <p v-if="!supported">此供应商的账号授权正在迁移中。</p>
  <template v-else>
   <label>授权账号<select :value="accountId||''" @change="emit('select',($event.target as HTMLSelectElement).value?{providerType,accountId:($event.target as HTMLSelectElement).value}:undefined)"><option value="">请选择授权账号</option><option v-for="account in accounts" :key="account.id" :value="account.id" :disabled="needsReauth(account)">{{account.login}}{{needsReauth(account)?' · 需重新授权':''}}</option></select></label>
   <div class="auth-actions"><button type="button" :disabled="busy" @click="begin()">使用 {{providerName}} 账号登录</button><button v-if="providerType==='codex_oauth'" type="button" :disabled="busy" @click="begin('browser')">浏览器登录</button><button v-if="busy" type="button" @click="cancel">取消授权</button></div>
   <div v-if="device" class="auth-code"><strong v-if="device.userCode">{{device.userCode}}</strong><p>{{device.userCode?'请在官方授权页面输入此代码':'请在官方页面完成登录，应用将自动接收授权结果'}}</p><button type="button" @click="open">在浏览器中授权</button></div>
   <p v-if="message" role="status">{{message}}</p><p v-if="error" class="auth-error" role="alert">{{error}}</p>
   <div v-for="account in accounts" :key="account.id" class="auth-account"><span>{{account.login}}</span><button type="button" @click="remove(account)">移除授权账号</button></div>
  </template>
 </section>
</template>
<style scoped>
.provider-auth{display:grid;gap:12px;padding:16px;border:1px solid var(--border);border-radius:10px;background:var(--background)}.provider-auth label{display:grid;gap:8px}.provider-auth select{background:var(--background);color:var(--foreground);border:1px solid var(--control-border);border-radius:6px;padding:9px}.provider-auth button{padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--secondary);color:var(--foreground);cursor:pointer}.provider-auth button:hover{background:color-mix(in srgb,var(--foreground) 7%,var(--secondary))}.provider-auth button:disabled{opacity:.5;cursor:default}.auth-actions,.auth-account{display:flex;gap:10px;align-items:center}.auth-account{justify-content:space-between;font-size:13px}.auth-code{padding:14px;border:1px solid var(--border);border-radius:8px}.auth-code strong{font-family:monospace;font-size:24px;letter-spacing:3px}.auth-code p,.provider-auth>p{font-size:13px;color:var(--muted-text);margin:4px 0}.provider-auth .auth-error{color:#c23b36}
</style>
