import {afterEach,expect,it,vi} from 'vitest'
import {IDBFactory} from 'fake-indexeddb'
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
function seed(factory:IDBFactory){return new Promise<IDBDatabase>((resolve,reject)=>{
 const request=factory.open('boxplayer-mineradio',1)
 request.onupgradeneeded=()=>request.result.createObjectStore('kv')
 request.onerror=()=>reject(request.error)
 request.onsuccess=()=>{const db=request.result,tx=db.transaction('kv','readwrite');tx.objectStore('kv').put({text:'Saved owned lyrics'},'owned');tx.oncomplete=()=>resolve(db);tx.onerror=()=>reject(tx.error)}
})}
it('retries a failed database open without replacing already committed lyrics',async()=>{
 vi.resetModules()
 const factory=new IDBFactory(),existing=await seed(factory)
 existing.close()
 vi.stubGlobal('indexedDB',factory)
 vi.spyOn(factory,'open').mockImplementationOnce(()=>{
  const request={error:new DOMException('Temporary open failure','UnknownError'),onerror:null as null|(()=>void)}
  queueMicrotask(()=>request.onerror?.())
  return request as unknown as IDBOpenDBRequest
 })
 const storage=await import('@/features/media/electron/utils/radio/MineradioStorage')
 await expect(storage.getMineradioValue('owned')).rejects.toMatchObject({name:'UnknownError'})
 expect(await storage.getMineradioValue('owned')).toEqual({text:'Saved owned lyrics'})
  await storage.setMineradioValue('source','original')
  await expect(storage.setMineradioValues([['owned',{text:'Must not commit'}],['source',()=>{}]])).rejects.toThrow()
  expect(await storage.getMineradioValue('owned')).toEqual({text:'Saved owned lyrics'})
  expect(await storage.getMineradioValue('source')).toBe('original')
})
it('rejects aborted write/delete transactions and preserves their previous committed values',async()=>{
 vi.resetModules()
 const factory=new IDBFactory(),connection=await seed(factory)
 vi.stubGlobal('indexedDB',factory)
 const storage=await import('@/features/media/electron/utils/radio/MineradioStorage')
 expect(await storage.getMineradioValue('owned')).toEqual({text:'Saved owned lyrics'})
 const prototype=Object.getPrototypeOf(connection),transaction=prototype.transaction
 const interrupt=(operation:'put'|'delete')=>vi.spyOn(prototype,'transaction').mockImplementationOnce(function(this:IDBDatabase,...args:unknown[]){
  const tx=transaction.apply(this,args) as IDBTransaction
  const store=tx.objectStore('kv'),perform=store[operation].bind(store) as (...values:any[])=>IDBRequest
  vi.spyOn(tx,'objectStore').mockReturnValue(store)
  vi.spyOn(store,operation).mockImplementation((...values:any[])=>{
    const request=perform(...values)
    // The individual operation succeeded, but the transaction never committed.
    request.addEventListener('success',()=>tx.abort())
    return request
  })
  return tx
 })
 let spy=interrupt('put')
 await expect(storage.setMineradioValue('owned',{text:'Uncommitted'})).rejects.toMatchObject({name:'AbortError'})
 spy.mockRestore()
 expect(await storage.getMineradioValue('owned')).toEqual({text:'Saved owned lyrics'})
 spy=interrupt('delete')
 await expect(storage.deleteMineradioValue('owned')).rejects.toMatchObject({name:'AbortError'})
 spy.mockRestore()
 expect(await storage.getMineradioValue('owned')).toEqual({text:'Saved owned lyrics'})
 connection.close()
})
