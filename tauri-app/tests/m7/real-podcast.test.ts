import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import {expect,it,vi} from 'vitest'
vi.mock('@/features/media/nativeHttp',()=>({nativeFetch:vi.fn()}))
import {nativeFetch} from '@/features/media/nativeHttp'
import {parsePodcast} from '@/features/media/podcasts'
import Episodes from '@/features/media/PodcastEpisodes.vue'
import useMusicPlayer from '@/features/media/electron/store/musicplayerstore'
it.runIf(!!process.env.BOXPLAYER_REAL_PODCAST_RSS&&!!process.env.BOXPLAYER_REAL_PODCAST_DOM)('parses a downloaded official RSS and sends its real enclosure to the original player',async()=>{
 const {JSDOM}=await import(/* @vite-ignore */pathToFileURL(process.env.BOXPLAYER_REAL_PODCAST_DOM!).href)
 const previousParser=globalThis.DOMParser;globalThis.DOMParser=new JSDOM().window.DOMParser
 const feed='https://feeds.npr.org/510318/podcast.xml',xml=await readFile(process.env.BOXPLAYER_REAL_PODCAST_RSS!,'utf8')
 const rows=parsePodcast(xml,feed);expect(rows.length).toBeGreaterThan(0);expect(rows[0]!.title.length).toBeGreaterThan(0);expect(new URL(rows[0]!.url).protocol).toBe('https:')
 vi.mocked(nativeFetch).mockResolvedValue(new Response(xml));setActivePinia(createPinia())
 const view=mount(Episodes,{props:{url:feed,title:'Up First from NPR'}})
 try{await flushPromises();expect(view.findAll('li')).toHaveLength(rows.length);await view.get('li button').trigger('click')
 expect(useMusicPlayer().pendingLoad).toMatchObject({user_id:'public',file_id:rows[0]!.id,local_url:rows[0]!.url,parent_file_name:'Up First from NPR'})
 expect(view.emitted('close')).toHaveLength(1)
 }finally{view.unmount();globalThis.DOMParser=previousParser}
})
