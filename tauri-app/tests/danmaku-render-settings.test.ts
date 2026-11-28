import {beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import {nextTick} from 'vue'
import {visibleComments} from '@/features/player/danmakuTimeline'
import {danmakuPreferences,setDanmakuPreference,initializeDanmakuPreferences} from '@/features/player/danmakuPreferences'
import DanmakuOverlay from '@/features/player/DanmakuOverlay.vue'
import DanmakuPreferences from '@/features/settings/DanmakuPreferences.vue'
vi.mock('@tauri-apps/api/core',()=>({isTauri:()=>false}))
vi.mock('@tauri-apps/api/event',()=>({emit:vi.fn(),listen:vi.fn()}))
const comments=[{time:1,text:'滚动',mode:0},{time:1,text:'顶部',mode:1},{time:1,text:'底部',mode:2}]
beforeEach(async()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,String(value))},removeItem:(key:string)=>{values.delete(key)},clear:()=>values.clear()});setActivePinia(createPinia())
 await initializeDanmakuPreferences()
 localStorage.clear();window.dispatchEvent(new StorageEvent('storage',{key:null}))
 vi.stubGlobal('requestAnimationFrame',vi.fn(()=>1));vi.stubGlobal('cancelAnimationFrame',vi.fn())
})
it('converts top and bottom independently without mutating comments or changing default timing/limits',()=>{
 expect(visibleComments(comments,3).map(row=>row.mode)).toEqual([0,1,2])
 expect(visibleComments(comments,3,'',{topToRolling:true}).map(row=>row.mode)).toEqual([0,0,2])
 expect(visibleComments(comments,3,'',{bottomToRolling:true}).map(row=>row.mode)).toEqual([0,1,0])
 expect(visibleComments(comments,3,'顶部',{topToRolling:true,bottomToRolling:true}).map(row=>row.mode)).toEqual([0,0])
 expect(comments.map(row=>row.mode)).toEqual([0,1,2])
 expect(visibleComments(comments,9)).toEqual([])
 expect(visibleComments(Array.from({length:50},(_,index)=>({time:1,text:String(index),mode:1})),2,'',{topToRolling:true})).toHaveLength(40)
})
it('renders global enable/font/conversions/filter live and preserves the original empty font CSS',async()=>{
 const wrapper=mount(DanmakuOverlay,{props:{comments,position:3,playing:false,speed:1,enabled:true}});await flushPromises()
 expect(wrapper.findAll('span')).toHaveLength(3);expect(wrapper.attributes('style')||'').not.toContain('font-family')
 expect(wrapper.findAll('span')[1]!.attributes('style')).toContain('translateX(-50%)')
 await setDanmakuPreference('topToRolling',true);await setDanmakuPreference('font','Noto Sans');await nextTick()
 expect(wrapper.findAll('span')[1]!.attributes('style')).not.toContain('translateX(-50%)')
 expect(wrapper.attributes('style')).toContain('Noto Sans')
 await setDanmakuPreference('filter','底部');await nextTick();expect(wrapper.text()).not.toContain('底部')
 await setDanmakuPreference('enabled',false);await nextTick();expect(wrapper.findAll('span')).toHaveLength(0)
 await setDanmakuPreference('enabled',true);await wrapper.setProps({enabled:false});expect(wrapper.findAll('span')).toHaveLength(0)
 wrapper.unmount();expect(cancelAnimationFrame).toHaveBeenCalledWith(1)
})
it('updates a mounted overlay from another window storage event',async()=>{
 const wrapper=mount(DanmakuOverlay,{props:{comments,position:3,playing:false,speed:1,enabled:true}});await flushPromises()
 localStorage.setItem('tauri.danmakuPreferences',JSON.stringify({bottomToRolling:true,font:'Arial'}))
 localStorage.setItem('tauri.danmakuFilter','顶部');window.dispatchEvent(new StorageEvent('storage',{key:'tauri.danmakuPreferences'}));await nextTick()
 expect(wrapper.findAll('span')).toHaveLength(2);expect(wrapper.text()).not.toContain('顶部')
 expect(wrapper.findAll('span')[1]!.attributes('style')).not.toContain('translateX(-50%)')
 expect(wrapper.attributes('style')).toContain('Arial');wrapper.unmount()
})
it('settings persist to the same live consumer and expose save failures without false success',async()=>{
 const wrapper=mount(DanmakuPreferences);await flushPromises()
 expect(wrapper.text()).not.toMatch(/年份|短视频|简繁|画中画|历史/)
 await wrapper.get('select#danmaku-font').setValue('Arial');await flushPromises()
 expect(danmakuPreferences.font).toBe('Arial')
 await wrapper.get('#danmaku-filter').setValue('广告,剧透');await wrapper.get('[data-testid=danmaku-filter-form]').trigger('submit');await flushPromises()
 expect(localStorage.getItem('tauri.danmakuFilter')).toBe('广告,剧透')
 const fail=vi.spyOn(localStorage,'setItem').mockImplementation(()=>{throw Error('quota exceeded')})
 await wrapper.get('[data-testid=danmaku-enabled]').setValue(false);await flushPromises()
 expect(wrapper.get('[role=alert]').text()).toContain('quota exceeded');expect(wrapper.find('[role=status]').exists()).toBe(false)
 expect(danmakuPreferences.enabled).toBe(true)
 expect((wrapper.get('[data-testid=danmaku-enabled]').element as HTMLInputElement).checked).toBe(true)
 fail.mockRestore();wrapper.unmount()
})
