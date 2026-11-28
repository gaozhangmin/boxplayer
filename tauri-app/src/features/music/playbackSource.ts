import type {IPageMusicTrack} from '@/features/media/electron/store/appstore'
const external=/^(?:qq|qqmusic|netease|wangyiyun|wy|kugou|kg|kuwo|qishui|spotify|youtube|bilibili)(?::|$)/i
type MusicSourceIdentity = Partial<IPageMusicTrack> & {provider?: string; type?: string; source?: string}
type MusicFileIdentity = Pick<IPageMusicTrack, 'user_id' | 'drive_id' | 'file_id'>

export function isExternalMusicSource(track: MusicSourceIdentity): boolean {
 return [track.user_id, track.drive_id, track.tokenfrom, track.provider, track.type, track.source]
  .some(value => typeof value === 'string' && external.test(value.trim()))
}

export function selectedMusicTrackIndex(selection: MusicSourceIdentity, tracks: readonly MusicFileIdentity[]): number {
 if (isExternalMusicSource(selection)) return -1
 return tracks.findIndex(track => track.user_id === selection.user_id &&
  track.drive_id === selection.drive_id && track.file_id === selection.file_id)
}
/** Metadata providers may supply titles/artwork; only a BoxPlayer file identity can play. */
export function musicPlaybackSource(track:MusicSourceIdentity,localSourceIds:readonly string[]=[]):'local'|'cloud'|'server'|undefined{
 if(isExternalMusicSource(track))return
 if(!track.user_id||!track.drive_id||!track.file_id)return
 if(track.local_url){
  try{const url=new URL(track.local_url);if(['blob:','file:','mediafile:','asset:'].includes(url.protocol)||url.protocol==='http:'&&url.hostname==='mediafile.localhost')return 'local'}catch{}
  return
 }
 if(localSourceIds.includes(track.user_id)&&track.drive_id===track.user_id&&!track.media_server_id)return 'local'
 if(track.user_id==='local'||track.drive_id==='local')return
 if(track.media_server_id)return track.media_server_item_id?'server':undefined
 return 'cloud' // The native account resolver still validates the exact account/file grant.
}
