import {nativeCall} from '@/platform/native'
import type {IPageMusicTrack} from './electron/store/appstore'
export async function chooseLocalMusic():Promise<IPageMusicTrack[]>{
 const files=await nativeCall<Array<{name:string;url:string;size:number}>>('media_choose_audio'),tracks:IPageMusicTrack[]=[]
 for(const file of files){const track:IPageMusicTrack={user_id:'local',drive_id:'local',file_id:file.url,parent_file_id:'local',file_name:file.name,ext:file.name.split('.').pop()||'',size:file.size,category:'audio',icon:'',thumbnail:'',description:'本地音乐',encType:'',password:'',local_url:file.url}
 tracks.push(track)}return tracks
}
