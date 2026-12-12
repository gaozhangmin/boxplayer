import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { Modal } from '@arco-design/web-vue'
import { setLocale } from '@/features/files/electron/i18n'
import useDowned from '@/features/files/drive/electron/down/DownedStore'
import { bindCompletedDownloadActions } from '@/features/files/drive/completedDownloadActions'
import { createDownedDAL } from '@/features/files/drive/downedTaskPorts'
import { transferReadState } from '@/features/files/drive/transferReadState'
import { createTaskKeyboard, createTaskMouse } from '@/features/files/drive/taskPorts'
import { downloadRow } from '@/features/files/drive/nativeTransfers'
import { focusTransferResults } from '@/features/files/drive/transferFilterFocus'

const row=(id:string,name:string)=>downloadRow({id,accountId:'fixture',sourceId:'fixture',fileId:id,destination:'/only-fixtures/'+name,size:10,offset:10,status:'completed'})
const alpha=row('alpha','Alpha.mp4'),beta=row('beta','Beta.mp4'),alpha2=row('alpha2','Alpha 2.mp4')
type Dialog={content:()=>any; onOk:()=>void;onCancel:()=>void;onClose:()=>void;escToClose:boolean}
function setup(filter='Alpha') {
 const store=useDowned(createPinia()),feedback=transferReadState()
 store.aLoadListData([alpha,beta],2);if(filter)store.mSearchListData(filter);feedback.hasRead=true
 let current=[alpha,beta];const read=vi.fn(async(_fresh?:boolean)=>({rows:current,count:current.length}))
 const remove=vi.fn(async(id:string,_files:boolean)=>{current=current.filter(row=>row.DownID!==id);return true})
 const dal=createDownedDAL({store,feedback,height:220,check(){},accounts:[],keyboard:createTaskKeyboard(),mouse:createTaskMouse(),controller:{read,remove,open:vi.fn()}})
 let dialog!:Dialog;vi.spyOn(Modal,'confirm').mockImplementation((config:any)=>{dialog=config;return {} as any})
 const unbind=bindCompletedDownloadActions(store,dal)
 return {store,feedback,read,remove,unbind,dialog:()=>dialog,replace:(rows:typeof current)=>{current=rows}}
}
beforeEach(()=>setLocale('zh-CN'));afterEach(()=>{vi.restoreAllMocks();document.body.textContent=''})
it('names the visible and total count and never reads or removes on Escape/cancel',async()=>{
 const c=setup(),pending=c.store.mDeleteAllDowned(),dialog=c.dialog(),view=mount({render:dialog.content})
 expect(view.text()).toContain('符合「Alpha」的 1 条下载记录（共 2 条）');expect(view.text()).toContain('Alpha.mp4')
 expect(view.text()).not.toContain('Beta.mp4');expect(view.get('input').element.checked).toBe(false)
 expect(dialog.escToClose).toBe(true);dialog.onCancel();await pending
 expect(c.read).not.toHaveBeenCalled();expect(c.remove).not.toHaveBeenCalled();c.unbind();view.unmount()
})
it('submits precisely the displayed matching ids, keeps unchecked files and ignores unrelated new rows',async()=>{
 const c=setup(),pending=c.store.mDeleteAllDowned();c.replace([row('other','Gamma.mp4'),beta,alpha])
 c.dialog().onOk();await pending
 expect(c.read.mock.calls[0]).toEqual([true]);expect(c.remove.mock.calls).toEqual([['alpha',false]])
 expect(c.store.ListDataRaw.map(r=>r.DownID)).toEqual(['other','beta']);expect(c.store.ListSearchKey).toBe('Alpha'); c.unbind()
})
it('unfiltered bulk removal confirms the actual full count; the default never deletes local files',async()=>{
 const c=setup(''),pending=c.store.mDeleteAllDowned(),view=mount({render:c.dialog().content})
 expect(view.text()).toContain('全部 2 条下载记录');expect(view.text()).toContain('Beta.mp4');c.dialog().onOk();await pending
 expect(c.remove.mock.calls).toEqual([['alpha',false],['beta',false]]);c.unbind();view.unmount()
})
it.each(['matched row added','target path changed','target disappeared','filter changed'])('stops the entire removal if %s before confirming',async kind=>{
 const c=setup(),pending=c.store.mDeleteAllDowned()
 if(kind==='matched row added')c.replace([alpha,beta,alpha2])
 if(kind==='target path changed')c.replace([row('alpha','Alpha replacement.mp4'),beta])
 if(kind==='target disappeared')c.replace([beta])
 if(kind==='filter changed')c.store.mSearchListData('Beta')
 c.dialog().onOk();await pending
 expect(c.read).toHaveBeenCalledWith(true);expect(c.remove).not.toHaveBeenCalled();expect(c.feedback.notice).toContain('未执行移除');c.unbind()
})
it('does not remove anything when pre-commit verification is unreadable; reloading is read-only',async()=>{
 const c=setup(),pending=c.store.mDeleteAllDowned();c.read.mockRejectedValueOnce(Error('offline'))
 c.dialog().onOk();await pending
 expect(c.feedback.problem).toBe('offline');expect(c.feedback.notice).toContain('暂时无法核对')
 expect(c.remove).not.toHaveBeenCalled();c.unbind()
})
it('does not open duplicate confirmations or execute after its host unbinds',async()=>{
 const c=setup(),first=c.store.mDeleteAllDowned();await c.store.mDeleteAllDowned();expect(Modal.confirm).toHaveBeenCalledTimes(1)
 c.unbind();c.dialog().onOk();await first;expect(c.remove).not.toHaveBeenCalled()
})
it('keeps an empty search editable; Enter with matches and Escape return keyboard control to the current pane',()=>{
 const pane=document.createElement('section');pane.className='upload-task-pane';pane.tabIndex=0
 const input=document.createElement('input');pane.append(input);document.body.append(pane)
 let count=0;input.addEventListener('keydown',e=>focusTransferResults(e,count))
 const press=(key:string)=>input.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
 input.focus();press('Enter');expect(document.activeElement).toBe(input)
 count=2;press('Enter');expect(document.activeElement).toBe(pane)
 input.focus();count=0;press('Escape');expect(document.activeElement).toBe(pane)
})
