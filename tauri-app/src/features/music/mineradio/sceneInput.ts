const dialogs='.mineradio-detail,[role="dialog"],.beat-modal-mask,.hotkey-modal-mask,.collect-modal-mask,.visual-guide-mask,.arco-modal-container'
/** Closed portals and inactive pages may retain dialog nodes in the document. */
export function hasVisibleMusicDialog(selector=dialogs):boolean{
 return Array.from(document.querySelectorAll<HTMLElement>(selector)).some(dialog=>{
  const visibility=getComputedStyle(dialog).visibility
  if(visibility==='hidden'||visibility==='collapse')return false
  for(let node:HTMLElement|null=dialog;node;node=node.parentElement){
   if(node.hidden||getComputedStyle(node).display==='none')return false
  }
  return true
 })
}
/** Window capture handlers must respect controls before their bubble listeners run. */
export function blocksMusicSceneInput(target:EventTarget|null):boolean{
 if(hasVisibleMusicDialog())return true
 if(!(target instanceof Element))return false
 if(target.closest('input,textarea,select,button,a[href],[role="slider"],.mineradio-visual-console'))return true
 const editable=target.closest('[contenteditable]')
 return !!editable&&editable.getAttribute('contenteditable')!=='false'
}
