import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const player=vi.hoisted(()=>({state:{hasTrack:false,isPlaying:false,title:''} as any,sendCommand:vi.fn(),showPanel:vi.fn(),playQueuedTrack:vi.fn()}))
vi.mock('@/features/media/electron/store/musicplayerstore',()=>({default:()=>player}))
vi.mock('@/features/media/electron/i18n',()=>({t:(key:string,params?:unknown)=>key+(params?JSON.stringify(params):'')}))
import Home from '@/features/music/mineradio/MineradioMusicHome.vue'
const track={user_id:'account',drive_id:'drive',file_id:'song',file_name:'Owned.flac',title:'Owned track',artist:'Artist'} as any
beforeEach(()=>{vi.clearAllMocks();player.state={hasTrack:false,isPlaying:false,title:''};vi.stubGlobal('localStorage',{getItem:()=>null})})
afterEach(()=>vi.unstubAllGlobals())
it('renders imported home cards without wallpaper, clock or platform source controls and plays library files',async()=>{
 const wrapper=mount(Home,{props:{tracks:[track],picks:[track],total:1}});await flushPromises()
 expect(wrapper.findAll('.home-quick-grid button')).toHaveLength(4)
 expect(wrapper.find('.home-hero').exists()).toBe(false);expect(wrapper.find('.daily-review-time').exists()).toBe(false)
 expect(wrapper.text()).not.toMatch(/网易|QQ|Spotify|登录平台/)
 await wrapper.get('.home-discovery-song').trigger('click');expect(wrapper.emitted('play')![0]).toEqual([[track],track]);wrapper.unmount()
})
it('uses the original insight/next/discovery layout and targets the displayed queue identity without replacing the queue',async()=>{
 player.state={hasTrack:true,isPlaying:false,title:'Current',nextQueued:{index:2,key:'account|drive|next',title:'Next',artist:'Artist'}}
 const w=mount(Home,{props:{tracks:[track],picks:[track],total:1}});await flushPromises()
 expect(w.find('.home-listen-card').exists()).toBe(true);expect(w.find('.home-discovery-strip').exists()).toBe(true)
 await w.get('.home-next-card').trigger('click')
 expect(player.playQueuedTrack).toHaveBeenCalledWith(2,'account|drive|next');expect(w.emitted('play')).toBeUndefined()
 await w.get('.home-quick-grid button').trigger('click');expect(player.sendCommand).toHaveBeenCalledWith('toggle')
 w.unmount()
})
it('refreshes recent metadata on canonical notifications even when the current title does not change',async()=>{
 let recent=[{...track,file_name:'old.flac',title:'Old title'}]
 vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='pm.recs'?JSON.stringify(recent):null,setItem:vi.fn()})
 const w=mount(Home,{props:{tracks:[],picks:[],total:0}});await flushPromises()
 expect(w.findAll('.home-quick-grid button')[3].text()).toContain('Old title')
 recent=[{...track,title:'Updated recent'}];window.dispatchEvent(new Event('boxplayer:music-track-list-changed'));await flushPromises()
 expect(w.findAll('.home-quick-grid button')[3].text()).toContain('Updated recent')
 w.unmount()
})
it('does not label an unloaded library as empty and keeps local pinned navigation',async()=>{
 const w=mount(Home,{props:{tracks:[],picks:[],total:5,loading:true,pins:[{key:'pin',title:'Album',subtitle:'Artist',cover:''}]}});await flushPromises()
 expect(w.find('.music-import-state').exists()).toBe(false)
 await w.get('.home-pinned button').trigger('click');expect(w.emitted('pin')).toEqual([['pin']])
 await w.setProps({loading:false});await w.get('.home-load-state button').trigger('click');expect(w.emitted('refresh')).toHaveLength(1)
 w.unmount()
})
it('deduplicates owned recommendations from the library and playlists and excludes platform metadata',async()=>{
 const b={...track,file_id:'b',title:'B'},c={...track,file_id:'c',title:'C'},external={...track,user_id:'qq',drive_id:'qq',file_id:'external'}
 const w=mount(Home,{props:{tracks:[track,b,c],picks:[external,track],collections:[[track,b,c]],total:3}});await flushPromises()
 expect(w.findAll('.home-discovery-song')).toHaveLength(3)
 await w.findAll('.home-discovery-song')[2].trigger('click')
 expect(w.emitted('play')![0]).toEqual([[track,b,c],c]);w.unmount()
})
it('keeps unreadable statistics distinct from an empty history and still allows owned music to play',async()=>{
 vi.stubGlobal('localStorage',{getItem:(key:string)=>key.includes('listening')?'broken':null,setItem:vi.fn()})
 const w=mount(Home,{props:{tracks:[track],picks:[track],total:1}});await flushPromises()
 expect(w.find('.home-listen-metrics').exists()).toBe(false)
 expect(w.get('.home-listen-card [role="status"]').text()).toContain('music.home.statsReadFailed')
 await w.get('.home-discovery-song').trigger('click');expect(w.emitted('play')![0]).toEqual([[track],track]);w.unmount()
})
it('refreshes today metrics after midnight without rendering a wallpaper or clock',async()=>{
 vi.useFakeTimers();const now=new Date(2026,10,15,23,59,30).getTime();vi.setSystemTime(now)
 const record={id:'session',key:'account|drive|song',day:'2026-11-15',title:'Song',artist:'Artist',source:'cloud',listenMs:60000,maxProgress:1,completed:true,updatedAt:now}
 vi.stubGlobal('localStorage',{getItem:(key:string)=>key.includes('listening')?JSON.stringify({version:1,records:[record]}):null,setItem:vi.fn()})
 const w=mount(Home,{props:{tracks:[track],picks:[track],total:1}})
 try{await flushPromises();expect(w.findAll('.home-listen-value')[1].text()).toContain('"count":1');await vi.advanceTimersByTimeAsync(60000);await flushPromises();expect(w.findAll('.home-listen-value')[1].text()).toContain('"count":0');expect(w.find('.daily-review-time').exists()).toBe(false)}
 finally{w.unmount();vi.useRealTimers()}
})
it('offers owned-source import actions for an empty library instead of dead platform recommendation cards',async()=>{
 const wrapper=mount(Home,{props:{tracks:[],picks:[],total:0}});await flushPromises()
 const buttons=wrapper.findAll('.music-import-state button');expect(buttons).toHaveLength(3)
 await buttons[0].trigger('click');await buttons[1].trigger('click');await buttons[2].trigger('click')
 expect(wrapper.emitted('import')).toHaveLength(1);expect(wrapper.emitted('sources')).toHaveLength(1);expect(wrapper.emitted('servers')).toHaveLength(1)
 expect(wrapper.find('.home-discovery-section').exists()).toBe(false);wrapper.unmount()
})
