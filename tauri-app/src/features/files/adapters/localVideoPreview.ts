import {nativeCall} from '@/platform/native'
import {serializeLocalPreview} from '../thumbnails'
export interface LocalVideoPreview {thumbnail:string;duration:number;height:number;width?:number;hdr?:boolean;dolbyVision?:boolean}
const empty=():LocalVideoPreview=>({thumbnail:'',duration:0,height:0})
const previews=new Map<string,LocalVideoPreview>()
let characters=0
export async function getLocalVideoPreview(path:string,active:()=>boolean=()=>true):Promise<LocalVideoPreview>{
 try{
  const reference:unknown=JSON.parse(path)
  if(!Array.isArray(reference)||reference.length!==2||!reference.every(value=>typeof value==='string'))return empty()
  const [sourceId,relativePath]=reference as [string,string]
  return await serializeLocalPreview(async()=>{
   if(!active())return empty();if(previews.has(path))return previews.get(path)!
   const value=await nativeCall<LocalVideoPreview>('local_video_preview',{sourceId,relativePath})
   if(!value||typeof value.thumbnail!=='string'||(value.thumbnail!==''&&!value.thumbnail.startsWith('data:image/png;base64,'))||value.thumbnail.length>1400000||![value.duration,value.height,value.width??0].every(n=>Number.isFinite(n)&&n>=0))return empty()
   if(!value.thumbnail)return value
   previews.set(path,value);characters+=value.thumbnail.length
   while(previews.size>128||characters>8*1024*1024){const oldest=previews.keys().next().value!;characters-=previews.get(oldest)!.thumbnail.length;previews.delete(oldest)}
   return value
  })
 }catch{return empty()}
}
export function previewFileName(path:string){try{return (JSON.parse(path) as [string,string])[1]}catch{return path}}
