import { expect,it,vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { listen } from '@tauri-apps/api/event'
import { nextTick } from 'vue'
import { useMembershipStore,membershipTier,observeMembershipAccounts,type Membership } from '@/stores/membership'
import { useFileSourcesStore } from '@/stores/fileSources'
import { nativeCall } from '@/platform/native'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(),asAppError:(e:unknown)=>e,isNative:()=>true}))
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn()}))
it('maps product identity before scope and never treats inherited keys as products',()=>{
 const value={isPro:true,productId:'com.macos.boxplayer.lifetimely',entitlementScope:'all',plan:'pro'} as Membership
 expect(membershipTier(value)).toBe('apple');expect(membershipTier({...value,productId:'constructor',entitlementScope:'android'})).toBe('android');expect(membershipTier({...value,isPro:false})).toBe('standard')
})
it('discards a former account response and clears membership on logout',async()=>{
 const pinia=createPinia(),sources=useFileSourcesStore(pinia),store=useMembershipStore(pinia)
 sources.accounts=['a','b'].map(id=>({id,providerId:'boxplayer',name:id,baseUrl:'https://site.test',authOrigins:['https://site.test']}));await nextTick()
 let resolve!:(value:unknown)=>void;vi.mocked(nativeCall).mockImplementation(()=>new Promise(done=>{resolve=done}))
 store.select('a');const pending=store.refresh();store.select('b');resolve({accountId:'a',isPro:true,entitlementScope:'all'});await pending;expect(store.membership).toBeUndefined()
 vi.mocked(nativeCall).mockResolvedValue({accountId:'b',isPro:true,entitlementScope:'android'});await store.refresh();expect(store.tier).toBe('android')
 sources.accounts=[];await nextTick();expect(store.membership).toBeUndefined();expect(store.selectedId).toBe('')
})

it('hydrates an independent window from saved accounts and refreshes Pro after account changes', async () => {
 const pinia=createPinia(),sources=useFileSourcesStore(pinia),store=useMembershipStore(pinia)
 const account={id:'existing-pro',providerId:'boxplayer',name:'Fixture',baseUrl:'https://site.test',authOrigins:['https://site.test']}
 vi.mocked(nativeCall).mockResolvedValueOnce([account]).mockResolvedValueOnce({accountId:account.id,isPro:true,entitlementScope:'all'})
 await store.syncAccounts()
 expect(store.selectedId).toBe(account.id)
 expect(store.tier).toBe('all')
 expect(nativeCall).toHaveBeenCalledWith('boxplayer_subscription',{accountId:account.id})
 vi.mocked(nativeCall).mockRejectedValueOnce(new Error('Account lookup unavailable'))
 await store.syncAccounts()
 expect(store.accountsError).toBe('Account lookup unavailable')
 expect(store.selectedId).toBe(account.id)
 vi.mocked(nativeCall).mockResolvedValueOnce([])
 await store.syncAccounts()
 expect(sources.accounts).toEqual([])
 expect(store.selectedId).toBe('')
 expect(store.membership).toBeUndefined()
})

it('coalesces overlapping refreshes and retains the same account display while checking',async()=>{
 const pinia=createPinia(),sources=useFileSourcesStore(pinia),store=useMembershipStore(pinia)
 sources.accounts=[{id:'a',providerId:'boxplayer',name:'Fixture',baseUrl:'',authOrigins:[]}]
 store.membership={accountId:'a',isPro:true,plan:'',productId:'desktop_lifetime',entitlementScope:'desktop',currentPeriodEnd:null}
 let resolve!:(value:unknown)=>void
 vi.mocked(nativeCall).mockClear().mockImplementation(()=>new Promise(done=>{resolve=done}))
 const first=store.refresh(),second=store.refresh()
 expect(nativeCall).toHaveBeenCalledTimes(1)
 expect(store.loading).toBe(true)
 expect(store.membership?.isPro).toBe(true)
 resolve({accountId:'a',isPro:false,productId:'',plan:'',entitlementScope:'',currentPeriodEnd:null})
 await Promise.all([first,second])
 expect(store.loading).toBe(false)
 expect(store.membership?.isPro).toBe(false)
})

it('throttles focus retries but lets explicit refresh update immediately',async()=>{
 const now=vi.spyOn(Date,'now').mockReturnValue(100_000)
 try{
  const pinia=createPinia(),sources=useFileSourcesStore(pinia),store=useMembershipStore(pinia)
  sources.accounts=[{id:'a',providerId:'boxplayer',name:'Fixture',baseUrl:'',authOrigins:[]}]
  vi.mocked(nativeCall).mockClear().mockResolvedValue({accountId:'a',isPro:true})
  await store.refresh()
  await store.refresh({maxAgeMs:30_000})
  expect(nativeCall).toHaveBeenCalledTimes(1)
  vi.mocked(nativeCall).mockRejectedValue(new Error('Subscription unavailable'))
  await store.refresh()
  expect(store.membership?.isPro).toBe(true)
  expect(store.error).toBe('Subscription unavailable')
  expect(store.loading).toBe(false)
  await store.refresh({maxAgeMs:30_000})
  expect(nativeCall).toHaveBeenCalledTimes(2)
  now.mockReturnValue(130_001)
  vi.mocked(nativeCall).mockResolvedValue({accountId:'a',isPro:false})
  await store.refresh({maxAgeMs:30_000})
  expect(store.membership?.isPro).toBe(false)
  expect(store.error).toBe('')
 }finally{now.mockRestore()}
})

it('observes once, throttles focus bursts, and reacts immediately to account changes',async()=>{
 const now=vi.spyOn(Date,'now').mockReturnValue(100_000)
 const unlisten=vi.fn()
 vi.mocked(listen).mockClear().mockResolvedValue(unlisten)
 setActivePinia(createPinia())
 const store=useMembershipStore()
 const sync=vi.spyOn(store,'syncAccounts').mockResolvedValue()
 observeMembershipAccounts()
 const stop=observeMembershipAccounts()!
 try{
  await flushPromises()
  expect(unlisten).toHaveBeenCalledTimes(1)
  expect(sync).toHaveBeenCalledTimes(1)
  for(let index=0;index<10;index++)window.dispatchEvent(new FocusEvent('focus'))
  await flushPromises()
  expect(sync).toHaveBeenCalledTimes(1)
  now.mockReturnValue(130_001)
  window.dispatchEvent(new FocusEvent('focus'))
  await flushPromises()
  expect(sync).toHaveBeenCalledTimes(2)
  const changed=vi.mocked(listen).mock.calls.at(-1)![1]
  changed({event:'boxplayer:account-changed',id:0,payload:null})
  await flushPromises()
  expect(sync).toHaveBeenCalledTimes(3)
 }finally{stop();now.mockRestore()}
 expect(unlisten).toHaveBeenCalledTimes(2)
 window.dispatchEvent(new FocusEvent('focus'))
 expect(sync).toHaveBeenCalledTimes(3)
})
