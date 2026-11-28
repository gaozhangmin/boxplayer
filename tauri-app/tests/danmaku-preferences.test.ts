import {beforeEach,afterEach,expect,it,vi} from 'vitest'
const native=vi.hoisted(()=>({enabled:false,callback:undefined as undefined|((event:{payload:any})=>void)}))
vi.mock('@tauri-apps/api/core',()=>({isTauri:()=>native.enabled}))
vi.mock('@tauri-apps/api/event',()=>({emit:vi.fn(async()=>{}),listen:vi.fn(async(_event,callback)=>{native.callback=callback;return ()=>{}})}))
import {emit,listen} from '@tauri-apps/api/event'
let storageListeners:EventListener[]=[]
beforeEach(()=>{
 vi.resetModules();vi.clearAllMocks();const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,String(value))},removeItem:(key:string)=>{values.delete(key)},clear:()=>values.clear()});native.enabled=false;native.callback=undefined
 const original=window.addEventListener.bind(window)
 vi.spyOn(window,'addEventListener').mockImplementation((type:any,listener:any,options:any)=>{if(type==='storage')storageListeners.push(listener);original(type,listener,options)})
})
afterEach(()=>{for(const listener of storageListeners)window.removeEventListener('storage',listener);storageListeners=[];vi.restoreAllMocks()})
const get=()=>import('@/features/player/danmakuPreferences')
it('retains the previous defaults and imports the legacy filter without writing',async()=>{
 localStorage.setItem('tauri.danmakuFilter','广告, 剧透')
 const write=vi.spyOn(localStorage,'setItem'),m=await get();await m.initializeDanmakuPreferences()
 expect(m.danmakuPreferences).toEqual({enabled:true,font:'',topToRolling:false,bottomToRolling:false,filter:'广告, 剧透'})
 expect(write).not.toHaveBeenCalled()
})
it('keeps filter compatibility and bounds it to the previous 1024 character limit',async()=>{
 const m=await get();await m.setDanmakuPreference('filter','a'.repeat(1100))
 expect(localStorage.getItem('tauri.danmakuFilter')).toBe('a'.repeat(1024))
 expect(localStorage.getItem('tauri.danmakuPreferences')).toBeNull()
 expect(m.readDanmakuFilter()).toHaveLength(1024)
 expect(m.writeDanmakuFilter('existing,caller')).toBe('existing,caller')
 expect(m.danmakuPreferences.filter).toBe('existing,caller')
})
it('persists individual preferences and leaves unrelated stored fields and the legacy key intact',async()=>{
 localStorage.setItem('tauri.danmakuPreferences',JSON.stringify({font:'Existing',futureField:42}))
 localStorage.setItem('tauri.danmakuFilter','old')
 const m=await get();await m.setDanmakuPreference('topToRolling',true);await m.setDanmakuPreference('enabled',false)
 expect(JSON.parse(localStorage.getItem('tauri.danmakuPreferences')!)).toEqual({font:'Existing',futureField:42,topToRolling:true,enabled:false})
 expect(m.danmakuPreferences.font).toBe('Existing');expect(m.danmakuPreferences.filter).toBe('old')
})
it('reacts to storage events from another browser window, including key removal',async()=>{
 const m=await get();await m.initializeDanmakuPreferences()
 localStorage.setItem(m.DANMAKU_PREFERENCES_KEY,JSON.stringify({enabled:false,font:'Noto Sans',bottomToRolling:true}))
 window.dispatchEvent(new StorageEvent('storage',{key:m.DANMAKU_PREFERENCES_KEY}))
 expect(m.danmakuPreferences).toMatchObject({enabled:false,font:'Noto Sans',bottomToRolling:true})
 localStorage.setItem(m.DANMAKU_FILTER_KEY,'remote');window.dispatchEvent(new StorageEvent('storage',{key:m.DANMAKU_FILTER_KEY}))
 expect(m.danmakuPreferences.filter).toBe('remote')
 localStorage.removeItem(m.DANMAKU_PREFERENCES_KEY);window.dispatchEvent(new StorageEvent('storage',{key:m.DANMAKU_PREFERENCES_KEY}))
 expect(m.danmakuPreferences).toMatchObject({enabled:true,font:'',bottomToRolling:false,filter:'remote'})
})
it('initializes native listeners once and reloads shared storage without writing or echoing event payloads',async()=>{
 native.enabled=true;const m=await get();await Promise.all([m.initializeDanmakuPreferences(),m.initializeDanmakuPreferences()])
 expect(listen).toHaveBeenCalledTimes(1)
 await m.setDanmakuPreference('font','Custom Font')
 expect(emit).toHaveBeenLastCalledWith(m.DANMAKU_PREFERENCES_EVENT)
 // A different window writes shared storage; its notification is only an invalidation.
 localStorage.setItem(m.DANMAKU_PREFERENCES_KEY,JSON.stringify({font:'Latest Font',enabled:false,futureField:42}))
 localStorage.setItem(m.DANMAKU_FILTER_KEY,'latest filter')
 const saved=localStorage.getItem(m.DANMAKU_PREFERENCES_KEY),write=vi.spyOn(localStorage,'setItem')
 vi.mocked(emit).mockClear();native.callback!({payload:{key:'font',value:'Old Font'}})
 expect(m.danmakuPreferences).toMatchObject({font:'Latest Font',enabled:false,filter:'latest filter'})
 expect(localStorage.getItem(m.DANMAKU_PREFERENCES_KEY)).toBe(saved)
 expect(write).not.toHaveBeenCalled();expect(emit).not.toHaveBeenCalled()
})
it.each([
 ['filter','older filter','newer filter'],
 ['font','Older Font','Newer Font'],
 ['enabled',false,true],
 ['topToRolling',true,false],
 ['bottomToRolling',true,false],
] as const)('late same-field native notifications cannot roll back the latest saved %s or unrelated preferences',async(key,older,newer)=>{
 native.enabled=true;const m=await get();await m.initializeDanmakuPreferences()
 // A saves, then B saves a newer value. Delivery order below is newer event, then older event.
 await m.setDanmakuPreference(key,older)
 await m.setDanmakuPreference(key,newer)
 if(key==='font')await m.setDanmakuPreference('bottomToRolling',true)
 else await m.setDanmakuPreference('font','Unrelated Font')
 const saved=localStorage.getItem(m.DANMAKU_PREFERENCES_KEY),filter=localStorage.getItem(m.DANMAKU_FILTER_KEY)
 const expected={...m.danmakuPreferences},write=vi.spyOn(localStorage,'setItem')
 vi.mocked(emit).mockClear()
 native.callback!({payload:{key,value:newer}})
 native.callback!({payload:{key,value:older}})
 expect(m.danmakuPreferences[key]).toBe(newer)
 expect(m.danmakuPreferences).toEqual(expected)
 expect(localStorage.getItem(m.DANMAKU_PREFERENCES_KEY)).toBe(saved)
 expect(localStorage.getItem(m.DANMAKU_FILTER_KEY)).toBe(filter)
 expect(write).not.toHaveBeenCalled();expect(emit).not.toHaveBeenCalled()
})
it('rejects a failed save, exposes its error and retains the last saved value, then permits retry',async()=>{
 const m=await get();await m.initializeDanmakuPreferences()
 const fail=vi.spyOn(localStorage,'setItem').mockImplementation(()=>{throw Error('disk quota')})
 await expect(m.setDanmakuPreference('enabled',false)).rejects.toThrow('disk quota')
 expect(m.danmakuPreferences.enabled).toBe(true);expect(m.danmakuPreferencesError.value).toContain('保存失败')
 expect(()=>m.writeDanmakuFilter('not saved')).toThrow('disk quota');expect(m.danmakuPreferences.filter).toBe('')
 fail.mockRestore();await m.setDanmakuPreference('enabled',false)
 expect(m.danmakuPreferences.enabled).toBe(false);expect(m.danmakuPreferencesError.value).toBe('')
})
it('reports storage access errors and malformed data rather than overwriting them with defaults',async()=>{
 localStorage.setItem('tauri.danmakuPreferences','broken')
 const m=await get();await expect(m.initializeDanmakuPreferences()).rejects.toThrow('加载失败')
 expect(localStorage.getItem(m.DANMAKU_PREFERENCES_KEY)).toBe('broken')
 localStorage.removeItem(m.DANMAKU_PREFERENCES_KEY);await m.reloadDanmakuPreferences()
 expect(m.danmakuPreferencesError.value).toBe('')
 const fail=vi.spyOn(localStorage,'getItem').mockImplementation(()=>{throw Error('storage denied')})
 await expect(m.reloadDanmakuPreferences()).rejects.toThrow('storage denied')
 expect(m.danmakuPreferencesError.value).toContain('加载失败');fail.mockRestore()
})
it('reports native synchronization failure separately after a successful durable save',async()=>{
 native.enabled=true;const m=await get();await m.initializeDanmakuPreferences()
 vi.mocked(emit).mockRejectedValueOnce(Error('event unavailable'))
 await expect(m.setDanmakuPreference('enabled',false)).rejects.toThrow('已保存，但跨窗口同步失败')
 expect(m.danmakuPreferences.enabled).toBe(false)
 expect(JSON.parse(localStorage.getItem(m.DANMAKU_PREFERENCES_KEY)!)).toEqual({enabled:false})
})
it('shows receiving-window storage read errors without writing event payloads and rejects invalid saves',async()=>{
 native.enabled=true;const m=await get();await m.initializeDanmakuPreferences()
 const read=vi.spyOn(localStorage,'getItem').mockImplementation(()=>{throw Error('shared storage unavailable')})
 const write=vi.spyOn(localStorage,'setItem')
 native.callback!({payload:{key:'font',value:'Old Font'}})
 expect(m.danmakuPreferences.font).toBe('');expect(m.danmakuPreferencesError.value).toContain('shared storage unavailable')
 expect(write).not.toHaveBeenCalled();read.mockRestore()
 await expect(m.setDanmakuPreference('font','x'.repeat(129))).rejects.toThrow('字体名称无效')
 expect(localStorage.getItem(m.DANMAKU_PREFERENCES_KEY)).toBeNull()
})
