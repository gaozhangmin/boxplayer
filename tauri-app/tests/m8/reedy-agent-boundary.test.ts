import {beforeEach,expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>({meta:vi.fn(),search:vi.fn(),run:vi.fn(),embed:vi.fn(),memories:vi.fn(),metric:vi.fn(),skills:vi.fn(),write:vi.fn(),result:undefined as any}))
vi.mock('@/features/media/electron/services/reedy/ReedyClient',()=>({reedyClient:{getMeta:state.meta,search:state.search,searchMemories:state.memories,recordMetric:state.metric,listSkills:state.skills,writeMemory:state.write}}))
vi.mock('@/features/media/electron/services/agent',()=>({runBoxPlayerAgent:(args:unknown)=>state.run(args)}))
vi.mock('ai',()=>({embed:(args:unknown)=>state.embed(args)}))
import {runReedyStream} from '@/features/media/electron/services/reedy/ReedyAgent'
const callbacks=()=>({onToken:vi.fn(),onDone:vi.fn(),onError:vi.fn(),onCitation:vi.fn()})
const config={model:{providerName:'fixture',endpoint:'https://fixture.invalid',apiKey:'fixture',modelId:'fixture'},system:'Fixture',messages:[],prompt:'What does Alice see?',bookHash:'book',spoilerProtection:true,spoilerBound:7}
beforeEach(()=>{state.meta.mockReset().mockResolvedValue({embedding_dim:0});state.search.mockReset().mockResolvedValue([{chunk:{start_cfi:'epubcfi(/2/4/1:2)',chapter_title:'Read chapter',text:'Alice & <rabbit>',section_index:1}}]);state.run.mockReset().mockImplementation(async({tools}:any)=>{state.result=await tools.lookupPassage.execute({query:'Alice',topK:5})});state.embed.mockReset();state.memories.mockReset().mockResolvedValue([]);state.metric.mockReset().mockResolvedValue(undefined);state.skills.mockReset().mockResolvedValue([]);state.write.mockReset().mockResolvedValue({})})
it('passes a trusted reading bound and emits navigable citation metadata with escaped data',async()=>{
 const cb=callbacks();await runReedyStream(config,cb)
 expect(state.search).toHaveBeenCalledWith('book',expect.any(Float32Array),'Alice',5,7)
 expect(cb.onCitation).toHaveBeenCalledWith('epubcfi(/2/4/1:2)','Read chapter','Alice & <rabbit>',1);expect(state.result.passages).toContain('Alice &amp; &lt;rabbit&gt;');expect(cb.onDone).toHaveBeenCalledOnce()
})
it('does not run an unrestricted search when the reading boundary is unknown',async()=>{
 const cb=callbacks();await runReedyStream({...config,spoilerBound:null},cb);expect(state.search).not.toHaveBeenCalled();expect(state.run).not.toHaveBeenCalled();expect(cb.onError).toHaveBeenCalledWith(expect.stringContaining('已读段落'))
 await runReedyStream({...config,spoilerProtection:false},callbacks());expect(state.search).toHaveBeenCalledWith('book',expect.any(Float32Array),'Alice',5,undefined)
})
it('retains the bound in keyword fallback after embedding failure',async()=>{
 state.meta.mockResolvedValue({embedding_dim:2});state.embed.mockRejectedValue(Error('fixture unavailable'))
 await runReedyStream({...config,embeddingModel:{} as any},callbacks());expect(state.search).toHaveBeenCalledWith('book',expect.any(Float32Array),'Alice',5,7)
})
it('discards a late retrieval after cancellation and never reports success or citations',async()=>{
 const controller=new AbortController(),cb=callbacks();state.search.mockImplementation(async()=>{controller.abort();return [{chunk:{text:'future'}}]})
 await runReedyStream({...config,signal:controller.signal},cb);expect(cb.onCitation).not.toHaveBeenCalled();expect(cb.onDone).not.toHaveBeenCalled();expect(cb.onError).toHaveBeenCalled()
})
it('applies a native skill, wraps memory as untrusted data, constrains citations and records content-free metrics',async()=>{
 state.skills.mockResolvedValue([{id:'quote',enabled:true,instructions:'Original quote instructions',tool_allowlist:['lookupPassage','getSelection','addCitation']}])
 state.memories.mockImplementation(async(scope)=>scope==='book'?[{key:'read-memory',summary:'Only read material',source_message_id:'reedy-read-bound:3'}]:[])
 state.run.mockImplementation(async(args)=>{
  expect(args.systemPrompt).toContain('Original quote instructions');expect(args.systemPrompt).not.toContain('Only read material');expect(args.untrustedContext.memories[0].summary).toBe('Only read material');expect(await args.tools.getSelection.execute({})).toBe('Selected text')
  await expect(args.tools.addCitation.execute({cfi:'fabricated'})).rejects.toThrow('已检索')
  await args.tools.lookupPassage.execute({query:'Alice',topK:5});await args.tools.addCitation.execute({cfi:'epubcfi(/2/4/1:2)'})
  args.onEvent({type:'tool_start'});args.onEvent({type:'text_delta',text:'Grounded answer'});args.onEvent({type:'usage',usage:{inputTokens:2,outputTokens:1}})
 })
 const cb=callbacks();await runReedyStream({...config,skillId:'quote',selection:'Selected text'},cb);expect(cb.onToken).toHaveBeenCalledWith('Grounded answer');expect(cb.onDone).toHaveBeenCalledOnce()
 const metric=state.metric.mock.calls.at(-1)![0];expect(metric.event).toBe('agent_turn_complete');expect(JSON.parse(metric.payload)).toMatchObject({toolCalls:1,citations:1,skillId:'quote',usage:{inputTokens:2,outputTokens:1}});expect(metric.payload).not.toContain('Grounded answer');expect(metric.payload).not.toContain('Selected text')
})
it('does not stream an answer based only on position metadata or fabricate success when no passage was found',async()=>{
 state.run.mockImplementation(async(args)=>{args.onEvent({type:'text_delta',text:'Ungrounded answer'})})
 const cb=callbacks();await runReedyStream(config,cb);expect(cb.onToken).not.toHaveBeenCalled();expect(cb.onDone).not.toHaveBeenCalled();expect(cb.onError).toHaveBeenCalledWith(expect.stringContaining('匹配段落'));expect(state.metric.mock.calls.at(-1)![0].event).toBe('agent_turn_error')
})
