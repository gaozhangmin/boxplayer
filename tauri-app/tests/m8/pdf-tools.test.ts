import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state=vi.hoisted(()=>({call:vi.fn(),document:vi.fn(),destroy:vi.fn(),message:vi.fn()}))
vi.mock('@/platform/native',()=>({nativeCall:(...args:unknown[])=>state.call(...args),isNative:()=>false,asAppError:(error:any)=>({message:error?.message||String(error)})}))
vi.mock('pdfjs-dist',()=>({GlobalWorkerOptions:{},getDocument:(...args:unknown[])=>state.document(...args)}))
vi.mock('@/features/media/electron/utils/message',()=>({default:{error:state.message,warning:state.message,info:state.message,success:state.message}}))
import PdfTools from '@/features/media/electron/rss/pdf/RssPdfTools.vue'
import PdfViewPanel from '@/features/media/electron/rss/pdf/PdfViewPanel.vue'
import {pdfPreviewDocument} from '@/features/intelligence/pdfPreview'
import {convertPdfTools,type PdfToolFile,type PdfToolResult} from '@/features/intelligence/pdfTools'
const file:PdfToolFile={id:'source:["fixture","input.pdf"]',path:'input.pdf',name:'input.pdf',sourceId:'fixture',fileId:'input.pdf',addedAt:1,lastUsedAt:1}
const result=(text='Fixture'):PdfToolResult=>({json:{text},html:'<p>'+text+'</p>',md:'# '+text,text,files:[{name:'input.json',format:'json',size:10,url:'mediafile://localhost/result-'+text}]})
beforeEach(()=>{
 state.call.mockReset().mockImplementation(async(method,args)=>{if(method==='media_prepare')return 'mediafile://localhost/'+args.fileId;if(method==='pdf_tools_convert')return result();if(method==='pdf_tools_choose')return [{id:'11111111-1111-4111-8111-111111111111',name:'Picked.pdf',path:'private-native-path'}];if(method==='pdf_tools_prepare')return 'mediafile://localhost/grant';return null})
 state.destroy.mockReset();state.message.mockReset();state.document.mockReset().mockImplementation(()=>({destroy:state.destroy,promise:Promise.resolve({numPages:1,destroy:state.destroy,getPage:async()=>({getViewport:()=>({width:10,height:10}),render:()=>({promise:Promise.resolve(),cancel:vi.fn()})})})}))
 const saved=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value)});vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({} as any)
})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
it('keeps the original two-panel viewer and displays real native conversion output',async()=>{
 const wrapper=mount(PdfTools,{props:{initialFile:file}});await flushPromises();expect(wrapper.findAllComponents(PdfViewPanel)).toHaveLength(2);expect(state.call).toHaveBeenCalledWith('media_prepare',{sourceId:'fixture',fileId:'input.pdf'});expect(state.call).toHaveBeenCalledWith('pdf_tools_convert',{requestId:expect.any(String),sourceUrl:'mediafile://localhost/input.pdf'});expect(wrapper.findAllComponents(PdfViewPanel)[1].props('resultJson')).toEqual({text:'Fixture'});wrapper.unmount();await flushPromises();expect(state.call).toHaveBeenCalledWith('media_release',{url:'mediafile://localhost/result-Fixture'})
})
it('shows missing-dependency errors without replacing PDF rendering with invented parsed data',async()=>{
 state.call.mockImplementation(async(method)=>{if(method==='media_prepare')return 'mediafile://localhost/input';if(method==='pdf_tools_convert')throw {code:'PDF_TOOLS_MISSING',message:'本机未找到OpenDataLoader PDF'};return null})
 const wrapper=mount(PdfTools,{props:{initialFile:file}});await flushPromises();expect((wrapper.vm as any).status).toContain('未找到');expect(wrapper.findAllComponents(PdfViewPanel)[0].props('pdfDoc')).toBeTruthy();expect(wrapper.findAllComponents(PdfViewPanel)[1].props('resultJson')).toBeNull();wrapper.unmount()
})
it('cancels conversion and releases late output instead of presenting it as success',async()=>{
 let finish!:(value:PdfToolResult)=>void;state.call.mockImplementation(async(method,args)=>{if(method==='media_prepare')return 'mediafile://localhost/'+args.fileId;if(method==='pdf_tools_convert')return new Promise(resolve=>{finish=resolve});return null})
 const wrapper=mount(PdfTools,{props:{initialFile:file}});await flushPromises();expect((wrapper.vm as any).converting).toBe(true);(wrapper.vm as any).cancel();finish(result('late'));await flushPromises();expect(state.call).toHaveBeenCalledWith('pdf_tools_cancel',{requestId:expect.any(String)});expect(state.call).toHaveBeenCalledWith('media_release',{url:'mediafile://localhost/result-late'});expect(wrapper.findAllComponents(PdfViewPanel)[1].props('resultJson')).toBeNull();expect((wrapper.vm as any).status).toContain('取消');wrapper.unmount()
})
it('does not let an older file conversion replace the current file after switching',async()=>{
 let finish!:(value:PdfToolResult)=>void;let calls=0;state.call.mockImplementation(async(method,args)=>{if(method==='media_prepare')return 'mediafile://localhost/'+args.fileId;if(method==='pdf_tools_convert')return ++calls===1?new Promise(resolve=>{finish=resolve}):result('new');return null})
 const wrapper=mount(PdfTools,{props:{initialFile:file}});await flushPromises();await wrapper.setProps({initialFile:{...file,id:'source:["fixture","new.pdf"]',fileId:'new.pdf',name:'new.pdf',path:'new.pdf'}});await flushPromises();finish(result('old'));await flushPromises();expect(wrapper.findAllComponents(PdfViewPanel)[1].props('resultJson')).toEqual({text:'new'});expect(state.call).toHaveBeenCalledWith('media_release',{url:'mediafile://localhost/result-old'});wrapper.unmount()
})
it('persists only opaque grants and revokes a removed grant without deleting its PDF',async()=>{
 const wrapper=mount(PdfTools);await wrapper.get('.pdf-tools-add-btn').trigger('click');await flushPromises();const saved=localStorage.getItem('boxplayer.tauri.pdfTools.files.v1')!;expect(saved).toContain('Picked.pdf');expect(saved).not.toContain('private-native-path');expect(state.call).toHaveBeenCalledWith('pdf_tools_prepare',{grantId:'11111111-1111-4111-8111-111111111111'});await wrapper.get('.pdf-tools-file-remove').trigger('click');await flushPromises();expect(state.call).toHaveBeenCalledWith('pdf_tools_forget',{grantId:'11111111-1111-4111-8111-111111111111'});expect(state.call.mock.calls.some(([method])=>String(method).includes('delete'))).toBe(false);wrapper.unmount()
})
it('puts generated HTML in a scriptless, network-restricted sandbox while keeping the original format tabs',async()=>{
 const html='<script>window.parent.changed=true</script><img src="https://fixture.invalid/tracker"><form action="https://fixture.invalid/post">Data</form>'
 const wrapper=mount(PdfViewPanel,{props:{pdfDoc:null,pdfName:'Fixture',resultJson:null,resultHtml:html,resultMd:'',resultText:'',defaultTab:'html',loading:false}})
 const frame=wrapper.get('iframe');expect(frame.attributes('sandbox')).toBe('');expect(frame.attributes('srcdoc')).toContain("default-src 'none'");expect(frame.attributes('srcdoc')).toContain("form-action 'none'");expect(wrapper.find('script').exists()).toBe(false);expect(wrapper.find('img').exists()).toBe(false);expect(wrapper.text()).toContain('Annot');expect(wrapper.text()).toContain('JSON');wrapper.unmount()
})
it('does not submit already-cancelled conversion requests',async()=>{
 const controller=new AbortController();controller.abort();await expect(convertPdfTools('mediafile://localhost/input',controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(state.call).not.toHaveBeenCalled()
})

it('renders the PDF after conversion loading removes and recreates its canvas',async()=>{
 const render=vi.fn(()=>({promise:Promise.resolve(),cancel:vi.fn()}))
 const doc={numPages:1,getPage:async()=>({getViewport:()=>({width:10,height:10}),render})}
 const wrapper=mount(PdfViewPanel,{props:{pdfDoc:doc,pdfName:'Fixture',resultJson:null,resultHtml:'',resultMd:'',resultText:'',defaultTab:'pdf',loading:true},global:{stubs:{'a-spin':true}}})
 await flushPromises();expect(render).not.toHaveBeenCalled()
 await wrapper.setProps({loading:false});await flushPromises();expect(render).toHaveBeenCalledTimes(1)
 await wrapper.setProps({loading:true});await flushPromises();expect(wrapper.find('canvas').exists()).toBe(false)
 await wrapper.setProps({loading:false});await flushPromises();expect(render).toHaveBeenCalledTimes(2);wrapper.unmount()
})

it('still runs the parser when the PDF preview engine cannot render a valid authorized source',async()=>{
 state.document.mockImplementation(()=>({destroy:state.destroy,promise:Promise.reject(Error('Preview unavailable'))}))
 const wrapper=mount(PdfTools,{props:{initialFile:file}});await flushPromises();expect(state.call).toHaveBeenCalledWith('pdf_tools_convert',expect.objectContaining({sourceUrl:'mediafile://localhost/input.pdf'}));expect(wrapper.findAllComponents(PdfViewPanel)[1].props('resultJson')).toEqual({text:'Fixture'});wrapper.unmount()
})
it('can retry conversion after cancellation using a fresh signal',async()=>{
 let first=true,finish!:(value:PdfToolResult)=>void;state.call.mockImplementation(async(method,args)=>{if(method==='media_prepare')return 'mediafile://localhost/'+args.fileId;if(method==='pdf_tools_convert'){if(first){first=false;return new Promise(resolve=>{finish=resolve})}return result('retry')}return null})
 const wrapper=mount(PdfTools,{props:{initialFile:file}});await flushPromises();(wrapper.vm as any).cancel();finish(result('late'));await flushPromises();await wrapper.get('[title="重新转换"]').trigger('click');await flushPromises();expect(wrapper.findAllComponents(PdfViewPanel)[1].props('resultJson')).toEqual({text:'retry'});wrapper.unmount()
})

it('removes navigation, resource and form markup before placing HTML in the sandbox',()=>{
 const html=pdfPreviewDocument('<META http-equiv="refresh" content="0;url=https://fixture.invalid"><base href="https://fixture.invalid"><img src="https://fixture.invalid/private" srcset="https://fixture.invalid/large 2x" onerror="alert(1)"><a href="&#106;avascript:alert(1)">Link</a><table><tr><td>Cell</td></tr></table><img src="data:image/png;base64,AA==">')
 const template=document.createElement('template');template.innerHTML=html
 expect(template.content.querySelectorAll('meta')).toHaveLength(1);expect(template.content.querySelector('base')).toBeNull();expect(template.content.querySelector('a')?.hasAttribute('href')).toBe(false);expect(template.content.querySelector('td')?.textContent).toBe('Cell');expect(html).not.toContain('fixture.invalid');expect(html).not.toContain('onerror');expect(html).toContain('data:image/png;base64,AA==')
})
