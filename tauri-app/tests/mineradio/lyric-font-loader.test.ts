import {expect,it,vi} from 'vitest'
import {flushPromises} from '@vue/test-utils'
import {LyricFontLoader} from '@/features/music/mineradio/LyricFontLoader'
it('rebuilds after genuine font loading and ignores late selections, duplicates and disposal',async()=>{
 const requests:((faces:FontFace[])=>void)[]=[],load=vi.fn(()=>new Promise<FontFace[]>(resolve=>requests.push(resolve)))
 const ready=vi.fn(),loader=new LyricFontLoader({load,check:()=>false},ready)
 loader.request('700 128px A','甲');loader.request('700 128px A','甲');expect(load).toHaveBeenCalledOnce()
 loader.request('900 128px B','乙')
 requests[0]([{} as FontFace]);await flushPromises();expect(ready).not.toHaveBeenCalled()
 requests[1]([{} as FontFace]);await flushPromises();expect(ready).toHaveBeenCalledOnce()
 loader.request('900 128px B','丙');loader.dispose();requests[2]([{} as FontFace]);await flushPromises()
 expect(ready).toHaveBeenCalledOnce()
})
it('uses available fonts without extra loading and tolerates absent or failed font APIs',async()=>{
 const ready=vi.fn(),load=vi.fn(async()=>[])
 new LyricFontLoader({load,check:()=>true},ready).request('700 128px A','abc')
 expect(load).not.toHaveBeenCalled()
 new LyricFontLoader(undefined,ready).request('700 128px A','abc')
 const failing=new LyricFontLoader({load:()=>Promise.reject(Error('bad font')),check:()=>false},ready)
 failing.request('700 128px A','abc');await flushPromises();expect(ready).not.toHaveBeenCalled()
})
