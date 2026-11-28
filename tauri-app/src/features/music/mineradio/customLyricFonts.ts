import {createBuiltinLyricFontRuntime,normalizeBuiltinLyricFont,type BuiltinLyricFont} from './lyric-display-upstream'
import {getMineradioValue,updateMineradioValue} from '@/features/media/electron/utils/radio/MineradioStorage'

export type LyricFontKey=BuiltinLyricFont|`custom:${string}`
export const CUSTOM_FONT_LIMIT=6,CUSTOM_FONT_MAX_BYTES=Math.floor(3.6*1024*1024)
const storeKey='lyric-custom-fonts-v1'
export interface CustomLyricFont {id:string;name:string;bytes:ArrayBuffer;savedAt:number}
export interface CustomFontState {fonts:CustomLyricFont[];removed?:CustomLyricFont}
export function normalizeLyricFont(value:unknown,fallback:BuiltinLyricFont='sans'):LyricFontKey{
  return typeof value==='string'&&/^custom:[a-z0-9_-]{1,32}$/i.test(value)?value as LyricFontKey:normalizeBuiltinLyricFont(value,fallback)
}
export function readFontState(value:unknown):CustomFontState{
  if(value==null)return{fonts:[]}
  const state=value as CustomFontState
  const valid=(font:CustomLyricFont)=>font&&/^[a-z0-9_-]{1,32}$/i.test(font.id)&&typeof font.name==='string'&&font.name.length<=18&&font.bytes instanceof ArrayBuffer&&font.bytes.byteLength>0&&font.bytes.byteLength<=CUSTOM_FONT_MAX_BYTES&&Number.isFinite(font.savedAt)
  if(!Array.isArray(state.fonts)||state.fonts.length>CUSTOM_FONT_LIMIT||!state.fonts.every(valid)||new Set(state.fonts.map(f=>f.id)).size!==state.fonts.length||(state.removed!==undefined&&!valid(state.removed)))throw Error('字体记录无法读取，已保留原数据')
  return state
}
export function changeFontState(value:unknown,action:{add:CustomLyricFont}|{remove:string}|{restore:true}):CustomFontState{
  const state=readFontState(value)
  if('remove'in action){const removed=state.fonts.find(f=>f.id===action.remove);return removed?{fonts:state.fonts.filter(f=>f.id!==action.remove),removed}:state}
  const font='add'in action?action.add:state.removed
  if(!font)return state
  if(state.fonts.length>=CUSTOM_FONT_LIMIT)throw Error('最多保存 6 款字体，请先移除一款')
  return readFontState({fonts:[font,...state.fonts],...('add'in action&&state.removed?{removed:state.removed}:{})})
}

const loaded=new Map<string,FontFace>()
const family=(id:string)=>`MineradioCustomLyricFont-${id}`
export function createLyricFontRuntime(key:LyricFontKey,weight:number){
  const builtin=createBuiltinLyricFontRuntime(normalizeBuiltinLyricFont(key),weight)
  const id=key.startsWith('custom:')?key.slice(7):''
  return {weight:builtin.weight,stack:()=>id&&loaded.has(id)?`"${family(id)}","Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif`:builtin.stack()}
}
export interface FontHost {decode:(font:CustomLyricFont)=>Promise<FontFace>;add:(font:FontFace)=>void;remove:(font:FontFace)=>void}
const host:FontHost={decode:font=>new FontFace(family(font.id),font.bytes).load(),add:font=>document.fonts.add(font),remove:font=>document.fonts.delete(font)}
/** No external URL is accepted; decoded binary stays in the app's IndexedDB. */
export class CustomLyricFontLibrary {
  state:CustomFontState={fonts:[]}
  private revision=0
  constructor(private io={read:()=>getMineradioValue<unknown>(storeKey),update:(fn:(value:unknown)=>CustomFontState)=>updateMineradioValue(storeKey,fn)},private faces:FontHost=host,private registered=loaded){}
  async refresh(){
    const revision=++this.revision,state=readFontState(await this.io.read())
    const decoded=await Promise.all(state.fonts.map(async font=>({font,face:this.registered.get(font.id)||await this.faces.decode(font)})))
    if(revision!==this.revision)return
    for(const[id,face]of this.registered)if(!state.fonts.some(f=>f.id===id)){this.faces.remove(face);this.registered.delete(id)}
    for(const{font,face}of decoded){if(!this.registered.has(font.id)){this.faces.add(face);this.registered.set(font.id,face)}}
    this.state=state
  }
  async upload(file:File){
    if(!/\.(ttf|otf|woff2?)$/i.test(file.name))throw Error('请选择 TTF、OTF、WOFF 或 WOFF2 字体')
    if(!file.size||file.size>CUSTOM_FONT_MAX_BYTES)throw Error('字体文件需小于 3.6 MB')
    const font:CustomLyricFont={id:crypto.randomUUID().replaceAll('-',''),name:(file.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim()||'自定义字体').slice(0,18),bytes:await file.arrayBuffer(),savedAt:Date.now()}
    try{await this.faces.decode(font)}catch{throw Error('字体无法加载，请换一个文件')} // Decode before touching durable data or selection.
    await this.io.update(value=>changeFontState(value,{add:font}))
    await this.refresh()
    return `custom:${font.id}` as LyricFontKey
  }
  async remove(id:string){await this.io.update(value=>changeFontState(value,{remove:id}));await this.refresh()}
  async restore(){await this.io.update(value=>changeFontState(value,{restore:true}));await this.refresh()}
}
