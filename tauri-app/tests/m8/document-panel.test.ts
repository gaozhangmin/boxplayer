import {beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state=vi.hoisted(()=>({read:vi.fn(),index:vi.fn(),meta:vi.fn(),pro:true}))
vi.mock('@/features/intelligence/documentSource',()=>({readDocumentSource:state.read,listDocumentFolder:vi.fn()}))
vi.mock('@/features/media/electron/utils/bookAI',()=>({createBookAISettings:()=>({provider:'fixture'}),getAIConfig:()=>({providerName:'fixture',apiKey:'fixture',modelId:'fixture',endpoint:'https://fixture.invalid'}),migrateSoleSavedBYOKAsDefault:vi.fn()}))
vi.mock('@/features/media/electron/services/ai/providers',()=>({getAIProvider:()=>({getEmbeddingModel:()=>undefined})}))
vi.mock('@/features/media/electron/services/documents',()=>({MAX_DOCUMENT_BYTES:200*1024*1024,indexDocumentLocally:state.index,askIndexedDocuments:vi.fn(),buildPdfReadingUnits:vi.fn(),indexParsedDocument:vi.fn(),readIndexedPdfUnit:vi.fn()}))
vi.mock('@/features/media/electron/services/ai/embeddingPolicy',()=>({canUseSemanticEmbeddings:()=>false}))
vi.mock('@/features/media/electron/services/reedy/ReedyClient',()=>({reedyClient:{getMeta:state.meta}}))
vi.mock('@/features/media/electron/utils/usageLimit',()=>({isPro:()=>state.pro}))
vi.mock('@/features/media/electron/setting/LimitReachedModal.vue',()=>({default:{props:['visible'],template:'<div v-if="visible">Original Pro gate</div>'}}))
import DocumentAIModal from '@/features/media/electron/components/DocumentAIModal.vue'
const source={userId:'fixture',file:{file_id:'notes',drive_id:'drive',name:'notes.txt',size:10}}
beforeEach(()=>{state.pro=true;state.read.mockReset().mockResolvedValue(new TextEncoder().encode('Fixture original').buffer);state.index.mockReset().mockResolvedValue({chunks:1});state.meta.mockReset().mockResolvedValue(null)})
it('indexes original content with a content-bound source ID and retains native index data when closed',async()=>{
 const wrapper=mount(DocumentAIModal,{props:{visible:true,sources:[source],mode:'workspace'}});await flushPromises();await vi.waitFor(()=>expect(state.index).toHaveBeenCalledOnce());expect(state.index.mock.calls[0][0].sourceId).toMatch(/^document:fixture:drive:notes:10::sha256:[a-f0-9]{64}$/)
 await wrapper.get('[title="关闭文档 AI"]').trigger('click');expect(wrapper.emitted('update:visible')?.at(-1)).toEqual([false]);expect(state.index.mock.calls[0][0].signal.aborted).toBe(true);wrapper.unmount()
})
it('aborts reading on source/session close and does not index a late response',async()=>{
 let complete!:(data:ArrayBuffer)=>void;state.read.mockImplementation(()=>new Promise(resolve=>{complete=resolve}))
 const wrapper=mount(DocumentAIModal,{props:{visible:true,sources:[source]}});await flushPromises();const signal=state.read.mock.calls[0][2]
 await wrapper.setProps({visible:false});expect(signal.aborted).toBe(true);complete(new TextEncoder().encode('Late').buffer);await flushPromises();expect(state.index).not.toHaveBeenCalled();wrapper.unmount()
})
it('keeps the original Pro boundary before reading or indexing user files',async()=>{
 state.pro=false;const wrapper=mount(DocumentAIModal,{props:{visible:true,sources:[source]}});await flushPromises();expect(wrapper.text()).toContain('Original Pro gate');expect(state.read).not.toHaveBeenCalled();expect(state.index).not.toHaveBeenCalled();wrapper.unmount()
})
