import {beforeEach,expect,it,vi} from 'vitest'
import type {AISettings} from '@/features/media/electron/services/ai/types'
const state=vi.hoisted(()=>({snapshot:vi.fn(),replace:vi.fn(),embed:vi.fn()}))
vi.mock('@/features/media/electron/services/reedy/ReedyClient',()=>({reedyClient:{indexSnapshot:state.snapshot,replaceIndex:state.replace}}))
vi.mock('@/features/media/electron/services/ai/providers',()=>({getAIProvider:()=>({getEmbeddingModel:()=>({modelId:'fixture'})})}))
vi.mock('ai',()=>({embedMany:(args:unknown)=>state.embed(args)}))
import {ReedyBackend} from '@/features/media/electron/services/ai/adapters/ReedyBackend'
const settings={provider:'ollama',ollamaEmbeddingModel:'fixture'} as AISettings
const sections=[{index:0,title:'Chapter one',text:'Alice follows the rabbit. '.repeat(30)},{index:1,title:'Later chapter',text:'A different ending arrives. '.repeat(30)}]
beforeEach(()=>{state.snapshot.mockReset().mockResolvedValue({version:'0:4',meta:{indexing_status:'indexed'}});state.replace.mockReset().mockResolvedValue(undefined);state.embed.mockReset().mockImplementation(async({values}:any)=>({embeddings:values.map(()=>[0.5,1])}))})
it('chunks real chapter text and commits metadata, citations and vectors together against the snapshot',async()=>{
 await new ReedyBackend(settings).indexBook('book',sections,settings)
 expect(state.replace).toHaveBeenCalledTimes(1)
 const [meta,chunks,embeddings,version]=state.replace.mock.calls[0]
 expect(meta).toMatchObject({book_hash:'book',indexing_status:'indexed',embedding_dim:2,chunk_count:chunks.length});expect(version).toBe('0:4')
 expect(chunks.length).toBeGreaterThan(2);expect(chunks.map((c:any)=>c.position_index)).toEqual(chunks.map((_:unknown,i:number)=>i));expect(new Set(chunks.map((c:any)=>c.section_index))).toEqual(new Set([0,1]));expect(chunks[0].start_cfi).toBeDefined()
 expect(embeddings).toHaveLength(chunks.length);expect(embeddings[0].embedding).toBeInstanceOf(Float32Array)
})
it('passes cancellation into embedding and never replaces the usable index after abort',async()=>{
 const abort=new AbortController();state.embed.mockImplementation(async({abortSignal,values}:any)=>{expect(abortSignal).toBe(abort.signal);abort.abort();return {embeddings:values.map(()=>[1,0])}})
 await expect(new ReedyBackend(settings).indexBook('book',sections,settings,{signal:abort.signal})).rejects.toMatchObject({name:'AbortError'})
 expect(state.replace).not.toHaveBeenCalled()
})
it('discards all partial vectors when embedding fails and commits a coherent keyword index',async()=>{
 state.embed.mockRejectedValue(Error('fixture transport failure'))
 await new ReedyBackend(settings).indexBook('book',sections,settings)
 const [meta,chunks,embeddings]=state.replace.mock.calls[0];expect(meta.embedding_dim).toBe(0);expect(meta.chunk_count).toBe(chunks.length);expect(embeddings).toEqual([])
})
it('does not swallow a native version conflict or retry over another window’s index',async()=>{
 state.replace.mockRejectedValue({code:'REEDY_INDEX_CONFLICT'})
 await expect(new ReedyBackend(settings).indexBook('book',sections,settings)).rejects.toMatchObject({code:'REEDY_INDEX_CONFLICT'})
 expect(state.replace).toHaveBeenCalledTimes(1)
})
it('atomically clears stale chunks when a new extraction is empty',async()=>{
 await new ReedyBackend(settings).indexBook('book',[],settings)
 expect(state.replace).toHaveBeenCalledWith(expect.objectContaining({indexing_status:'empty_index',chunk_count:0}),[],[],'0:4');expect(state.embed).not.toHaveBeenCalled()
})
