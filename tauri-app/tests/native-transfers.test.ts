import {beforeEach,expect,it,vi} from 'vitest'
import {createPinia,setActivePinia} from 'pinia'
import {createNativeTransferExecutor,createNativeTransferControllers,downloadRow,snapshot,type DownloadRecord} from '@/features/files/drive/nativeTransfers'
import {nativeCall} from '@/platform/native'
import {useFileSourcesStore} from '@/stores/fileSources'
const fixtures=vi.hoisted(()=>({list:vi.fn()}))
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
vi.mock('@/features/sources/drivers',()=>({driver:()=>({list:fixtures.list})}))
const account={id:'account',providerId:'google' as const,name:'Drive',baseUrl:'',authOrigins:[]}
const task:DownloadRecord={id:'task',accountId:'account',sourceId:'account',fileId:'file',destination:'/fixture/video.mp4',size:6,offset:3,status:'running'}
beforeEach(()=>{vi.clearAllMocks();setActivePinia(createPinia());useFileSourcesStore().accounts=[account]})
it('shares concurrent snapshots and retries after a failed read',async()=>{
 let fail!:(error:Error)=>void
 vi.mocked(nativeCall).mockImplementationOnce(()=>new Promise((_resolve,reject)=>{fail=reject}))
 const first=snapshot(),second=snapshot()
 expect(nativeCall).toHaveBeenCalledTimes(1)
 fail(Error('unavailable'))
 await expect(first).rejects.toThrow('unavailable');await expect(second).rejects.toThrow('unavailable')
 const next={downloads:[],uploads:[],sequence:2,config:{revision:1},shutdownAt:null}
 vi.mocked(nativeCall).mockResolvedValueOnce(next)
 expect(await snapshot()).toBe(next)
 expect(nativeCall).toHaveBeenCalledTimes(2)
 vi.mocked(nativeCall).mockResolvedValueOnce(null)
 expect(await snapshot()).toBe(next)
 expect(nativeCall).toHaveBeenLastCalledWith('transfer_snapshot_if_changed',{sequence:2,revision:1,shutdownAt:null})
})
it('a post-mutation history refresh waits for an older in-flight sample, then reads again',async()=>{
 const api=createNativeTransferControllers();let resolve!:(v:unknown)=>void
 const old={sequence:20,config:{revision:1},uploads:[],downloads:[{...task,status:'completed'}]}
 const fresh={...old,sequence:21,downloads:[]}
 vi.mocked(nativeCall).mockImplementationOnce(()=>new Promise(r=>{resolve=r})).mockResolvedValueOnce(fresh)
 const before=api.downed.read(),after=api.downed.read(true);await Promise.resolve()
 resolve(old);expect((await before).rows).toHaveLength(1);expect((await after).rows).toHaveLength(0)
 expect(nativeCall).toHaveBeenCalledTimes(2)
})
it('projects original task rows with no resolved URL or headers',()=>{const row=downloadRow(task);expect(row.Info.name).toBe('video.mp4');expect(row.Down.DownProcess).toBe(50);expect(row.Down.IsDowning).toBe(true);expect(row.Down.DownUrl).toBe('');expect(row.Info.downloadHeaders).toBeUndefined();expect(downloadRow({...task,status:'completed'}).Down.IsCompleted).toBe(true)})
it('binds original downloading/history commands to the native task identity',async()=>{vi.mocked(nativeCall).mockResolvedValue({sequence:3,config:{revision:1},uploads:[],downloads:[task,{...task,id:'done',status:'completed'}]});const controllers=createNativeTransferControllers();expect((await controllers.downloading.read()).map(row=>row.DownID)).toEqual(['task']);expect((await controllers.downed.read()).count).toBe(1);await controllers.downloading.command('pause',['task'],false);expect(nativeCall).toHaveBeenLastCalledWith('transfer_command',{command:'pause',ids:['task'],all:false});await controllers.downed.remove('done',false);expect(nativeCall).toHaveBeenLastCalledWith('transfer_remove_completed',{id:'done',removeFiles:false})})
it('recursively submits stable source identities and paths without resolving any URL in the pane',async()=>{fixtures.list.mockResolvedValue({entries:[{id:'child',name:'video.mp4',isDirectory:false,size:6,playable:true}]});vi.mocked(nativeCall).mockImplementation(async command=>command==='transfer_destination_allowed'?true:command==='transfer_download_create'?['task']:null as never);const executor=createNativeTransferExecutor();expect(await executor.submit({kind:'download',account,parent:'root',destination:'/fixture',files:[{id:'folder',name:'Movie',isDirectory:true}]},()=>{})).toBe(true);expect(nativeCall).toHaveBeenCalledWith('transfer_download_create',{input:{accountId:'account',destination:'/fixture',files:[{id:'child',path:['Movie','video.mp4'],size:6}]}})})
it('does not queue an incomplete traversal or a response after a source change',async()=>{fixtures.list.mockResolvedValue({entries:[],nextCursor:'repeat'});vi.mocked(nativeCall).mockResolvedValue(true);await expect(createNativeTransferExecutor().submit({kind:'download',account,parent:'root',destination:'/fixture',files:[{id:'folder',name:'Movie',isDirectory:true}]},()=>{})).rejects.toThrow('分页重复');expect(nativeCall).not.toHaveBeenCalledWith('transfer_download_create',expect.anything());useFileSourcesStore().accounts=[];await expect(createNativeTransferExecutor().submit({kind:'download',account,parent:'root',destination:'/fixture',files:[]},()=>{})).rejects.toThrow('账号已变化')})

it('queues ZIP source identities natively while preserving Dropbox single-folder limits',async()=>{const dropbox={...account,providerId:'dropbox' as const};useFileSourcesStore().accounts=[dropbox];vi.mocked(nativeCall).mockImplementation(async command=>command==='transfer_destination_allowed'?true:command==='transfer_zip_create'?['zip']:null as never);expect(await createNativeTransferExecutor().submit({kind:'download',account:dropbox,parent:'',zip:true,destination:'/fixture',files:[{id:'folder',name:'Movie',isDirectory:true}]},()=>{})).toBe(true);expect(nativeCall).toHaveBeenCalledWith('transfer_zip_create',{accountId:'account',destination:'/fixture',spec:{name:'Movie.zip',items:[{id:'folder',isDirectory:true}]}});await expect(createNativeTransferExecutor().submit({kind:'download',account:dropbox,parent:'',zip:true,destination:'/fixture',files:[{id:'file',name:'Movie',isDirectory:false}]},()=>{})).rejects.toThrow('单个文件夹')})

it('retains empty directories as native directory tasks instead of silently dropping them',async()=>{fixtures.list.mockResolvedValue({entries:[]});vi.mocked(nativeCall).mockImplementation(async command=>command==='transfer_destination_allowed'?true:command==='transfer_download_create'?['empty']:null as never);expect(await createNativeTransferExecutor().submit({kind:'download',account,parent:'root',destination:'/fixture',files:[{id:'empty',name:'Empty',isDirectory:true}]},()=>{})).toBe(true);expect(nativeCall).toHaveBeenCalledWith('transfer_download_create',{input:{accountId:'account',destination:'/fixture',files:[{id:'empty',path:['Empty'],size:0,isDirectory:true}]}})})
