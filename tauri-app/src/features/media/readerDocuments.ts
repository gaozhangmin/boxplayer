/** Reader engines replace iframe documents during layout and chapter changes. */
export function observeReaderDocuments(container:HTMLElement,bind:(doc:Document)=>()=>void):()=>void{
 const frames=new Map<HTMLIFrameElement,{load:()=>void;stop?:()=>void;doc?:Document}>()
 const connect=(frame:HTMLIFrameElement,force=false)=>{
  const entry=frames.get(frame);if(!entry)return
  let doc:Document|null=null;try{doc=frame.contentDocument}catch{}
  if(!force&&doc===entry.doc)return
  entry.stop?.();entry.stop=undefined;entry.doc=doc||undefined
  if(doc)entry.stop=bind(doc)
 }
 const scan=()=>{
  const current=new Set(container.querySelectorAll('iframe'))
  for(const [frame,entry] of frames)if(!current.has(frame)){frame.removeEventListener('load',entry.load);entry.stop?.();frames.delete(frame)}
  for(const frame of current){if(!frames.has(frame)){const load=()=>connect(frame,true);frames.set(frame,{load});frame.addEventListener('load',load)}connect(frame)}
 }
 const observer=new MutationObserver(scan);observer.observe(container,{childList:true,subtree:true});scan()
 return()=>{observer.disconnect();for(const [frame,entry] of frames){frame.removeEventListener('load',entry.load);entry.stop?.()}frames.clear()}
}

/** WebKit can update an iframe selection without notifying its parent document. */
export function observeReaderSelection(container: HTMLElement, changed: () => void): () => void {
 let previous = ''
 const sample = () => {
  const signature = Array.from(container.querySelectorAll('iframe')).map(frame => {
   try {
    const selection = frame.contentWindow?.getSelection() || frame.contentDocument?.getSelection()
    if (!selection?.rangeCount || !selection.toString().trim()) return ''
    const rect = selection.getRangeAt(0).getBoundingClientRect()
    return JSON.stringify([selection.toString(), rect.x, rect.y, rect.width, rect.height])
   } catch { return '' }
  }).concat([(() => {
   const selection = container.ownerDocument.getSelection()
   if (!selection?.rangeCount || !selection.anchorNode || !container.contains(selection.anchorNode)) return ''
   return selection.toString()
  })()]).filter(Boolean).join('|')
  if (signature !== previous) { previous = signature; changed() }
 }
 const timer = window.setInterval(sample, 150)
 return () => window.clearInterval(timer)
}

/** Keep a DOM-only selection while the note textarea takes keyboard focus. */
export function captureReaderSelection(container: HTMLElement): { restore: () => boolean } | null {
 const owners = Array.from(container.querySelectorAll('iframe')).flatMap(frame => {
  try { return frame.contentDocument ? [{doc:frame.contentDocument,frame}] : [] } catch { return [] }
 })
 for (const {doc,frame} of [...owners,{doc:container.ownerDocument,frame:null}]) {
  const selection = doc.defaultView?.getSelection() || doc.getSelection()
  if (!selection?.rangeCount || !selection.toString().trim() || !selection.anchorNode) continue
  if (!frame && !container.contains(selection.anchorNode)) continue
  const range = selection.getRangeAt(0).cloneRange()
  return {restore:() => {
   if (!container.isConnected || !range.commonAncestorContainer.isConnected) return false
   if (frame ? !container.contains(frame) || frame.contentDocument !== doc : !container.contains(range.commonAncestorContainer)) return false
   const current = doc.defaultView?.getSelection() || doc.getSelection()
   if (!current) return false
   current.removeAllRanges();current.addRange(range)
   return true
  }}
 }
 return null
}
