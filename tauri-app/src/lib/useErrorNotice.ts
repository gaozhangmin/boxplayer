import {onScopeDispose,watch} from 'vue'
import {toast} from 'vue-sonner'

let sequence=0
/** Window-level failures stay out of page layout and disappear on recovery. */
export function useErrorNotice(message:()=>string, options:{title?:string;retry?:()=>unknown|Promise<unknown>;retryLabel?:string}={}){
 let id:string|undefined,disposed=false
 const dismiss=()=>{if(id){toast.dismiss(id);id=undefined}}
 const show=(description:string)=>{if(disposed)return;id??=`app-error-${++sequence}`;return toast.error(options.title||'操作未完成',{
  id,description,position:'bottom-right',duration:Infinity,closeButton:true,
  ...(options.retry?{action:{label:options.retryLabel||'重新加载',onClick:async(event)=>{
   event.preventDefault()
   try{await options.retry!();if(message())show(message())}
   catch(error){show(error instanceof Error?error.message:'重新加载失败')}
  }}}:{})
 })}
 const stop=watch(message,value=>{if(value)show(value);else dismiss()},{immediate:true})
 onScopeDispose(()=>{disposed=true;stop();dismiss()})
}
