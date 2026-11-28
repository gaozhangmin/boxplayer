import {createArchiveCodec,type ArchiveSnapshot} from './archives-upstream'
import {DEFAULT_MUSIC_FX,normalizeMusicFxConfig,type MusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'
export const archiveCodec=createArchiveCodec()
export interface VisualArchive {id:string;name:string;config:MusicFxConfig|null;updatedAt:number;createdAt:number;snapshot?:ArchiveSnapshot}
export const ARCHIVES_CHANGED='boxplayer:visual-archives-changed'
const key='pm.visualFxSlots'
const renames:Partial<Record<keyof MusicFxConfig,string>>={
 visualPreset:'preset',colorTension:'color',bloom:'bloomStrength',shelfMode:'shelf',bloomEnabled:'bloom',cinemaEnabled:'cinema',floatLayerEnabled:'floatLayer',edgeHighlightEnabled:'edge',backCoverEnabled:'backCover',beatGlowEnabled:'lyricGlowBeat',lyricGlowParticlesEnabled:'lyricGlowParticles',lyricCameraLockEnabled:'lyricCameraLock',lyricGlowEnabled:'lyricGlow',lyricSize:'lyricScale',lyricRotateX:'lyricTiltX',lyricRotateY:'lyricTiltY',lyricPrimaryColor:'lyricColor',lyricActiveColor:'lyricHighlightColor'
}
const shared=new Set(archiveCodec.keys)
export function snapshotToMusicFx(snapshot:ArchiveSnapshot):MusicFxConfig {
 const raw:Record<string,unknown>={...DEFAULT_MUSIC_FX}
 for(const host of Object.keys(DEFAULT_MUSIC_FX) as (keyof MusicFxConfig)[]){
  const source=renames[host]||host
  if(shared.has(source)&&snapshot[source]!==undefined)raw[host]=snapshot[source]
 }
 raw.skullPresetEnabled=snapshot.preset===6
 raw.gestureControlEnabled=false // Importing a visual file must not enable camera permissions.
 raw.wallpaperModeEnabled=false
 raw.lyricFontFamily=({sans:'system',hei:'gothic',song:'serif',mono:'mono'} as Record<string,string>)[String(snapshot.lyricFont)]||DEFAULT_MUSIC_FX.lyricFontFamily
 raw.renderQuality=snapshot.performanceBackground==='release'?'release':snapshot.performanceBackground==='keep'?'keep':'auto'
 return normalizeMusicFxConfig(raw)
}
/** Retain upstream-only data when overwriting an imported archive; only known host fields are patched. */
export function musicFxToSnapshot(config:MusicFxConfig,previous?:ArchiveSnapshot):ArchiveSnapshot {
 const raw:ArchiveSnapshot={...(previous||archiveCodec.baseline())}
 for(const host of Object.keys(DEFAULT_MUSIC_FX) as (keyof MusicFxConfig)[]){
  const target=renames[host]||host
  if(shared.has(target))raw[target]=config[host]
 }
 raw.preset=config.skullPresetEnabled?6:config.visualPreset
 raw.lyricFont=config.lyricFont
 raw.performanceBackground=config.renderQuality==='auto'?'auto':config.renderQuality
 return archiveCodec.normalize(raw)!
}
const id=()=>crypto.randomUUID()
export function newVisualArchive(name='新存档'):VisualArchive{return{id:id(),name,config:null,updatedAt:0,createdAt:Date.now()}}
export function readVisualArchives(storage:Pick<Storage,'getItem'>=localStorage):VisualArchive[]{
 const text=storage.getItem(key)
 if(!text)return[]
 const parsed:unknown=JSON.parse(text)
 if(!Array.isArray(parsed))throw Error('视觉存档格式不正确，已保留原数据')
 return parsed.map((value,index)=>{
  if(!value||typeof value!=='object')throw Error('视觉存档格式不正确，已保留原数据')
  const row=value as Partial<VisualArchive>
  if (row.config && (typeof row.config !== 'object' || Array.isArray(row.config))) throw Error('Invalid archive config')
  if (row.snapshot && (typeof row.snapshot !== 'object' || Array.isArray(row.snapshot))) throw Error('Invalid archive snapshot')
  const snapshot=row.snapshot?archiveCodec.normalize(row.snapshot):undefined
  return{id:typeof row.id==='string'?row.id:`legacy-slot-${index}`,name:typeof row.name==='string'?row.name:`存档 ${index+1}`,config:row.config?normalizeMusicFxConfig(row.config):snapshot?snapshotToMusicFx(snapshot):null,updatedAt:Number(row.updatedAt)||0,createdAt:Number(row.createdAt)||Number(row.updatedAt)||0,...(snapshot?{snapshot}:{})}
 })
}
export function saveVisualArchives(archives:VisualArchive[],storage:Pick<Storage,'setItem'>=localStorage){storage.setItem(key,JSON.stringify(archives));window.dispatchEvent(new Event(ARCHIVES_CHANGED))}
export async function importVisualArchive(text:string):Promise<VisualArchive>{
 if(text.length>2_000_000)throw Error('存档文件过大')
 if(text.includes('MR2:')){
  const decoded=await archiveCodec.decode(text)
  return{...newVisualArchive(decoded.name),snapshot:decoded.snapshot,config:snapshotToMusicFx(decoded.snapshot),updatedAt:decoded.savedAt||Date.now()}
 }
 const parsed:unknown=JSON.parse(text)
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('存档格式不正确')
 const row=parsed as Record<string,unknown>
 const source=(row.snapshot||row.config||row) as Record<string,unknown>
 if(!source||typeof source!=='object'||Array.isArray(source))throw Error('存档格式不正确')
 const host=source.version===1
 const recognized=host?Object.keys(DEFAULT_MUSIC_FX).some(k=>k!=='version'&&k in source):archiveCodec.keys.some(k=>k in source)
 if(!recognized)throw Error('没有找到可导入的视觉设置')
 const snapshot=host?musicFxToSnapshot(normalizeMusicFxConfig(source)):archiveCodec.normalize(source)!
 return{...newVisualArchive(typeof row.name==='string'?row.name.slice(0,28):'导入存档'),snapshot,config:host?normalizeMusicFxConfig({...source,wallpaperModeEnabled:false,gestureControlEnabled:false}):snapshotToMusicFx(snapshot),updatedAt:Date.now()}
}
