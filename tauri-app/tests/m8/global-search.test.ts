import {beforeEach,expect,it,vi} from 'vitest'
import {searchAllDrives} from '@/features/media/electron/utils/globalSearch'
const state=vi.hoisted(()=>({accounts:[] as any[],search:vi.fn(),list:vi.fn(),json:vi.fn()}))
vi.mock('@/stores/fileSources',()=>({useFileSourcesStore:()=>state}))
vi.mock('@/features/sources/drivers',()=>({driver:()=>({search:state.search,list:state.list})}))
vi.mock('@/features/sources/transport',async original=>({...await original<any>(),json:state.json}))
const account=(id:string)=>({id,providerId:'box',name:id,authOrigins:[],baseUrl:''})
beforeEach(()=>{state.accounts=[account('one'),account('two')];vi.clearAllMocks()})
it('publishes fast results while another account is still pending',async()=>{
 let release!:(value:any)=>void
 state.search.mockImplementation((a:any)=>a.id==='one'?Promise.resolve({entries:[{id:'f',name:'Fixture',isDirectory:false,size:1}]}):new Promise(resolve=>{release=resolve}))
 const update=vi.fn(),pending=searchAllDrives('fixture',{onUpdate:update});await vi.waitFor(()=>expect(update).toHaveBeenCalledOnce())
 expect(update.mock.calls[0][0][0].user_id).toBe('one');release({entries:[]});expect((await pending).length).toBe(1)
})
it('does not turn a failed source into confirmed empty search results',async()=>{
 state.search.mockRejectedValue(Error('offline'));await expect(searchAllDrives('fixture')).rejects.toThrow('部分来源搜索失败')
})
it('drops late results on cancellation and account replacement',async()=>{
 let release!:(value:any)=>void;state.accounts=[account('one')];state.search.mockImplementation(()=>new Promise(resolve=>{release=resolve}))
 const abort=new AbortController(),update=vi.fn(),pending=searchAllDrives('fixture',{signal:abort.signal,onUpdate:update});abort.abort();release({entries:[{id:'f',name:'Fixture',isDirectory:false,size:1}]});await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(update).not.toHaveBeenCalled()
 const replaced=searchAllDrives('fixture',{onUpdate:update});state.accounts=[];release({entries:[{id:'f',name:'Fixture',isDirectory:false,size:1}]});await expect(replaced).rejects.toMatchObject({issues:[{accountId:'one',reason:'failed'}]});expect(update).not.toHaveBeenCalled()
})

it('reports unsupported search instead of claiming an empty result',async()=>{
 state.accounts=[account('one')];const drivers=await import('@/features/sources/drivers');vi.spyOn(drivers,'driver').mockReturnValueOnce({list:state.list} as any)
 await expect(searchAllDrives('fixture')).rejects.toMatchObject({issues:[{accountId:'one',reason:'unsupported'}]})
})

it('retains available results and exposes safe source status without raw backend details',async()=>{
 state.search.mockImplementation((a:any)=>a.id==='one'?Promise.resolve({entries:[{id:'f',name:'Found',size:1}]}):Promise.reject(Error('private backend detail')))
 const error=await searchAllDrives('fixture').catch(error=>error)
 expect(error.results).toHaveLength(1);expect(error.issues).toEqual([{accountId:'two',name:'two',reason:'failed'}]);expect(JSON.stringify(error)).not.toContain('private backend')
})
it('uses Ali search sorting and continues marker pages',async()=>{
 state.accounts=[{...account('ali'),providerId:'alipan-open'}];state.list.mockResolvedValue({entries:[{id:JSON.stringify({driveId:'drive'})}]})
 state.json.mockResolvedValueOnce({items:[],next_marker:'next'}).mockResolvedValueOnce({items:[]})
 await searchAllDrives('fixture')
 expect(state.json.mock.calls[0][3]).toMatchObject({drive_id:'drive',order_by:'name ASC',marker:''});expect(state.json.mock.calls[0][3]).not.toHaveProperty('order_direction');expect(state.json.mock.calls[1][3].marker).toBe('next')
})
