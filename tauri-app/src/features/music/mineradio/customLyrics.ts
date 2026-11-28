import {getMineradioValue,setMineradioValue,setMineradioValues} from '@/features/media/electron/utils/radio/MineradioStorage'

type Entry={text:string;deleted?:boolean;updatedAt:number;source:string}
export type LyricSource='original'|'custom'
export function lyricSourcePreferenceKey(key:string){return 'pm.lyricSource.'+key}
export async function readLyricSourcePreference(key:string):Promise<LyricSource>{
  const mode=await getMineradioValue<LyricSource>(lyricSourcePreferenceKey(key))
  if(mode!==null&&mode!=='original'&&mode!=='custom')throw new Error('Invalid lyric source preference')
  return mode||'custom'
}
export async function saveLyricSourcePreference(key:string,mode:LyricSource){
  await setMineradioValue(lyricSourcePreferenceKey(key),mode)
}
/** Legacy text stays intact until a durable explicit save or tombstone supersedes it. */
export async function readCustomLyrics(key:string):Promise<string>{
  const entry=await getMineradioValue<Entry>(key)
  if(entry!==null){
    if(typeof entry.text!=='string')throw new Error('Invalid custom lyrics')
    return entry.deleted?'':entry.text
  }
  return localStorage.getItem(key)||''
}
export async function saveCustomLyrics(key:string,text:string){
  await setMineradioValues([[key,{text,updatedAt:Date.now(),source:'custom'} satisfies Entry],[lyricSourcePreferenceKey(key),'custom']])
}
export async function removeCustomLyrics(key:string){
  // A committed tombstone also prevents an old localStorage copy from returning.
  await setMineradioValues([[key,{text:'',deleted:true,updatedAt:Date.now(),source:'custom'} satisfies Entry],[lyricSourcePreferenceKey(key),'original']])
}
