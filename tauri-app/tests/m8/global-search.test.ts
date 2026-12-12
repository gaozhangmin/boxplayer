import {beforeEach,expect,it,vi} from 'vitest'
import {useFileSourcesStore} from '@/stores/fileSources'
import type {Account} from '@/features/sources/contracts'
import {searchAllDrives} from '@/features/media/electron/utils/globalSearch'
const state=vi.hoisted(()=>({search:vi.fn(),list:vi.fn(),json:vi.fn()}))
vi.mock('@/stores/fileSources', async () => {
 const {reactive} = await import('vue')
 const sources = reactive({accounts: [] as Account[]})
 return {useFileSourcesStore: () => sources}
})
vi.mock('@/features/sources/drivers',()=>({driver:()=>({search:state.search,list:state.list})}))
vi.mock('@/features/sources/transport',async original=>({...await original<any>(),json:state.json}))
const store = useFileSourcesStore()
const account=(id:string):Account=>({id,providerId:'box',name:id,authOrigins:[],baseUrl:''})
beforeEach(()=>{store.accounts=[account('one'),account('two')];vi.clearAllMocks()})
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
 let release!:(value:any)=>void;store.accounts=[account('one')];state.search.mockImplementation(()=>new Promise(resolve=>{release=resolve}))
 const abort=new AbortController(),update=vi.fn(),pending=searchAllDrives('fixture',{signal:abort.signal,onUpdate:update});abort.abort();release({entries:[{id:'f',name:'Fixture',isDirectory:false,size:1}]});await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(update).not.toHaveBeenCalled()
 const replaced=searchAllDrives('fixture',{onUpdate:update});store.accounts=[];release({entries:[{id:'f',name:'Fixture',isDirectory:false,size:1}]});await expect(replaced).rejects.toMatchObject({issues:[{accountId:'one',reason:'failed'}]});expect(update).not.toHaveBeenCalled()
})

it('reports unsupported search instead of claiming an empty result',async()=>{
 store.accounts=[account('one')];const drivers=await import('@/features/sources/drivers');vi.spyOn(drivers,'driver').mockReturnValueOnce({list:state.list} as any)
 await expect(searchAllDrives('fixture')).rejects.toMatchObject({issues:[{accountId:'one',reason:'unsupported'}]})
})

it('retains available results and exposes safe source status without raw backend details',async()=>{
 state.search.mockImplementation((a:any)=>a.id==='one'?Promise.resolve({entries:[{id:'f',name:'Found',size:1}]}):Promise.reject(Error('private backend detail')))
 const error=await searchAllDrives('fixture').catch(error=>error)
 expect(error.results).toHaveLength(1);expect(error.issues).toEqual([{accountId:'two',name:'two',reason:'failed'}]);expect(JSON.stringify(error)).not.toContain('private backend')
})
it('uses Ali search sorting and continues marker pages',async()=>{
 store.accounts=[{...account('ali'),providerId:'alipan-open'}];state.list.mockResolvedValue({entries:[{id:JSON.stringify({driveId:'drive'})}]})
 state.json.mockResolvedValueOnce({items:[],next_marker:'next'}).mockResolvedValueOnce({items:[]})
 await searchAllDrives('fixture')
 expect(state.json.mock.calls[0][3]).toMatchObject({drive_id:'drive',order_by:'name ASC',marker:''});expect(state.json.mock.calls[0][3]).not.toHaveProperty('order_direction');expect(state.json.mock.calls[1][3].marker).toBe('next')
})

const hit = (id: string) => ({id, name: id, isDirectory: false, size: 1})

it('publishes the first page while the same source is waiting for its next page', async () => {
 store.accounts = [account('one')]
 let release!: () => void
 state.search.mockImplementation((_account, _query, cursor) => {
  if (!cursor) return Promise.resolve({entries: [hit('first')], nextCursor: 'next'})
  return new Promise(resolve => { release = () => resolve({entries: [hit('first'), hit('second')]}) })
 })
 const update = vi.fn()
 const pending = searchAllDrives('fixture', {onUpdate: update})
 try {
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  await vi.waitFor(() => expect(update).toHaveBeenCalledOnce(), {timeout: 240})
  expect(update.mock.calls[0]?.[0].map((entry: {file_id: string}) => entry.file_id)).toEqual(['first'])
 } finally {
  release()
  await pending
 }
 expect((await pending).map(entry => entry.file_id)).toEqual(['first', 'second'])
})

it('keeps validated pages when a later page returns an error', async () => {
 store.accounts = [account('one')]
 state.search.mockResolvedValueOnce({entries: [hit('first')], nextCursor: 'next'})
 state.search.mockRejectedValueOnce(Error('offline'))
 const update = vi.fn()
 await expect(searchAllDrives('fixture', {onUpdate: update})).rejects.toMatchObject({
  results: [{file_id: 'first'}],
  issues: [{accountId: 'one', reason: 'failed'}],
 })
 expect(update).toHaveBeenCalledOnce()
})

it('retracts published pages and aborts only the source replaced during pagination', async () => {
 let releaseStale!: () => void
 let releaseCurrent!: () => void
 let staleSignal!: AbortSignal
 let currentSignal!: AbortSignal
 state.search.mockImplementation((source, _query, cursor, signal) => {
  if (source.id === 'one' && !cursor) return Promise.resolve({entries: [hit('was-current')], nextCursor: 'next'})
  if (source.id === 'one') {
   staleSignal = signal
   return new Promise(resolve => { releaseStale = () => resolve({entries: [hit('late')]}) })
  }
  currentSignal = signal
  return new Promise(resolve => { releaseCurrent = () => resolve({entries: [hit('other')]}) })
 })
 const update = vi.fn()
 const pending = searchAllDrives('fixture', {onUpdate: update}).catch(error => error)
 try {
  await vi.waitFor(() => expect(releaseStale).toBeTypeOf('function'))
  await vi.waitFor(() => expect(update).toHaveBeenCalledOnce(), {timeout: 240})
  store.accounts = [{...account('one'), baseUrl: 'http://changed.invalid'}, account('two')]
  expect(staleSignal.aborted).toBe(true)
  expect(currentSignal.aborted).toBe(false)
  expect(update).toHaveBeenLastCalledWith([])
 } finally {
  releaseStale()
  releaseCurrent()
  await pending
 }
 expect(await pending).toMatchObject({results: [{file_id: 'other'}]})
 expect(update).toHaveBeenLastCalledWith([expect.objectContaining({file_id: 'other'})])
})

it('limits intermediate snapshots across a burst of fast pages', async () => {
 store.accounts = [account('one')]
 state.search.mockImplementation((_account, _query, cursor) => {
  const page = Number(cursor ?? 0)
  return Promise.resolve({
   entries: Array.from({length: 100}, (_, index) => hit(`file-${page * 100 + index}`)),
   nextCursor: page < 59 ? String(page + 1) : undefined,
  })
 })
 const update = vi.fn()
 const result = await searchAllDrives('fixture', {onUpdate: update})
 expect(result).toHaveLength(6000)
 expect(update.mock.calls.length).toBeGreaterThan(1)
 expect(update.mock.calls.length).toBeLessThan(10)
 expect(update).toHaveBeenLastCalledWith(result)
})


it('plans the same supported sources as the actual drivers, including Ali search and excluding membership',async()=>{
 const {planGlobalSearchSources}=await import('@/features/media/electron/utils/globalSearch')
 const drivers=await import('@/features/sources/drivers')
 const actual=await vi.importActual<typeof drivers>('@/features/sources/drivers')
 const stub=vi.spyOn(drivers,'driver').mockImplementation(actual.driver)
 const withProvider=(providerId:Account['providerId']):Account=>({...account(providerId),providerId})
 const accounts=['boxplayer','aliyun','alipan-open','smb','webdav','onedrive','jellyfin','emby','plex'].map(id=>withProvider(id as Account['providerId']))
 try{
  const rows=planGlobalSearchSources(accounts)
  expect(rows.filter(r=>r.searchable).map(r=>r.account.id)).toEqual(['aliyun','alipan-open','onedrive','jellyfin','emby','plex'])
  expect(rows.filter(r=>!r.searchable).map(r=>r.account.id)).toEqual(['smb','webdav'])
  expect(planGlobalSearchSources(accounts,{includeMediaServers:false,platforms:['plex','onedrive']}).map(r=>r.account.id)).toEqual(['onedrive'])
  expect(planGlobalSearchSources(accounts,{targets:[{userId:'jellyfin',driveId:'root'}]}).map(r=>r.account.id)).toEqual(['jellyfin'])
 }finally{stub.mockRestore()}
})
