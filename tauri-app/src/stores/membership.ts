import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { listen } from '@tauri-apps/api/event'
import { accountsList } from '@/features/sources/transport'
import { nativeCall, asAppError, isNative } from '@/platform/native'
import { useFileSourcesStore } from './fileSources'
export interface Membership { accountId:string;isPro:boolean;plan:string;productId:string;entitlementScope:string;currentPeriodEnd:string|null }
export type ProTier='standard'|'all'|'android'|'apple'|'desktop'
// Same product identities as Electron src/utils/boxplayerProTier.ts and the website catalog.
const products:Record<string,ProTier>={
 'com.boxplayer.earlybird.lifetimely':'apple','com.boxplayer.lifetimely':'apple','com.ios.boxplayer.lifetimely':'apple','com.tvos.boxplayer.lifetimely':'apple','com.macos.boxplayer.lifetimely':'apple',
 'com.boxplayer.sub.year':'apple','com.boxplayer.sub.month':'apple','boxplayer.pro.monthly':'apple','boxplayer.pro.yearly':'apple','boxplayer.pro.lifetime':'apple',
 'com.boxplayer.account.pro':'all',web_monthly:'all',web_yearly:'all',lifetime:'all',android_lifetime:'android',desktop_lifetime:'desktop',pro:'all',
}
export function membershipTier(value?:Membership):ProTier {
 if(!value?.isPro)return 'standard'
 const lookup=(key:string)=>Object.hasOwn(products,key.trim().toLowerCase())?products[key.trim().toLowerCase()]:undefined
 const product=lookup(value.productId||'');if(product)return product
 const scope=(value.entitlementScope||'').toLowerCase();if(scope==='desktop')return 'desktop';if(scope==='android')return 'android';if(scope==='apple'||scope.startsWith('apple_'))return 'apple';if(scope==='all')return 'all'
 return lookup(value.plan||'')||'all'
}
type BillingPeriod = 'lifetime' | 'yearly' | 'monthly'
const periods = new Map<string, BillingPeriod>([
  ...['com.boxplayer.earlybird.lifetimely', 'com.boxplayer.lifetimely', 'com.ios.boxplayer.lifetimely',
    'com.tvos.boxplayer.lifetimely', 'com.macos.boxplayer.lifetimely', 'boxplayer.pro.lifetime',
    'lifetime', 'desktop_lifetime', 'android_lifetime'].map(id => [id, 'lifetime'] as const),
  ...['com.boxplayer.sub.year', 'boxplayer.pro.yearly', 'web_yearly', 'yearly'].map(id => [id, 'yearly'] as const),
  ...['com.boxplayer.sub.month', 'boxplayer.pro.monthly', 'web_monthly', 'monthly'].map(id => [id, 'monthly'] as const),
])
export function membershipBillingPeriod(value?: Membership): BillingPeriod | undefined {
  if (!value?.isPro) return undefined
  const productId = value.productId?.trim().toLowerCase()
  if (productId === 'com.boxplayer.account.pro' || productId === 'pro') return undefined
  return periods.get(productId) ?? periods.get(value.plan?.trim().toLowerCase())
}

export const useMembershipStore=defineStore('membership',()=>{
 const sources=useFileSourcesStore(),selectedId=ref(''),membership=ref<Membership>(),loading=ref(false),error=ref('')
 const accounts=computed(()=>sources.accounts.filter(a=>a.providerId==='boxplayer'))
 const accountsLoading=ref(false),accountsError=ref('')
 let generation=0,accountGeneration=0,lastAttemptAt=-Infinity
 let inFlight: { id: string; promise: Promise<void> } | undefined
 function invalidate(){++generation;inFlight=undefined;lastAttemptAt=-Infinity;membership.value=undefined;loading.value=false;error.value=''}
 function select(id:string){if(selectedId.value!==id){invalidate();selectedId.value=id}}
 watch(selectedId,()=>invalidate(),{flush:'sync'})
 watch(()=>accounts.value.map(a=>a.id),ids=>{if(!ids.includes(selectedId.value))select(ids[0]||'')},{immediate:true,flush:'sync'})
 async function refresh({maxAgeMs=0}: {maxAgeMs?:number} = {}){
  const id=selectedId.value
  if(!id||!accounts.value.some(a=>a.id===id)){invalidate();return}
  if(inFlight?.id===id)return inFlight.promise
  if(maxAgeMs>0&&Date.now()-lastAttemptAt<maxAgeMs)return
  const current=++generation;lastAttemptAt=Date.now();error.value='';loading.value=true
  // Keep the same account's displayed snapshot while revalidating. Account changes invalidate it.
  const promise=(async()=>{
   try{const result=await nativeCall<Membership>('boxplayer_subscription',{accountId:id});if(result.accountId!==id)throw new Error('会员状态与账号不匹配');if(current===generation&&id===selectedId.value)membership.value=result}
   catch(cause){if(current===generation)error.value=asAppError(cause).message}
   finally{if(current===generation){loading.value=false;inFlight=undefined}}
  })()
  inFlight={id,promise}
  return promise
 }
 async function syncAccounts(){
  const current=++accountGeneration
  accountsLoading.value=true;accountsError.value=''
  try{
   const remote=await accountsList()
   if(current!==accountGeneration)return
   sources.accounts=[...sources.accounts.filter(a=>a.providerId!=='boxplayer'),...remote.filter(a=>a.providerId==='boxplayer')]
   await refresh()
  }catch(cause){if(current===accountGeneration)accountsError.value=asAppError(cause).message}
  finally{if(current===accountGeneration)accountsLoading.value=false}
 }
 const tier=computed(()=>membershipTier(membership.value))
 const label=computed(()=>'BoxPlayer Pro')
 return{selectedId,accounts,membership,loading,error,accountsLoading,accountsError,tier,label,select,refresh,invalidate,syncAccounts}
})

let stopMembershipObservation: (() => void) | undefined
export function observeMembershipAccounts(){
 stopMembershipObservation?.()
 if(!isNative())return
 const membership=useMembershipStore()
 let disposed=false,lastSyncAt=-Infinity,unlisten:(()=>void)|undefined
 const sync=()=>{if(!disposed){lastSyncAt=Date.now();void membership.syncAccounts()}}
 const onFocus=()=>{
  if(Date.now()-lastSyncAt>=30_000)sync()
 }
 window.addEventListener('focus',onFocus)
 const stop=()=>{if(disposed)return;disposed=true;window.removeEventListener('focus',onFocus);unlisten?.()}
 stopMembershipObservation=stop
 // The settings webview has its own Pinia instance. Real account changes bypass focus throttling.
 void listen('boxplayer:account-changed',sync).then(cleanup=>{
  if(disposed){cleanup();return}
  unlisten=cleanup;sync()
 },()=>{if(!disposed)sync()})
 return stop
}
if(import.meta.hot)import.meta.hot.dispose(()=>stopMembershipObservation?.())
