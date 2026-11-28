import {beforeEach,expect,it,vi} from 'vitest'
import {intelligenceFetch} from '@/features/intelligence/streamFetch'
const state=vi.hoisted(()=>({channel:null as any,call:vi.fn()}))
vi.mock('@tauri-apps/api/core',()=>({Channel:class{onmessage:any;constructor(){state.channel=this}}}))
vi.mock('@/platform/native',()=>({nativeCall:state.call}))
beforeEach(()=>{state.channel=null;state.call.mockReset();state.call.mockReturnValue(new Promise(()=>{}))})
it('resolves headers before completion and delivers split UTF-8 chunks progressively',async()=>{
 const pending=intelligenceFetch('https://fixture.test/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer fixture'},body:'{}'})
 state.channel.onmessage({type:'head',status:200,headers:{'content-type':'text/event-stream'}})
 const response=await pending,reader=response.body!.getReader()
 const bytes=new TextEncoder().encode('你好');state.channel.onmessage({type:'chunk',data:Array.from(bytes.slice(0,2))})
 expect((await reader.read()).value).toEqual(bytes.slice(0,2))
 state.channel.onmessage({type:'chunk',data:Array.from(bytes.slice(2))});expect((await reader.read()).value).toEqual(bytes.slice(2))
 state.channel.onmessage({type:'end'});expect((await reader.read()).done).toBe(true)
})
it('aborts a started response and drops stale chunks',async()=>{
 const abort=new AbortController(),pending=intelligenceFetch('http://localhost:11434/api/chat',{signal:abort.signal})
 state.channel.onmessage({type:'head',status:200,headers:{}});const response=await pending
 abort.abort();await expect(response.text()).rejects.toMatchObject({name:'AbortError'})
 expect(state.call).toHaveBeenCalledWith('intelligence_fetch_cancel',expect.objectContaining({requestId:expect.any(String)}))
 expect(()=>state.channel.onmessage({type:'chunk',data:[1]})).not.toThrow()
})
it('retains provider HTTP errors and propagates network failures',async()=>{
 const pending=intelligenceFetch('https://fixture.test/models');state.channel.onmessage({type:'head',status:401,headers:{}});state.channel.onmessage({type:'chunk',data:Array.from(new TextEncoder().encode('denied'))});state.channel.onmessage({type:'end'});const response=await pending;expect(response.ok).toBe(false);expect(response.status).toBe(401);expect(await response.text()).toBe('denied')
 state.call.mockRejectedValueOnce(Error('offline'));await expect(intelligenceFetch('https://fixture.test/models')).rejects.toThrow('offline')
})
