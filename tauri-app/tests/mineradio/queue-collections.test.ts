import {expect,it} from 'vitest'
import {t} from '@/features/media/electron/i18n'
import {mount} from '@vue/test-utils'
import Queue from '@/features/media/electron/layout/music/MusicQueuePanel.vue'
const track={user_id:'local',drive_id:'local',file_id:'sample',file_name:'sample.wav',local_url:'mediafile://localhost/sample.wav'} as any
it('shows the original three tabs, retains favorites and history, and opens owned playlists',async()=>{
 const w=mount(Queue,{props:{visible:true,panelTab:'playlists',playlist:[track],favs:[track],recents:[track],currentKey:'',favKeys:[],filter:'',localPlaylists:[{id:'one',name:'My mix',tracks:[track],createdAt:1,updatedAt:1}]},global:{stubs:{MusicDownloadBadge:true}}})
 expect(w.findAll('.panel-tab').map(b=>b.text())).toEqual([t('music.currentQueue'),t('music.myPlaylists'),t('music.myPodcasts')])
 expect(w.findAll('.pl-card')).toHaveLength(3)
 await w.findAll('.pl-card')[2].trigger('click')
 expect(w.get('.pl-detail-row-title').text()).toBe('sample')
 await w.get('.catalog-song').trigger('click')
 expect(w.emitted('play-collection')?.at(-1)).toEqual([[track],track])
 await w.findAll('.catalog-toolbar button')[0].trigger('click')
 await w.get('[aria-label="新歌单名称"]').setValue('New mix')
 await w.get('form').trigger('submit')
 expect(w.emitted('create-playlist')?.at(-1)).toEqual(['New mix'])
 w.unmount()
})
it('never makes a legacy third-party track playable or changes queue source indices',async()=>{
 const thirdParty={file_id:'123',file_name:'Platform song',platform:'netease'} as any
 const w=mount(Queue,{props:{visible:true,panelTab:'queue',playlist:[thirdParty,track],favs:[],recents:[],currentKey:'',favKeys:[],filter:''},global:{stubs:{MusicDownloadBadge:true}}})
 expect(w.findAll('.music-queue-row')).toHaveLength(1)
 await w.get(`[title="${t('music.removeFromQueue')}"]`).trigger('click')
 expect(w.emitted('remove-queue')).toEqual([[1]])
 w.unmount()
})

it('uses a separate native play button, displays metadata titles, and searches metadata without changing queue indices',async()=>{
 const song={...track,title:'夜曲',artist:'周杰伦',album:'十一月的萧邦',file_name:'F0001.flac'}
 const metadata={file_id:'external',file_name:'Metadata',source:'qq'} as any
 const w=mount(Queue,{props:{visible:true,panelTab:'queue',playlist:[metadata,song],favs:[],recents:[],currentKey:'',favKeys:[],filter:'夜曲'},global:{stubs:{MusicDownloadBadge:true}}})
 expect(w.findAll('.music-queue-row')).toHaveLength(1)
 const button=w.get('.music-queue-play')
 expect(button.element.tagName).toBe('BUTTON');expect(button.attributes('type')).toBe('button')
 expect(button.text()).toContain('夜曲');expect(button.find('button').exists()).toBe(false)
 await button.trigger('click');expect(w.emitted('play')).toEqual([[song]])
 await w.get(`[title="${t('music.removeFromQueue')}"]`).trigger('click')
 expect(w.emitted('remove-queue')).toEqual([[1]]);expect(w.emitted('play')).toHaveLength(1)
 await w.setProps({filter:'周杰伦'});expect(w.findAll('.music-queue-row')).toHaveLength(1)
 await w.setProps({filter:'F0001'});expect(w.findAll('.music-queue-row')).toHaveLength(1)
 w.unmount()
})
