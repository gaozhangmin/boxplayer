import {expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>({call:vi.fn()}))
vi.mock('@/platform/native',()=>({nativeCall:(...args:any[])=>state.call(...args)}))
import {probeProvider} from '@/features/intelligence/cc-switch/probe'
const provider={id:'fixture',name:'Fixture',baseUrl:'https://api.invalid',apiKey:'fixture-key',modelId:'fixture-model',embeddingModelId:'',apiFormat:'openai_chat'}
it('does not send an already cancelled draft and discards a late native result after cancellation',async()=>{
 state.call.mockReset();const aborted=new AbortController();aborted.abort()
 await expect(probeProvider(provider,'models',aborted.signal)).rejects.toMatchObject({name:'AbortError'});expect(state.call).not.toHaveBeenCalled()
 let reply!:(value:any)=>void;state.call.mockImplementation((command:string)=>command==='intelligence_probe'?new Promise(resolve=>{reply=resolve}):Promise.resolve())
 const controller=new AbortController(),pending=probeProvider(provider,'models',controller.signal)
 controller.abort();expect(state.call).toHaveBeenCalledWith('intelligence_fetch_cancel',{requestId:expect.any(String)})
 reply([{id:'late'}]);await expect(pending).rejects.toMatchObject({name:'AbortError'})
})
