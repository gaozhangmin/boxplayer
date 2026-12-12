import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { it, expect, vi } from 'vitest'
import Episodes from '@/features/media/PodcastEpisodes.vue'
import {loadPodcast} from '@/features/media/podcasts'
vi.mock('@/features/media/podcasts',()=>({loadPodcast:vi.fn()}))
it('retries the same feed in place, exposes an empty success, and never shows an older response after switching feeds',async()=>{
 const read=vi.mocked(loadPodcast)
 let old:(rows:any[])=>void=()=>{}
 read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]).mockImplementationOnce(()=>new Promise(resolve=>{old=resolve})).mockResolvedValueOnce([{id:'2',url:'https://fixture.invalid/two',title:'Second feed',published:'',description:''}])
 const view=mount(Episodes,{props:{url:'https://fixture.invalid/rss1',title:'One'},global:{plugins:[createPinia()]}})
 try{await flushPromises();expect(view.get('[role=alert]').text()).toBe('offline')
 await view.get('.podcast-retry').trigger('click');await flushPromises();expect(read.mock.calls[1]?.[0]).toBe('https://fixture.invalid/rss1')
 expect(view.text()).toContain('没有可播放节目');expect(view.find('[role=alert]').exists()).toBe(false)
 await view.setProps({url:'https://fixture.invalid/rss-late'});await view.setProps({url:'https://fixture.invalid/rss2',title:'Two'})
 old([{id:'late',title:'Old'}]);await flushPromises();expect(view.get('li button').text()).toBe('Second feed');expect(view.emitted('close')).toBeUndefined()
 }finally{view.unmount()}
})

it('continues keyboard recovery at the episode or empty outcome without stealing focus from Back',async()=>{
 const read=vi.mocked(loadPodcast)
 for(const mode of ['episode','empty','moved'] as const){
   let done:(value:any[])=>void=()=>{}
   read.mockRejectedValueOnce(new Error('Fixture offline')).mockImplementationOnce(()=>new Promise(resolve=>{done=resolve}))
   const v=mount(Episodes,{attachTo:document.body,props:{url:'https://fixture.invalid/feed',title:'Feed'},global:{plugins:[createPinia()]}})
   try{
     await flushPromises();const retry=v.get<HTMLButtonElement>('.podcast-retry');retry.element.focus();await retry.trigger('click',{detail:0})
     const back=v.get<HTMLButtonElement>('header button').element;if(mode==='moved')back.focus()
     done(mode==='empty'?[]:[{id:'1',title:'A',url:'https://fixture.invalid/1',published:'',description:''}]);await flushPromises()
     expect(document.activeElement).toBe(mode==='moved'?back:v.get(mode==='episode'?'li button':'[data-empty]').element)
   }finally{v.unmount()}
 }
})
