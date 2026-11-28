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
