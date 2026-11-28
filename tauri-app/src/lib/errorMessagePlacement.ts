import type {MessageMethod} from '@arco-design/web-vue'
const configured=new WeakSet<object>()
/** Keep legacy error/warning calls consistent across all application windows. */
export function placeErrorMessagesAtBottom(api:Pick<MessageMethod,'error'|'warning'>){
 if(configured.has(api))return
 configured.add(api)
 for(const key of ['error','warning'] as const){
  const original=api[key].bind(api)
  api[key]=(value,context)=>original(typeof value==='string'?{content:value,position:'bottom'}:{...value,position:'bottom'},context)
 }
}
