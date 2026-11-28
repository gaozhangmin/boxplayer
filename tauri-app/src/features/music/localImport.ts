import type {IPageMusicTrack} from '@/features/media/electron/store/appstore'
import type {IMusicTrack} from '@/features/media/electron/types/music'
import {musicPlaybackSource} from './playbackSource'
import {musicTrackKey} from '@/features/media/electron/utils/musicPlayerStorage'

export async function persistLocalMusic(tracks:IPageMusicTrack[],save:(rows:IMusicTrack[])=>Promise<void>):Promise<IPageMusicTrack[]>{
 if(tracks.some(track=>track.user_id!=='local'||track.drive_id!=='local'||musicPlaybackSource(track)!=='local'))throw Error('Only selected local audio can be imported')
 const now=Date.now()
 const rows=[...new Map(tracks.map(track=>{const id=musicTrackKey(track);return [id,{...track,id,ext:track.ext||track.file_name.split('.').pop()||'',size:track.size||0,category:'audio',scanned_at:now} satisfies IMusicTrack]})).values()]
 await save(rows)
 return rows.map(track=>({...track,library_track_id:track.id}))
}
