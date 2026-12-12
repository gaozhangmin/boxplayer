import { afterEach, expect, it } from 'vitest'
import { retryWithFocus } from '@/lib/retryFocus'
afterEach(()=>{document.body.replaceChildren()})
function setup(detail=0) {
 document.body.innerHTML='<section tabindex="-1"><button data-retry>重试</button></section><button data-other>其他页面</button>'
 const region=document.querySelector('section')!, trigger=document.querySelector<HTMLButtonElement>('[data-retry]')!, other=document.querySelector<HTMLButtonElement>('[data-other]')!
 trigger.focus()
 return {region,trigger,other,event:{detail,currentTarget:trigger} as unknown as MouseEvent}
}
it('recovers keyboard focus to the new result, or the region when a successful retry is empty',async()=>{
 for(const populated of [true,false]){
  const a=setup()
  await retryWithFocus(a.event,a.region,()=>{a.region.innerHTML=populated?'<button data-result>文件</button>':''},'[data-result]')
  expect(document.activeElement).toBe(populated?a.region.querySelector('[data-result]'):a.region)
 }
})
it('retains or restores the retry control on error and leaves pointer-originated actions alone',async()=>{
 const a=setup()
 await retryWithFocus(a.event,a.region,()=>{a.region.innerHTML='<p role="alert"><button>仍然失败，重试</button></p>'},'[data-result]')
 expect(document.activeElement).toBe(a.region.querySelector('button'))
 const pointer=setup(1)
 await retryWithFocus(pointer.event,pointer.region,()=>{pointer.trigger.remove()})
 expect(document.activeElement).toBe(document.body)
})
it('does not steal focus when someone navigates elsewhere while loading',async()=>{
 const a=setup();let finish!:()=>void
 const p=retryWithFocus(a.event,a.region,()=>new Promise<void>(r=>{finish=r;a.trigger.remove()}))
 a.other.focus();finish();await p;expect(document.activeElement).toBe(a.other)
})
