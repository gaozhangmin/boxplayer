import {afterEach,expect,it,vi} from 'vitest'
import {IDBFactory} from 'fake-indexeddb'
import {CustomLyricFontLibrary,CUSTOM_FONT_MAX_BYTES,changeFontState,normalizeLyricFont,readFontState,type CustomLyricFont,type CustomFontState,type FontHost} from '@/features/music/mineradio/customLyricFonts'
import {normalizeMusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'
import {archiveCodec,musicFxToSnapshot,snapshotToMusicFx} from '@/features/music/mineradio/visualArchives'
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
const font=(id='test'):CustomLyricFont=>({id,name:'测试字体',bytes:new ArrayBuffer(12),savedAt:1})
const file=(name='my-font.woff2',size=12)=>({name,size,arrayBuffer:async()=>new ArrayBuffer(size)}) as File
function fixture(){
 let stored:unknown={fonts:[]}
 const io={read:vi.fn(async()=>stored),update:vi.fn(async(fn:(value:unknown)=>CustomFontState)=>{stored=fn(stored);return stored as CustomFontState})}
 const face={} as FontFace,faces:FontHost={decode:vi.fn(async()=>face),add:vi.fn(),remove:vi.fn()}
 const registered=new Map<string,FontFace>(),library=new CustomLyricFontLibrary(io,faces,registered)
 return{library,io,faces,registered,get stored(){return stored},set stored(value){stored=value}}
}
it('uploads decoded binary, restores it after restart, removes and recovers without losing the font',async()=>{
 const f=fixture(),key=await f.library.upload(file())
 expect(key).toMatch(/^custom:[a-z0-9]{32}$/)
 expect(f.library.state.fonts[0]).toMatchObject({name:'my font'})
 expect(f.registered.size).toBe(1)
 const restarted=new CustomLyricFontLibrary(f.io,f.faces,new Map())
 await restarted.refresh();expect(restarted.state.fonts).toEqual(f.library.state.fonts)
 await f.library.remove(key.slice(7))
 expect(f.library.state.fonts).toEqual([]);expect(f.faces.remove).toHaveBeenCalledOnce()
 expect(f.library.state.removed?.bytes.byteLength).toBe(12)
 await f.library.restore();expect(f.library.state.fonts).toHaveLength(1);expect(f.library.state.removed).toBeUndefined()
})
it('keeps old records and selection out of failed, malformed, oversized and over-capacity uploads',async()=>{
 const f=fixture();f.stored={fonts:[font()]}
 await expect(f.library.upload(file('music.mp3'))).rejects.toThrow('TTF')
 await expect(f.library.upload(file('huge.ttf',CUSTOM_FONT_MAX_BYTES+1))).rejects.toThrow('3.6')
 vi.mocked(f.faces.decode).mockRejectedValueOnce(Error('bad binary'))
 await expect(f.library.upload(file())).rejects.toThrow('字体无法加载')
 expect(f.io.update).not.toHaveBeenCalled()
 f.io.update.mockRejectedValueOnce(Error('quota'))
 await expect(f.library.upload(file())).rejects.toThrow('quota')
 expect(f.registered.size).toBe(0);expect(readFontState(f.stored).fonts).toEqual([font()])
 const full={fonts:Array.from({length:6},(_,i)=>font(`f${i}`))}
 expect(()=>changeFontState(full,{add:font('extra')})).toThrow('6')
 expect(full.fonts).toHaveLength(6)
 f.stored={fonts:'corrupt'}
 await expect(f.library.upload(file())).rejects.toThrow('保留原数据')
 expect(f.stored).toEqual({fonts:'corrupt'})
})
it('does not register late faces from an earlier refresh after deletion in another window',async()=>{
 const f=fixture();f.stored={fonts:[font()]}
 let finish!:(value:FontFace)=>void
 vi.mocked(f.faces.decode).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 const pending=f.library.refresh();await Promise.resolve()
 f.stored={fonts:[]};await f.library.refresh()
 finish({} as FontFace);await pending
 expect(f.library.state.fonts).toEqual([]);expect(f.faces.add).not.toHaveBeenCalled()
})
it('retains bounded inert custom keys through configuration and MR2 without embedding bytes or URLs',async()=>{
 expect(normalizeLyricFont('url(https://example.com/font)')).toBe('sans')
 expect(normalizeLyricFont('custom:a";bad')).toBe('sans')
 const config=normalizeMusicFxConfig({lyricFont:'custom:test'})
 expect(config.lyricFont).toBe('custom:test')
 const snapshot=musicFxToSnapshot(config)
 const code=await archiveCodec.encode({name:'字体',snapshot})
 const decoded=await archiveCodec.decode(code)
 expect(snapshotToMusicFx(decoded.snapshot).lyricFont).toBe('custom:test')
 expect(JSON.stringify(decoded)).not.toMatch(/bytes|data:|https:/)
})
it('serializes edits from independent database connections and rolls back rejected changes',async()=>{
 vi.resetModules();vi.stubGlobal('indexedDB',new IDBFactory())
 const one=await import('@/features/media/electron/utils/radio/MineradioStorage')
 vi.resetModules()
 const two=await import('@/features/media/electron/utils/radio/MineradioStorage')
 await Promise.all([one.updateMineradioValue('fonts',v=>changeFontState(v,{add:font('one')})),two.updateMineradioValue('fonts',v=>changeFontState(v,{add:font('two')}))])
 expect(readFontState(await one.getMineradioValue('fonts')).fonts.map(f=>f.id).sort()).toEqual(['one','two'])
 await expect(two.updateMineradioValue('fonts',()=>{throw Error('no write')})).rejects.toThrow('no write')
 expect(readFontState(await one.getMineradioValue('fonts')).fonts).toHaveLength(2)
})
