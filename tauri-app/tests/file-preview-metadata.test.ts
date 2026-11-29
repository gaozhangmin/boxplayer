import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import LocalCard from '@/features/files/electron/LocalMediaFileCard.vue'
import RemoteCard from '@/features/files/electron/FileBrowserCard.vue'
import {nativeCall} from '@/platform/native'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
const image='data:image/png;base64,cHJldmlldw=='
beforeEach(()=>{vi.clearAllMocks();vi.stubGlobal('IntersectionObserver',class{constructor(private cb:Function){}observe(){this.cb([{isIntersecting:true}])}disconnect(){}})})
afterEach(()=>vi.unstubAllGlobals())
it('shows real duration, 4K and DV in portrait list without replacing a scraped poster',async()=>{
 vi.mocked(nativeCall).mockResolvedValue({thumbnail:image,duration:29,width:3840,height:2160,hdr:true,dolbyVision:true})
 const card=mount(LocalCard,{props:{name:'neutral-name.mp4',path:JSON.stringify(['local','neutral-name.mp4']),mode:'list',portraitList:true,thumbnail:'data:image/png;base64,cG9zdGVy'},global:{stubs:{WatchedIndicator:true,MediaPosterPlaceholder:true}}});await flushPromises()
 expect(nativeCall).toHaveBeenCalledWith('local_video_preview',{sourceId:'local',relativePath:'neutral-name.mp4'})
 expect(card.text()).toContain('4K');expect(card.text()).toContain('DV');expect(card.text()).not.toContain('HDR')
 expect(card.text()).toMatch(/1/);expect(card.get('img').attributes('src')).toContain('cG9zdGVy');card.unmount()
})
it('does not infer HDR or DV from an SDR filename',async()=>{
 vi.mocked(nativeCall).mockResolvedValue({thumbnail:image,duration:60,width:1920,height:1080,hdr:false,dolbyVision:false})
 const card=mount(LocalCard,{props:{name:'4K HDR DV.mp4',path:JSON.stringify(['local','misleading.mp4']),mode:'list',portraitList:true},global:{stubs:{WatchedIndicator:true,MediaPosterPlaceholder:true}}});await flushPromises()
 expect(card.find('.video-range-badge').exists()).toBe(false);expect(card.find('.local-file-info small').text()).toContain('1080p');card.unmount()
})
it('loads a document thumbnail through native account artwork, never directly from its CDN URL',async()=>{
 vi.mocked(nativeCall).mockResolvedValue(image)
 const card=mount(RemoteCard,{props:{name:'Document.pdf',directory:false,sourceId:'google',fileId:'document',thumbnail:'https://lh3.googleusercontent.com/document',mode:'list'}});await flushPromises()
 expect(nativeCall).toHaveBeenCalledWith('source_artwork',{sourceId:'google',fileId:'document',thumbnail:'https://lh3.googleusercontent.com/document'})
 expect(card.get('img').attributes('src')).toBe(image);card.unmount()
})
it('falls back to account-scoped remote video extraction when artwork is absent',async()=>{
 vi.mocked(nativeCall).mockRejectedValueOnce(new Error('No provider artwork')).mockResolvedValueOnce(image)
 const card=mount(RemoteCard,{props:{name:'Video.mp4',directory:false,sourceId:'dropbox',fileId:'video',video:true}});await flushPromises()
 expect(nativeCall).toHaveBeenLastCalledWith('source_thumbnail',{sourceId:'dropbox',fileId:'video',local:false});expect(card.get('img').attributes('src')).toBe(image);card.unmount()
})

it('preserves probed tags when no frame can be extracted', async () => {
 const path = JSON.stringify(['local', 'sample.wmv'])
 vi.mocked(nativeCall).mockResolvedValue({ thumbnail: '', duration: 64, width: 7680, height: 4320, hdr: true })
 const card = mount(LocalCard, { props: { name: 'sample.wmv', path, mode: 'list', video: true } })
 try {
  await flushPromises()
  expect(nativeCall).toHaveBeenCalledWith('local_video_preview', { sourceId: 'local', relativePath: 'sample.wmv' })
  expect(card.find('img').exists()).toBe(false)
  expect(card.text()).toContain('8K')
  expect(card.get('.video-range-badge').text()).toBe('HDR')
 } finally {
  card.unmount()
 }
})

it('shows the extracted image in grid view if the poster cannot be loaded', async () => {
 vi.mocked(nativeCall).mockResolvedValue({ thumbnail: image, duration: 20, width: 1920, height: 1080 })
 const card = mount(LocalCard, { props: { name: 'grid.mp4', path: JSON.stringify(['local', 'grid.mp4']), mode: 'grid', thumbnail: 'data:image/png;base64,cG9zdGVy' } })
 try {
  await flushPromises()
  await card.get('img').trigger('error')
  expect(card.get('img').attributes('src')).toBe(image)
 } finally {
  card.unmount()
 }
})
