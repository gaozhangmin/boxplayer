import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises, DOMWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import Editor from '@/features/sources/SavedSourceEditor.vue'
import Lists from '@/features/files/SavedVideoPlaylists.vue'
import { nativeCall } from '@/platform/native'
import { useFileSourcesStore } from '@/stores/fileSources'
import { saveVideoPlaylist, savedVideoPlaylists, type SavedVideoPlaylist } from '@/features/sources/savedVideoPlaylists'
import { setLocale } from '@/features/files/electron/i18n'
import type { Account } from '@/features/sources/contracts'
vi.mock('@/platform/native',async orig=>({...await orig<object>(),isNative:()=>false,nativeCall:vi.fn()}))
const call=vi.mocked(nativeCall), a:Account={id:'source-a',name:'Server A',baseUrl:'https://fixture.invalid',providerId:'emby',authOrigins:[]}
const groups=new Map<string,string>(),key='tauri.savedMountedVideoPlaylists'
const fixture=(id:string,name=id):SavedVideoPlaylist=>({manifestId:id,name,entries:[{fileId:id+'/video',title:name,subtitles:[]}]})
beforeEach(()=>{setLocale('zh-CN');groups.clear();vi.stubGlobal('localStorage',{getItem:(k:string)=>groups.get(k)??null,setItem:(k:string,v:string)=>groups.set(k,v)});call.mockReset()})
afterEach(()=>vi.unstubAllGlobals())
const editor=(account:Account=a)=>{const pinia=createPinia(),store=useFileSourcesStore(pinia),refresh=vi.spyOn(store,'refresh').mockResolvedValue();return {refresh,view:mount(Editor,{props:{account},attachTo:document.body,global:{plugins:[pinia]}})}}
const list=(s:{localSourceId:string})=>mount(Lists,{props:{source:s,embedded:true},attachTo:document.body,global:{plugins:[createPinia()],stubs:{AButton:{template:'<button><slot/></button>'}}}})
it.each(['emby','webdav'] as const)('never permits editing unread %s settings; retries only the original read then uses the loaded values',async providerId=>{
 let reads=0;call.mockImplementation(async(c:string)=>{if(c.endsWith('_connection_info')) {if(++reads===1)throw Error('fixture temporarily unavailable');return {username:'restored',rootPath:'/media',backupAddresses:'fixture:80'}}return null})
 const {view}=editor({...a,providerId})
 try{await flushPromises();expect(view.find('form').isVisible()).toBe(false);const retry=view.get<HTMLButtonElement>('.source-load-retry');retry.element.focus();await retry.trigger('click',{detail:0});await flushPromises()
 expect(reads).toBe(2);expect(view.get<HTMLInputElement>('[autocomplete=username]').element.value).toBe('restored');expect(view.find('.source-load-retry').exists()).toBe(false)
 expect(call.mock.calls.filter(([c])=>c.endsWith('_update_connection'))).toHaveLength(0)
 }finally{view.unmount()}
})
it.each(['save','remove'] as const)('does not repeat a confirmed %s when refreshing the list fails',async mode=>{
 call.mockImplementation(async c=>c==='server_connection_info'?{username:'viewer'}:null)
 const {view,refresh}=editor();refresh.mockRejectedValueOnce(Error('fixture reload unavailable')).mockResolvedValueOnce()
 try{await flushPromises();if(mode==='save')await view.get('form').trigger('submit');else{await view.get('.remove-share').trigger('click');await flushPromises();const doc=new DOMWrapper(document.body);await doc.findAll('button').find(b=>b.text()==='确认'||b.text()==='确定')!.trigger('click')}
 await flushPromises();const action=mode==='save'?'server_update_connection':'account_remove';expect(call.mock.calls.filter(([c])=>c===action)).toHaveLength(1)
 expect(view.get('.source-refresh-notice').text()).toContain(mode==='save'?'已保存':'已移除');await view.get('.source-refresh-retry').trigger('click');await flushPromises()
 expect(refresh).toHaveBeenCalledTimes(2);expect(call.mock.calls.filter(([c])=>c===action)).toHaveLength(1);expect(view.emitted(mode==='save'?'saved':'removed')).toHaveLength(1)
 }finally{view.unmount()}
})
it('never displays or plays a prior source list after storage read failure; retry reads only the new scope',async()=>{
 const A={localSourceId:'a'},B={localSourceId:'b'};saveVideoPlaylist(A,fixture('A'));saveVideoPlaylist(B,fixture('B'));const good=groups.get(key)!
 const v=list(A);try{await v.get('.playlist-trigger').trigger('click');expect(v.text()).toContain('A · 1');await v.setProps({source:B});groups.set(key,'bad private fixture');await v.get('.playlist-trigger').trigger('click')
 expect(v.text()).not.toContain('A · 1');expect(v.text()).not.toContain('暂无已保存');expect(v.text()).not.toContain('private fixture');expect(v.find('.playlist-list-retry').exists()).toBe(true)
 groups.set(key,good);await v.get('.playlist-list-retry').trigger('click');await flushPromises();expect(v.text()).toContain('B · 1');expect(v.text()).not.toContain('A · 1');expect(call).not.toHaveBeenCalled()
 }finally{v.unmount()}
})
it('does not expose playable rows or a false empty state for malformed saved manifest entries',async()=>{
 const s={localSourceId:'a'};groups.set(key,JSON.stringify({[JSON.stringify(['local','a'])]:[{manifestId:'x',name:'broken',entries:null}]}))
 const v=list(s);try{await v.get('.playlist-trigger').trigger('click');await flushPromises();expect(v.find('.playlist-list-retry').exists()).toBe(true);expect(v.text()).not.toContain('暂无已保存');expect(call).not.toHaveBeenCalled()}finally{v.unmount()}
})
it('undo restores the same saved manifest at its original position without reimporting; never replaces a newer copy',async()=>{
 const s={localSourceId:'a'};for(const id of ['A','B','C'])saveVideoPlaylist(s,fixture(id))
 const v=list(s);try{await v.get('.playlist-trigger').trigger('click');const btn=()=>v.findAll<HTMLButtonElement>('.saved-playlist-row button').find(b=>b.attributes('aria-label')?.endsWith(' B'))!
 const remove=btn();remove.element.focus();await remove.trigger('click',{detail:0});await flushPromises();expect(savedVideoPlaylists(s).map(x=>x.name)).toEqual(['A','C'])
 const undo=v.get<HTMLButtonElement>('.playlist-undo');expect(document.activeElement).toBe(undo.element);await undo.trigger('click',{detail:0});await flushPromises();expect(savedVideoPlaylists(s).map(x=>x.name)).toEqual(['A','B','C']);expect((document.activeElement as HTMLElement).dataset.listPlay).toBe('B')
 await btn().trigger('click');await flushPromises();saveVideoPlaylist(s,fixture('B','new B'));await v.get('.playlist-undo').trigger('click');await flushPromises();expect(savedVideoPlaylists(s).map(x=>x.name)).toEqual(['A','C','new B']);expect(call).not.toHaveBeenCalled()
 }finally{v.unmount()}
})

it('keeps success when native refresh replaces the same account object and ignores an old source read after navigation',async()=>{
 let onOld:(v:{username:string})=>void=()=>{}
 call.mockImplementation(async (c,args)=>{if(c==='server_connection_info'&&args?.accountId==='old')return new Promise(r=>{onOld=r});if(c==='server_connection_info')return {username:'current'};return null})
 const old={...a,id:'old'},next={...a,id:'current'};const {view,refresh}=editor(old)
 try{
   await flushPromises();await view.setProps({account:next});await flushPromises();onOld({username:'old secret'});await flushPromises()
   expect(view.get<HTMLInputElement>('[autocomplete=username]').element.value).toBe('current')
   refresh.mockImplementationOnce(async()=>{await view.setProps({account:{...next,name:'confirmed'}})})
   await view.get('form').trigger('submit');await flushPromises();expect(view.emitted('saved')).toHaveLength(1)
   expect(call.mock.calls.filter(([c])=>c==='server_update_connection')).toHaveLength(1)
 }finally{view.unmount()}
})
