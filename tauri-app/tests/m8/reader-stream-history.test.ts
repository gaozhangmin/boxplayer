import {beforeEach,expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>({messages:[] as any[],stream:vi.fn(),generate:vi.fn()}))
vi.mock('@/features/media/electron/services/ai/storage/aiStore',()=>({aiStore:{deleteMessages:async()=>{state.messages=[]},saveMessagesBatch:async(rows:any[])=>{state.messages=structuredClone(rows)},getMessages:async()=>structuredClone(state.messages)}}))
vi.mock('@ai-sdk/openai',()=>({createOpenAI:()=>({chat:()=>({})})}))
vi.mock('ai',()=>({createGateway:()=>()=>({}),streamText:(args:unknown)=>state.stream(args),generateText:(args:unknown)=>state.generate(args)}))
import {chatStreamCompletion,replaceAIConversationMessages,loadAIConversationMessages} from '@/features/media/electron/utils/bookAI'
const config={providerName:'fixture',modelId:'fixture',endpoint:'https://fixture.invalid',apiKey:'synthetic'}
const request={system:'Fixture',messages:[{role:'user' as const,content:'Fixture question'}]}
beforeEach(()=>{state.messages=[];state.stream.mockReset();state.generate.mockReset()})
it('persists chapter and CFI citations with the answer across history reload',async()=>{
 const messages=[{role:'assistant' as const,content:'An answer',readBound:4,citations:[{cfi:'epubcfi(/2/4/2/1)',chapter:'One',sectionIndex:0,text:'Source excerpt'}]}]
 await replaceAIConversationMessages('book','ask',messages);expect(await loadAIConversationMessages('book','ask')).toEqual(messages)
})
it('cancels the underlying SDK stream without making a fallback generation request',async()=>{
 const controller=new AbortController(),onDone=vi.fn(),onError=vi.fn()
 state.stream.mockImplementation(({abortSignal}:any)=>({textStream:{async *[Symbol.asyncIterator](){controller.abort();expect(abortSignal.aborted).toBe(true);throw new DOMException('cancelled','AbortError')}}}))
 await chatStreamCompletion(config,request,{onToken:vi.fn(),onDone,onError},{signal:controller.signal})
 expect(onDone).not.toHaveBeenCalled();expect(onError).toHaveBeenCalled();expect(state.generate).not.toHaveBeenCalled()
})
it('keeps empty-stream fallback cancellable by the caller',async()=>{
 const controller=new AbortController();state.stream.mockReturnValue({textStream:{async *[Symbol.asyncIterator](){}}});state.generate.mockImplementation(async({abortSignal}:any)=>{expect(abortSignal).toBe(controller.signal);return {text:'Fallback'}})
 const onToken=vi.fn(),onDone=vi.fn();await chatStreamCompletion(config,request,{onToken,onDone,onError:vi.fn()},{signal:controller.signal});expect(onToken).toHaveBeenCalledWith('Fallback');expect(onDone).toHaveBeenCalledOnce()
})
