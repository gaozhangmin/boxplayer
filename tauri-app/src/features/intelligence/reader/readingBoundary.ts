import {ReaderCfi} from './readerCfi.js'
import type {ChunkRow} from '@/features/media/electron/services/reedy/types'
import type {BookAIContextSource,ChatMessage} from '@/features/media/electron/utils/bookAI'
import type {BookReaderPosition} from '@/features/media/electron/utils/bookReaderState'

export function protectedReaderHistory(messages:ChatMessage[],bound:number|null,protectedMode:boolean):ChatMessage[]{
 if(!protectedMode)return messages
 return messages.filter(message=>message.role==='user'||(bound!==null&&typeof message.readBound==='number'&&Number.isSafeInteger(message.readBound)&&message.readBound>=0&&message.readBound<=bound))
}

/** Bound a query by application reading state, never by a model-provided value.
 * If the current paragraph cannot be located, only preceding chapters qualify. */
export function readingBoundary(chunks:ChunkRow[],source:BookAIContextSource):number|null {
 const position=source.currentPosition as BookReaderPosition|undefined
 const section=Number(position?.chapterDocIndex)
 if(!position||!Number.isInteger(section)||section<0)return null
 let end=position.cfi
 if(!end&&position.text){
  const doc=source.chapters.find(chapter=>chapter.index===section)?.doc
  if(doc)end=cfiAtTextEnd(doc,position.text)
 }
 let anchor:ReaderCfi|undefined
 try{if(end)anchor=new ReaderCfi(end)}catch{}
 let bound:number|null=null
 for(const chunk of chunks){
  let read=chunk.section_index<section
  if(chunk.section_index===section&&anchor){try{read=ReaderCfi.compare(new ReaderCfi(chunk.end_cfi),anchor)<=0}catch{}}
  if(read)bound=Math.max(bound??-1,chunk.position_index)
 }
 return bound
}

export function cfiAtTextEnd(doc:Document,text:string):string|undefined {
 const nodes:Text[]=[];const root=doc.body||doc.documentElement
 const walker=doc.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode(node){
  for(let parent=node.parentElement;parent;parent=parent.parentElement)if(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE'].includes(parent.tagName.toUpperCase())||parent.classList.contains('cfi-inert'))return NodeFilter.FILTER_REJECT
  return NodeFilter.FILTER_ACCEPT
 }})
 let node:Node|null;while(node=walker.nextNode())nodes.push(node as Text)
 const raw=nodes.map(node=>node.data).join(''),normalized:string[]=[],offsets:number[]=[]
 for(let i=0;i<raw.length;i++){const c=raw[i];if(/\s/.test(c)){if(normalized.at(-1)===' ')continue;normalized.push(' ')}else normalized.push(c);offsets.push(i)}
 const quote=text.replace(/\s+/g,' ').trim();if(!quote)return
 const at=normalized.join('').indexOf(quote);if(at<0)return
 let offset=offsets[at+quote.length-1]+1
 for(const node of nodes){if(offset<=node.length)return ReaderCfi.generate(node,offset);offset-=node.length}
}
