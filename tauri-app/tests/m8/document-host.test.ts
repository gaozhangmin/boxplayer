import {beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state=vi.hoisted(()=>({read:vi.fn(),label:'main',native:false,emit:vi.fn()}))
vi.mock('@/features/intelligence/documentSource',()=>({readDocumentSource:state.read}))
vi.mock('@/platform/native',()=>({isNative:()=>state.native,nativeCall:vi.fn()}))
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({label:state.label})}))
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(),emitTo:state.emit}))
vi.mock('@/features/media/electron/components/DocumentAIModal.vue',()=>({default:{props:['visible','sources','availableSources','mode'],emits:['jump-to-location','update:visible'],template:'<section><p>Original document panel</p><button @click="$emit(\'jump-to-location\',\'document:body\',\'document:fixture:drive:notes:0:\')">Citation</button><button @click="$emit(\'update:visible\',false)">Close</button></section>'}}))
import DocumentAIHost from '@/features/intelligence/DocumentAIHost.vue'
import {openDocumentInsight,toDocumentInsightSource} from '@/features/media/electron/services/documents/insight'
import {renderMarkdown} from '@/features/media/electron/layout/aisearch/markdown'
const source={userId:'fixture',file:{file_id:'notes',drive_id:'drive',name:'notes.txt',size:0}}
beforeEach(()=>{sessionStorage.clear();state.native=false;state.label='main';state.emit.mockReset().mockResolvedValue(undefined);state.read.mockReset()})
it('mounts the document panel from the existing file/search event and opens cited original text',async()=>{
 state.read.mockResolvedValue(new TextEncoder().encode('Original fixture passage').buffer)
 const wrapper=mount(DocumentAIHost);openDocumentInsight({sources:[source]});await flushPromises()
 expect(wrapper.text()).toContain('Original document panel');await wrapper.findAll('button').find(button=>button.text()==='Citation')!.trigger('click');await flushPromises()
 expect(state.read).toHaveBeenCalledWith('fixture','notes',expect.any(AbortSignal));expect(wrapper.get('#document-original-selected').text()).toContain('Original fixture passage')
 await wrapper.findAll('button').find(button=>button.text()==='Close')!.trigger('click');await flushPromises();expect(wrapper.find('[role="dialog"]').exists()).toBe(false);wrapper.unmount()
})
it('aborts a pending original-text read on close and discards late results',async()=>{
 let complete!:(data:ArrayBuffer)=>void;state.read.mockImplementation(()=>new Promise(resolve=>{complete=resolve}))
 const wrapper=mount(DocumentAIHost);openDocumentInsight({sources:[source]});await flushPromises();await wrapper.findAll('button').find(button=>button.text()==='Citation')!.trigger('click')
 const signal=state.read.mock.calls[0][2];await wrapper.findAll('button').find(button=>button.text()==='Close')!.trigger('click');expect(signal.aborted).toBe(true);complete(new ArrayBuffer(0));await flushPromises();expect(wrapper.text()).not.toContain('正在打开原文');wrapper.unmount()
})
it('normalizes local file identities and renders model output without executable markup',()=>{
 const local=toDocumentInsightSource({file_id:'["folder","notes.txt"]',path:'["folder","notes.txt"]',name:'notes.txt',user_id:'local'},'local');expect(local).toMatchObject({userId:'folder',file:{file_id:'notes.txt',drive_id:'folder'}})
 const html=renderMarkdown('<img src=x onerror=alert(1)>\n\n[run](javascript:alert(1))\n\n```html\n<script>alert(1)</script>\n```')
 expect(html).not.toContain('<img');expect(html).not.toContain('<script');expect(html).not.toContain('href="javascript:');expect(html).toContain('&lt;script&gt;')
})

it('routes source-window document metadata to the main host and strips remote credentials',()=>{
 state.native=true;state.label='sources'
 openDocumentInsight({sources:[{...source,file:{...source.file,url:'https://fixture.invalid/?token=synthetic',headers:{Authorization:'synthetic'},access_token:'synthetic'}}]})
 expect(state.emit).toHaveBeenCalledWith('main','intelligence:open-document',expect.any(Object))
 const payload=JSON.stringify(state.emit.mock.calls[0][2]);expect(payload).not.toContain('synthetic');expect(payload).toContain('notes.txt');expect(sessionStorage.getItem('boxplayer:pending-document-ai')).toBeNull()
})
