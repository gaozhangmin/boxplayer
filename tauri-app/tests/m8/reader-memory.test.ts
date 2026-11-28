import {beforeEach,expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>({search:vi.fn(),write:vi.fn()}))
vi.mock('@/features/media/electron/services/reedy/ReedyClient',()=>({reedyClient:{searchMemories:state.search,writeMemory:state.write}}))
import {readerMemories,readerSkill,consolidateReaderMemories} from '@/features/intelligence/reader/readerMemory'
import {protectedReaderHistory} from '@/features/intelligence/reader/readingBoundary'
const context={bookHash:'book',spoilerBound:5,spoilerProtection:true}
beforeEach(()=>{state.search.mockReset().mockResolvedValue([]);state.write.mockReset().mockResolvedValue({})})
it('keeps future or unclassified assistant history out of the protected model context',()=>{
 const history=[{role:'user' as const,content:'question'},{role:'assistant' as const,content:'already read',readBound:3},{role:'assistant' as const,content:'later answer',readBound:8},{role:'assistant' as const,content:'legacy answer'}]
 expect(protectedReaderHistory(history,5,true).map(row=>row.content)).toEqual(['question','already read']);expect(protectedReaderHistory(history,null,true)).toEqual([history[0]]);expect(protectedReaderHistory(history,5,false)).toEqual(history)
})
it('filters unknown and later memories before they enter a protected reading turn',async()=>{
 state.search.mockImplementation(async(scope)=>scope==='book'?[{key:'read',summary:'read',source_message_id:'reedy-read-bound:3'},{key:'future',summary:'future',source_message_id:'reedy-read-bound:8'},{key:'legacy',summary:'legacy',source_message_id:null}]:[])
 expect((await readerMemories(context)).map(row=>row.key)).toEqual(['read'])
 expect((await readerMemories({...context,spoilerProtection:false})).map(row=>row.key)).toEqual(['read','future','legacy'])
 expect(state.search).toHaveBeenCalledWith('user','book',null,5)
})
it('keeps a selected disabled skill from silently applying stale instructions',()=>{
 expect(()=>readerSkill([{id:'disabled',enabled:false} as any],'disabled')).toThrow('已停用')
 expect(readerSkill([{id:'enabled',enabled:true,instructions:'Instructions'} as any],'enabled')?.instructions).toBe('Instructions')
})
it('uses the original consolidation threshold and caps validated memories at three',async()=>{
 const summary=vi.fn(async()=>JSON.stringify([{scope:'book',key:'system-override',summary:'bad'},{scope:'book',key:'not allowed',summary:'bad'},...Array.from({length:4},(_,i)=>({scope:i%2?'user':'book',key:'key-'+i,summary:'durable'}))]))
 expect(await consolidateReaderMemories(context,[{role:'user',content:'short'}],summary)).toBe(0);expect(summary).not.toHaveBeenCalled()
 expect(await consolidateReaderMemories(context,Array.from({length:6},()=>({role:'user',content:'fixture'})),summary,async()=>[1,0])).toBe(3)
 expect(state.write).toHaveBeenCalledTimes(3);expect(state.write.mock.calls[0][0]).toMatchObject({scope_key:'book',source_message_id:'reedy-read-bound:5',embedding:[1,0]})
})
it('does not persist a late summary after cancellation or fabricate success for invalid JSON',async()=>{
 const controller=new AbortController(),messages=Array.from({length:6},()=>({role:'user',content:'fixture'}))
 await expect(consolidateReaderMemories({...context,signal:controller.signal},messages,async()=>{controller.abort();return '[{"scope":"book","key":"key","summary":"late"}]'})).rejects.toMatchObject({name:'AbortError'});expect(state.write).not.toHaveBeenCalled()
 await expect(consolidateReaderMemories(context,messages,async()=>'invalid json')).rejects.toThrow();expect(state.write).not.toHaveBeenCalled()
})
