import {beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia} from 'pinia'
import Directory from '@/features/files/TauriDirectoryController.vue'
import MediaPanRight from '@/features/files/electron/MediaPanRight.vue'
import {useFileSourcesStore} from '@/stores/fileSources'
import {useVideoCatalog} from '@/features/library/catalog'
import {t} from '@/features/files/electron/i18n'
const state=vi.hoisted(()=>({open:vi.fn(),pdf:vi.fn()}))
vi.mock('@/features/media/electron/services/documents/insight',async original=>({...await original<typeof import('@/features/media/electron/services/documents/insight')>(),openDocumentInsight:state.open}))
vi.mock('@/features/intelligence/pdfTools',()=>({openPdfTools:state.pdf}))
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),isNative:()=>false,localList:vi.fn(async()=>({sourceId:'fixture',relativePath:'',parentPath:null,entries:[{id:'note',relativePath:'notes.pdf',name:'notes.pdf',isDirectory:false,size:10,modified:1,playable:false},{id:'clip',relativePath:'clip.mp4',name:'clip.mp4',isDirectory:false,size:20,modified:1,playable:true}]}))}))
beforeEach(()=>{state.open.mockReset();state.pdf.mockReset();vi.stubGlobal('IntersectionObserver',class{observe(){}disconnect(){}})})
it('opens document analysis from the actual local file-card menu without creating catalog video records',async()=>{
 const pinia=createPinia(),sources=useFileSourcesStore(pinia),catalog=useVideoCatalog(pinia)
 sources.replaceSnapshot({localFolders:[{id:'fixture',name:'Fixture'}],drives:[],mediaServers:[],hasDirectURLs:false})
 const before=JSON.stringify(catalog.data)
 const wrapper=mount(Directory,{props:{source:{id:'fixture',sourceId:'fixture',kind:'localFolder',title:'Fixture',icon:'folder'} as any},global:{plugins:[pinia]},attachTo:document.body});await flushPromises()
 const card=wrapper.get('[aria-label="notes.pdf"]');await card.trigger('contextmenu',{clientX:10,clientY:10});await flushPromises()
 const button=[...document.querySelectorAll('.file-browser-context-menu button')].find(button=>button.textContent?.includes(t('file.analyzeWithAi')))!;expect(button).toBeTruthy();(button as HTMLElement).click();await flushPromises()
 expect(state.open).toHaveBeenCalledOnce();expect(state.open.mock.calls[0][0]).toMatchObject({sources:[{userId:'fixture',file:{file_id:'notes.pdf',user_id:'fixture',drive_id:'fixture'}}]});expect(JSON.stringify(catalog.data)).toBe(before);wrapper.unmount()
})
it('offers document analysis only for supported documents and forwards remote identities unchanged',async()=>{
 const file={file_id:'opaque:file',drive_id:'account',name:'Report.docx',isDir:false,category:'',size:10}
 const wrapper=mount(MediaPanRight,{props:{files:[file],media:new Map(),posters:new Map(),selected:[],favoriteIds:[]},attachTo:document.body})
 await wrapper.get('[aria-label="Report.docx"]').trigger('contextmenu',{clientX:10,clientY:10});await flushPromises()
 const button=[...document.querySelectorAll('.file-browser-context-menu button')].find(button=>button.textContent?.includes(t('file.analyzeWithAi')))!;(button as HTMLElement).click();await flushPromises();expect(wrapper.emitted('fileAction')).toEqual([['document-ai',file]])
 await wrapper.setProps({files:[{...file,name:'clip.mp4'}]});await wrapper.get('[aria-label="clip.mp4"]').trigger('contextmenu',{clientX:10,clientY:10});await flushPromises();expect(document.querySelector('.file-browser-context-menu')?.textContent).not.toContain(t('file.analyzeWithAi'));wrapper.unmount()
})

it('routes the native PDF tools menu without granting Pro access or writing video metadata',async()=>{
 const pinia=createPinia(),sources=useFileSourcesStore(pinia),catalog=useVideoCatalog(pinia);sources.replaceSnapshot({localFolders:[{id:'fixture',name:'Fixture'}],drives:[],mediaServers:[],hasDirectURLs:false});const before=JSON.stringify(catalog.data)
 const wrapper=mount(Directory,{props:{source:{id:'fixture',sourceId:'fixture',kind:'localFolder',title:'Fixture',icon:'folder'} as any},global:{plugins:[pinia]},attachTo:document.body});await flushPromises();await wrapper.get('[aria-label="notes.pdf"]').trigger('contextmenu',{clientX:10,clientY:10});await flushPromises()
 const button=[...document.querySelectorAll('.file-browser-context-menu button')].find(button=>button.textContent?.includes('OpenDataLoader'))!;expect(button).toBeTruthy();(button as HTMLElement).click();await flushPromises();expect(state.pdf).toHaveBeenCalledWith(expect.objectContaining({userId:'fixture',file:expect.objectContaining({file_id:'notes.pdf'})}));expect(state.open).not.toHaveBeenCalled();expect(JSON.stringify(catalog.data)).toBe(before);wrapper.unmount()
})
