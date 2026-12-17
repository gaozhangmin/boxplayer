import {readFile} from 'node:fs/promises'
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {useAppStore} from '@/features/media/electron/store'
import PageDocx from '@/features/media/electron/layout/PageDocx.vue'
import PageSheet from '@/features/media/electron/layout/PageSheet.vue'
import PageCode from '@/features/media/electron/layout/PageCode.vue'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(async()=> 'http://127.0.0.1:18479/fixture')}))
let view:ReturnType<typeof mount>|undefined
beforeEach(()=>{setActivePinia(createPinia())})
afterEach(()=>{view?.unmount();view=undefined;vi.unstubAllGlobals();document.body.innerHTML=''})
it('renders the real DOCX fixture through the original document page',async()=>{
 const data=new Uint8Array(await readFile('tests/assets/m7/sample.docx'));vi.stubGlobal('fetch',vi.fn(async()=>new Response(data)))
 const app=useAppStore();app.pageDocx={file_name:'sample.docx',preview_url:'http://127.0.0.1:18479/fixture',user_id:'fixture',drive_id:'fixture',file_id:'sample.docx'} as any
 view=mount(PageDocx,{attachTo:document.body});await vi.waitFor(()=>expect(document.body.textContent).toContain('BoxPlayer M7 DOCX fixture'),{timeout:3000})
})
it('renders spreadsheet cells through the original sheet page',async()=>{
 const data=new Uint8Array(await readFile('tests/assets/m7/sample.xlsx'));vi.stubGlobal('fetch',vi.fn(async()=>new Response(data)))
 useAppStore().pageSheet={file_name:'sample.xlsx',preview_url:'http://127.0.0.1:18479/fixture'} as any
 view=mount(PageSheet);await flushPromises();await vi.waitFor(()=>{expect(view!.text()).toContain('Milestone');expect(view!.text()).toContain('M7')})
})
it('loads bounded native file content through the original code page',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{"milestone":"M7"}')));useAppStore().pageCode={file_name:'sample.json',code_ext:'json',user_id:'fixture',drive_id:'fixture',file_id:'sample.json',file_size:20} as any
 view=mount(PageCode);await flushPromises();expect(view.text()).toContain('"milestone":"M7"')
})

it('explains a corrupt Word file without parser jargon and retries the same file in place',async()=>{
 const bytes=new Uint8Array(await readFile('tests/assets/m7/sample.docx'))
 const read=vi.fn().mockResolvedValueOnce(new Response('not a zip file')).mockResolvedValueOnce(new Response(bytes))
 vi.stubGlobal('fetch',read)
 useAppStore().pageDocx={file_name:'retry.docx',preview_url:'http://127.0.0.1:18479/fixture',user_id:'fixture',drive_id:'fixture',file_id:'retry.docx'} as any
 view=mount(PageDocx,{attachTo:document.body})
 await vi.waitFor(()=>expect(view!.get('[role=alert]').text()).toContain('格式为 .docx'))
 expect(view.text()).not.toContain('central directory')
 await view.get('.document-recovery button').trigger('click')
 await vi.waitFor(()=>expect(view!.text()).toContain('BoxPlayer M7 DOCX fixture'));expect(read).toHaveBeenCalledTimes(2)
})

it('shows recoverable errors on code preview and avoids legacy #xbyhead window chrome across preview views',async()=>{
 const fetchSpy=vi.fn().mockRejectedValueOnce(new Error('网络不可达')).mockResolvedValueOnce(new Response('console.log("ok")'))
 vi.stubGlobal('fetch',fetchSpy)
 useAppStore().pageCode={file_name:'demo.js',code_ext:'js',user_id:'fixture',drive_id:'fixture',file_id:'demo.js',file_size:18} as any
 view=mount(PageCode)
 await vi.waitFor(()=>expect(view!.get('[role=alert]').text()).toContain('网络不可达'))
 expect(view.find('#xbyhead').exists()).toBe(false)
 await view.get('.document-recovery button').trigger('click')
 await vi.waitFor(()=>expect(view!.text()).toContain('console.log("ok")'))
 expect(fetchSpy).toHaveBeenCalledTimes(2)

 for (const rel of [
  'src/features/media/electron/layout/PageCode.vue',
  'src/features/media/electron/layout/PageDocx.vue',
  'src/features/media/electron/layout/PageSheet.vue',
  'src/features/media/electron/layout/PageImage.vue',
 ]) {
  const src = await readFile(rel, 'utf8')
  expect(src).not.toContain('id="xbyhead"')
 }
 const workspaceSrc = await readFile('src/features/media/MediaWorkspace.vue', 'utf8')
 expect(workspaceSrc).toContain('.media-host:not(.embedded)>:deep(.window-bar.mac-bar){padding-left:78px}')
})
