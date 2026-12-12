import {expect,it,vi} from 'vitest'
vi.mock('pdfjs-dist/build/pdf.worker.js?url',()=>({default:'test-pdf-worker.js'}))
import {applyDoublePageCss,createReaderTextLayer,getReaderCover} from '@/features/media/electron/utils/bookReader'
it('keeps exactly one pagination owner when switching single/double modes and removes legacy nested columns',()=>{
 const container=document.createElement('div'),frame=document.createElement('iframe');container.append(frame);document.body.append(container)
 try{const doc=frame.contentDocument!;doc.body.style.cssText='column-width:420px;column-gap:70px;width:910px;height:100%;column-fill:auto'
 const original=doc.body.style.cssText;doc.documentElement.style.setProperty('column-count','2');doc.documentElement.style.setProperty('column-width','420px');doc.documentElement.setAttribute('data-boxplayer-double-page','true')
 const old=doc.createElement('style');old.id='kookit-double-page-override';old.textContent='html{column-count:2!important}';doc.head.append(old)
 for(const mode of ['double','single','double','scroll']){applyDoublePageCss(container,mode);expect(doc.body.style.cssText).toBe(original);expect(doc.documentElement.style.columnCount).toBe('');expect(doc.getElementById('kookit-double-page-override')).toBeNull();expect(doc.documentElement.hasAttribute('data-boxplayer-double-page')).toBe(false)}
 }finally{container.remove()}
})

it('waits for the installed PDF text renderer so selection completes instead of silently rendering only the canvas',async()=>{
 let done!:()=>void;const task=new Promise<void>(resolve=>{done=resolve}),render=vi.fn(()=>({promise:task}))
 const Layer=createReaderTextLayer(render),options={container:document.createElement('div')},pending=new Layer(options).render()
 expect(render).toHaveBeenCalledOnce();expect(render).toHaveBeenCalledWith(options);expect(pending).toBe(task);done();await pending
})
it('handles coverless TXT and EPUB without calling metadata extractors, and retains genuine embedded EPUB artwork',async()=>{
 const getMetadata=vi.fn(async()=>({cover:'generic-cover'}))
 expect(await getReaderCover('TXT',{getMetadata})).toBeNull()
 expect(await getReaderCover('EPUB',{book:{getCover:async()=>null},getMetadata})).toBeNull()
 expect(getMetadata).not.toHaveBeenCalled()
 expect(await getReaderCover('EPUB',{book:{getCover:async()=>new Blob(['abc'],{type:'image/png'})},getMetadata})).toBe('data:image/png;base64,YWJj')
 expect(await getReaderCover('MOBI',{getMetadata})).toBe('generic-cover')
})
