import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { h, defineComponent } from 'vue'
import Downloading from '@/features/files/drive/DownloadingTaskPane.vue'
import Downed from '@/features/files/drive/DownedTaskPane.vue'
import Uploading from '@/features/files/drive/UploadingTaskPane.vue'
import Uploaded from '@/features/files/drive/UploadedTaskPane.vue'
import { createDownedDAL } from '@/features/files/drive/downedTaskPorts'
import { transferReadState } from '@/features/files/drive/transferReadState'
import { createUploadingDAL,createTaskKeyboard,createTaskMouse } from '@/features/files/drive/taskPorts'
import useUploading from '@/features/files/drive/electron/down/UploadingStore'
import { downloadRow, createNativeTransferControllers, provideNativeTransfers } from '@/features/files/drive/nativeTransfers'
import useDowned from '@/features/files/drive/electron/down/DownedStore'
import useUploaded from '@/features/files/drive/electron/down/UploadedStore'
import { message } from '@/features/files/drive/ports'
import { setLocale } from '@/features/files/electron/i18n'

const list=defineComponent({props:['data'],setup(props,{slots}){return()=>h('div',(props.data||[]).map((item:unknown,index:number)=>slots.item?.({item,index})))}})
const opts={global:{stubs:{AList:list,IconFont:true}}}
const views= [
 ['downloading',Downloading,[]],['downed',Downed,{rows:[],count:0}],
 ['uploading',Uploading,{taskId:0,name:'',rows:[],count:0}],['uploaded',Uploaded,{rows:[],count:0}]
] as const
let close:undefined|(()=>void)
beforeEach(()=>{setLocale('zh-CN');vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})})
afterEach(()=>{close?.();close=undefined;vi.restoreAllMocks();vi.useRealTimers();vi.unstubAllGlobals()})

it.each(views)('%s: a failed first read is not a successful empty queue and keyboard retry only reads',async(_kind,view,empty)=>{
 const read=vi.fn().mockRejectedValueOnce({code:'TRANSFER_STORAGE',message:'测试：传输记录暂时不可读'}).mockResolvedValueOnce(empty)
 const command=vi.fn(),remove=vi.fn(),toast=vi.spyOn(message,'error')
 const wrapper=mount(view as any,{...opts,attachTo:document.body,props:{controller:{read,command,remove}}});close=()=>wrapper.unmount()
 await flushPromises()
 const alert=wrapper.get('.transfer-queue-read-error')
 expect(alert.text()).toContain('测试：传输记录暂时不可读')
 expect(wrapper.get('.transfer-queue-content').isVisible()).toBe(false)
 expect(toast).not.toHaveBeenCalled()
 const retry=alert.get('button');retry.element.focus();await retry.trigger('click',{detail:0});await flushPromises()
 expect(read).toHaveBeenCalledTimes(2);expect(command).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled()
 expect(wrapper.find('.transfer-queue-read-error').exists()).toBe(false)
 expect(wrapper.get('.transfer-queue-content').isVisible()).toBe(true)
 expect(document.activeElement).not.toBe(document.body)
})

it.each(views)('%s: an inactive queue does no reads; a slow visible read can finish without being superseded by its own timer',async(name,view,empty)=>{
 vi.useFakeTimers()
 let resolve!: (value:unknown)=>void
 const controller={read:vi.fn(()=>new Promise(r=>{resolve=r})),command:vi.fn(),remove:vi.fn()}
 const wrapper=mount(defineComponent({props:{active:Boolean},setup(p){
   provideNativeTransfers({[name]:controller,accounts:[]} as unknown as ReturnType<typeof createNativeTransferControllers>)
   return()=>h(view as any,{active:p.active})
 }}),{...opts,props:{active:false}})
 close=()=>wrapper.unmount();await flushPromises();expect(controller.read).not.toHaveBeenCalled()
 await wrapper.setProps({active:true});await flushPromises();expect(controller.read).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(3200);expect(controller.read).toHaveBeenCalledTimes(1)
 resolve(empty);await flushPromises();expect(wrapper.get('.transfer-queue-content').isVisible()).toBe(true)
 await wrapper.setProps({active:false});await vi.advanceTimersByTimeAsync(2200);expect(controller.read).toHaveBeenCalledTimes(1)
})


it('retains only unconfirmed history rows after a partial removal and retries the read without replaying any command',async()=>{
 const row=(id:string)=>downloadRow({id,accountId:'qa',sourceId:'local',fileId:id,destination:'/fixture/'+id,size:4,offset:4,status:'completed'})
 const rows=[row('a'),row('b')],read=vi.fn().mockResolvedValueOnce({rows,count:2})
   .mockRejectedValueOnce({code:'TRANSFER_STORAGE',message:'暂时读不到记录'}).mockResolvedValueOnce({rows:[rows[1]],count:1})
 const remove=vi.fn().mockResolvedValueOnce(true).mockRejectedValueOnce({code:'TRANSFER_STORAGE',message:'无法移除这条记录'})
 const store=useDowned(createPinia()),feedback=transferReadState()
 const dal=createDownedDAL({store,feedback,height:200,accounts:[],keyboard:createTaskKeyboard(),mouse:createTaskMouse(),check(){},controller:{read,remove,open:vi.fn()}})
 await dal.read();store.mSelectAll()
 expect(await dal.remove(['a','b'],false)).toBe(false)
 expect(feedback.notice).toContain('已移除 1 条记录，另有 1 条未确认移除')
 expect(feedback.notice).toContain('无法移除这条记录')
 expect(feedback.problem).toBe('暂时读不到记录');expect(feedback.confirmedRefresh).toBe(false)
 expect(await dal.remove(['a','b'],false)).toBe(false)
 await dal.read(true);expect(feedback.problem).toBe('');expect(read).toHaveBeenLastCalledWith(true)
 expect(remove.mock.calls).toEqual([['a',false],['b',false]])
 expect([...store.ListSelected]).toEqual(['b']);expect(store.ListDataRaw.map(r=>r.DownID)).toEqual(['b'])
})
it('when an entire action was accepted its reload failure is not treated as a failed command',async()=>{
 const read=vi.fn().mockRejectedValueOnce(Error('snapshot unavailable')).mockResolvedValueOnce({rows:[],count:0})
 const remove=vi.fn().mockResolvedValue(true),store=useDowned(createPinia()),feedback=transferReadState();feedback.hasRead=true
 store.aLoadListData([downloadRow({id:'a',accountId:'qa',sourceId:'local',fileId:'a',destination:'/fixture/a',size:0,offset:0,status:'completed'})],1)
 const dal=createDownedDAL({store,feedback,height:200,accounts:[],keyboard:createTaskKeyboard(),mouse:createTaskMouse(),check(){},controller:{read,remove,open:vi.fn()}})
 expect(await dal.remove(['a'],false)).toBe(true);expect(feedback.confirmedRefresh).toBe(true)
 expect(await dal.remove(['a'],false)).toBe(false);await dal.read(true)
 expect(remove).toHaveBeenCalledTimes(1);expect(feedback.confirmedRefresh).toBe(false)
})
it('refreshes the record without replaying removal when a confirmed file deletion outlives its history write',async()=>{
 const row=downloadRow({id:'a',accountId:'qa',sourceId:'local',fileId:'a',destination:'/fixture/a',size:4,offset:4,status:'completed'})
 const feedback=transferReadState(),store=useDowned(createPinia()),read=vi.fn().mockResolvedValue({rows:[row],count:1})
 const remove=vi.fn().mockRejectedValue({code:'TRANSFER_FILE_REMOVED_RECORD_UNKNOWN',message:'本地文件已删除，但未确认下载记录是否已移除。',retryable:false})
 const dal=createDownedDAL({store,feedback,height:200,accounts:[],keyboard:createTaskKeyboard(),mouse:createTaskMouse(),check(){},controller:{read,remove,open:vi.fn()}})
 await dal.read();expect(await dal.remove(['a'],true)).toBe(false);expect(read).toHaveBeenLastCalledWith(true)
 expect(feedback.notice).toContain('本地文件已删除');expect(store.ListDataRaw).toHaveLength(1);expect(remove.mock.calls).toEqual([['a',true]])
})
it('a failed upload-group read retries that same group rather than showing the parent as its children',async()=>{
 const store=useUploading(createPinia()),feedback=transferReadState()
 const root={UploadID:18,TaskID:18,name:'Batch A',localFilePath:'/fixture',sizeStr:'1 B',icon:'',isDir:true,uploadState:'paused',speedStr:'',Progress:0,ProgressStr:'0%',errorMessage:''}
 const read=vi.fn().mockResolvedValueOnce({taskId:0,name:'',rows:[root],count:1}).mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({taskId:18,name:'Batch A',rows:[{...root,UploadID:19,isDir:false,name:'Child'}],count:1}),command=vi.fn()
 const dal=createUploadingDAL({store,feedback,height:200,check(){},controller:{read,command},keyboard:createTaskKeyboard(),mouse:createTaskMouse()})
 await dal.aReloadUploading();await dal.mUploadingShowTask(18);expect(feedback.hasRead).toBe(false);expect(feedback.problem).toBe('offline')
 await dal.aReloadUploading(true);expect(read.mock.calls.map(c=>c[0])).toEqual([0,18,18]);expect(store.ListDataShow.map(r=>r.name)).toEqual(['Child'])
 expect(feedback.hasRead).toBe(true);expect(command).not.toHaveBeenCalled()
})

it.each(['downed','uploaded'])('%s: a refresh keeps the current filter, selection and keyboard anchor',kind=>{
 const store:any=kind==='downed'?useDowned(createPinia()):useUploaded(createPinia())
 const names=['Alpha','Beta','Alpha sequel']
 const rows=names.map((name,i)=>kind==='downed'?{DownID:'r'+(i+1),Info:{name,size:4},Down:{IsCompleted:true}}:{TaskID:i+1,TaskName:name,ChildTotalSize:4})
 const id=kind==='downed'?'r1':1
 store.aLoadListData(rows,rows.length);store.mSearchListData('Alpha');store.mMouseSelect(id,false,false)
 store.aLoadListData(rows.map(r=>({...r})),rows.length)
 expect(store.ListSearchKey).toBe('Alpha');expect(store.ListDataShow).toHaveLength(2)
 expect([...store.ListSelected]).toEqual([id]);expect(store.ListFocusKey).toBe(id)
 store.aLoadListData(rows.slice(1),2);expect(store.ListDataShow).toHaveLength(1)
 expect(store.ListSelected.size).toBe(0);expect(store.ListFocusKey).toBe(kind==='downed'?'':0)
})
