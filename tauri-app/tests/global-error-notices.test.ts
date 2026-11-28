import {afterEach,expect,it,vi} from 'vitest'
import {effectScope,ref,nextTick} from 'vue'
import {toast} from 'vue-sonner'
import {useErrorNotice} from '@/lib/useErrorNotice'
import type {MessageMethod} from '@arco-design/web-vue'
import {placeErrorMessagesAtBottom} from '@/lib/errorMessagePlacement'
vi.mock('vue-sonner',()=>({toast:{error:vi.fn(),dismiss:vi.fn()}}))
afterEach(()=>vi.clearAllMocks())
it('deduplicates persistent errors, dismisses on recovery and removes notices when leaving a view',async()=>{
 const error=ref('失败'),scope=effectScope()
 scope.run(()=>useErrorNotice(()=>error.value))
 expect(toast.error).toHaveBeenCalledWith('操作未完成',expect.objectContaining({description:'失败',position:'bottom-right',closeButton:true,duration:Infinity}))
 const id=vi.mocked(toast.error).mock.calls[0]![1]!.id
 error.value='另一失败';await nextTick()
 expect(vi.mocked(toast.error).mock.calls[1]![1]!.id).toBe(id)
 error.value='';await nextTick();expect(toast.dismiss).toHaveBeenLastCalledWith(id)
 error.value='再失败';await nextTick();const nextId=vi.mocked(toast.error).mock.calls.at(-1)![1]!.id;expect(nextId).not.toBe(id);scope.stop();expect(toast.dismiss).toHaveBeenLastCalledWith(nextId)
})
it('keeps a repeated failure visible after retry and clears on successful retry',async()=>{
 const error=ref('失败'),scope=effectScope(),retry=vi.fn(async()=>{})
 scope.run(()=>useErrorNotice(()=>error.value,{retry}))
 const options=vi.mocked(toast.error).mock.calls[0]![1]!
 if(!options.action||typeof options.action!=='object'||!('onClick' in options.action)||typeof options.action.onClick!=='function')throw Error('missing retry action')
 const event=new MouseEvent('click',{cancelable:true});await options.action.onClick(event);expect(event.defaultPrevented).toBe(true)
 expect(toast.error).toHaveBeenCalledTimes(2)
 retry.mockImplementation(async()=>{error.value=''})
 await options.action.onClick(new MouseEvent('click',{cancelable:true}));await nextTick()
 expect(toast.dismiss).toHaveBeenLastCalledWith(options.id)
 scope.stop()
})
it('moves legacy error/warning messages while preserving content, callbacks and closable handles',()=>{
 const handle={close:vi.fn()},original=vi.fn(()=>handle)
 const api:Pick<MessageMethod,'error'|'warning'>={error:original,warning:vi.fn(()=>handle)}
 placeErrorMessagesAtBottom(api);const wrapped=api.error;placeErrorMessagesAtBottom(api)
 expect(api.error).toBe(wrapped)
 expect(api.error('failure')).toBe(handle)
 expect(original).toHaveBeenCalledWith({content:'failure',position:'bottom'},undefined)
 const onClose=vi.fn();api.error({content:'again',duration:0,closable:true,onClose,position:'top'})
 expect(original).toHaveBeenLastCalledWith({content:'again',duration:0,closable:true,onClose,position:'bottom'},undefined)
})

it('does not schedule dismissal for a notice that has never appeared',()=>{const scope=effectScope();scope.run(()=>useErrorNotice(()=>''));expect(toast.dismiss).not.toHaveBeenCalled();scope.stop();expect(toast.dismiss).not.toHaveBeenCalled()})
