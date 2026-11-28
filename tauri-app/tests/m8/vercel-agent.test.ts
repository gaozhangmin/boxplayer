import {beforeEach,expect,it,vi} from 'vitest'
import {z} from 'zod'
const state=vi.hoisted(()=>({fetch:vi.fn(),config:{} as Record<string,unknown>}))
vi.mock('@/features/intelligence/streamFetch',()=>({intelligenceFetch:(...args:unknown[])=>state.fetch(...args)}))
vi.mock('@/features/intelligence/secureConfig',()=>({readSecureAIConfig:()=>state.config}))
import {runBoxPlayerAgent} from '@/features/media/electron/services/agent/session'
import {createPiModel} from '@/features/media/electron/services/agent/model'
import {streamVercelAgent} from '@/features/media/electron/services/agent/vercelStream'
const usage={inputTokens:{total:4,noCache:3,cacheRead:1,cacheWrite:0},outputTokens:{total:2,text:2,reasoning:0}}
function response(parts:unknown[]){return new Response(parts.map(part=>'data: '+JSON.stringify(part)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})}
const start={type:'stream-start',warnings:[]}
const finish=(reason='stop')=>({type:'finish',finishReason:{unified:reason,raw:reason},usage})
const model={providerName:'ai-gateway',endpoint:'',apiKey:'',modelId:'fixture/model'}
beforeEach(()=>{state.fetch.mockReset();state.config={}})
it.each(['ai-gateway','cc-switch:fixture'])('runs real Pi tool execution and sends results back through V3 SDK for %s',async(providerName)=>{
 state.config={'cc-switch:providers':[{id:'fixture',apiFormat:'vercel_gateway'}]}
 const calls:any[]=[];const execute=vi.fn().mockResolvedValue({passage:'Read fixture text'});const onEvent=vi.fn()
 state.fetch.mockImplementation(async(url,init)=>{
  const body=JSON.parse(init.body);calls.push({url,headers:new Headers(init.headers),body})
  return calls.length===1?response([start,{type:'tool-call',toolCallId:'lookup-1',toolName:'lookup',input:JSON.stringify({query:'fixture'})},finish('tool-calls')]):response([start,{type:'text-start',id:'answer'},{type:'text-delta',id:'answer',delta:'Grounded fixture answer'},{type:'text-end',id:'answer'},finish()])
 })
 await runBoxPlayerAgent({surface:'reader',model:{...model,providerName},systemPrompt:'Fixture system',prompt:'Find fixture',requireToolCall:true,tools:{lookup:{description:'Lookup',inputSchema:z.object({query:z.string()}),permission:'read',execute}},onEvent})
 expect(execute).toHaveBeenCalledOnce();expect(execute.mock.calls[0][0]).toEqual({query:'fixture'});expect(calls).toHaveLength(2)
 expect(calls[0].url).toBe('https://boxplayer-ai.local/gateway/v3/ai/language-model');expect(calls[0].headers.get('ai-language-model-id')).toBe('fixture/model');expect(calls[0].body.toolChoice).toEqual({type:'required'});expect(calls[1].body.toolChoice).toEqual({type:'auto'})
 expect(JSON.stringify(calls[1].body.prompt)).toContain('Read fixture text');expect(calls[0].body.messages).toBeUndefined()
 expect(onEvent).toHaveBeenCalledWith({type:'text_delta',text:'Grounded fixture answer'});expect(onEvent).toHaveBeenCalledWith({type:'usage',usage:expect.objectContaining({inputTokens:3,outputTokens:2,totalTokens:6})})
})
it('retains terminal tool exposure policies across the SDK bridge',async()=>{
 const requests:any[]=[]
 state.fetch.mockImplementation(async(_url,init)=>{const body=JSON.parse(init.body);requests.push(body);return requests.length===1?response([start,{type:'tool-call',toolCallId:'observe',toolName:'lookup',input:'{}'},finish('tool-calls')]):response([start,finish()])})
 await runBoxPlayerAgent({surface:'reader',model,systemPrompt:'Fixture',prompt:'Fixture',terminalToolsAfterObservation:{observationTools:['lookup'],terminalTools:['conclude']},tools:Object.fromEntries(['lookup','conclude'].map(name=>[name,{description:name,inputSchema:z.object({}),permission:'read' as const,execute:async()=>({ok:true})}]))})
 expect(requests[0].tools.map((item:any)=>item.name)).toEqual(['lookup','conclude']);expect(requests[1].tools.map((item:any)=>item.name)).toEqual(['conclude'])
})
it('propagates gateway failures through the real Agent instead of returning an empty success',async()=>{
 state.fetch.mockResolvedValue(new Response('fixture denied',{status:401}))
 await expect(runBoxPlayerAgent({surface:'reader',model,systemPrompt:'Fixture',prompt:'Fixture'})).rejects.toThrow()
})
it('terminates cancellation and truncated streams with errors',async()=>{
 const controller=new AbortController();controller.abort()
 const aborted=await (await streamVercelAgent(createPiModel(model),{messages:[]},{signal:controller.signal})).result();expect(aborted.stopReason).toBe('aborted');expect(state.fetch).not.toHaveBeenCalled()
 state.fetch.mockResolvedValue(response([start,{type:'text-start',id:'text'},{type:'text-delta',id:'text',delta:'partial'}]))
 const truncated=await (await streamVercelAgent(createPiModel(model),{messages:[{role:'user',content:'Fixture',timestamp:0}]})).result();expect(truncated.stopReason).toBe('error')
})
it('aborts an in-flight SDK response after partial text without reporting completion',async()=>{
 const controller=new AbortController()
 state.fetch.mockImplementation(async(_url,init)=>new Response(new ReadableStream({start(stream){
  stream.enqueue(new TextEncoder().encode([start,{type:'text-start',id:'text'},{type:'text-delta',id:'text',delta:'partial'}].map(part=>'data: '+JSON.stringify(part)+'\n\n').join('')))
  init.signal.addEventListener('abort',()=>stream.error(new DOMException('Cancelled','AbortError')),{once:true})
 }}),{headers:{'content-type':'text/event-stream'}}))
 const stream=await streamVercelAgent(createPiModel(model),{messages:[{role:'user',content:'Fixture',timestamp:0}]},{signal:controller.signal})
 const events:string[]=[]
 for await(const event of stream){events.push(event.type);if(event.type==='text_delta')controller.abort()}
 expect(events).toContain('text_delta');expect(events).not.toContain('done');expect((await stream.result()).stopReason).toBe('aborted')
})
it('keeps write tool approval inside Pi and never executes a rejected action',async()=>{
 let count=0;const execute=vi.fn();const requestApproval=vi.fn().mockResolvedValue(false)
 state.fetch.mockImplementation(async()=>++count===1?response([start,{type:'tool-call',toolCallId:'write',toolName:'save',input:'{}'},finish('tool-calls')]):response([start,finish()]))
 await runBoxPlayerAgent({surface:'ai_search',model,systemPrompt:'Fixture',prompt:'Fixture',requestApproval,tools:{save:{description:'Save',inputSchema:z.object({}),permission:'write',execute}}})
 expect(requestApproval).toHaveBeenCalledOnce();expect(execute).not.toHaveBeenCalled();expect(count).toBe(2)
})
