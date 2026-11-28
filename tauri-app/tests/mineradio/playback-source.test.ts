import {expect,it} from 'vitest'
import {musicPlaybackSource} from '@/features/music/playbackSource'
import {isDownloadableMusicTrack,musicTrackToDownloadFile} from '@/features/media/electron/utils/musicDownload'
const file={user_id:'owned-account',drive_id:'drive',file_id:'file',parent_file_id:'root',file_name:'Song.flac'}
it('requires a downloadable owned cloud source even at the download conversion boundary',()=>{
 expect(musicTrackToDownloadFile(file)).toMatchObject({user_id:file.user_id,file_id:file.file_id,name:file.file_name})
 for(const blocked of [
  {...file,source:'wy'},
  {...file,user_id:'qq'},
  {...file,user_id:'local',drive_id:'local',local_url:'blob:local'},
  {...file,media_server_id:'server',media_server_item_id:'item'}
 ])expect(()=>musicTrackToDownloadFile(blocked)).toThrow()
})
it.each(['wy','kg','qq'])('rejects legacy %s source markers even when merged with owned-looking fields',source=>{
 const track={...file,source}
 expect(musicPlaybackSource(track)).toBeUndefined()
 expect(musicPlaybackSource({...track,local_url:'blob:forged-audio'})).toBeUndefined()
 expect(musicPlaybackSource({...track,media_server_id:'server',media_server_item_id:'item'})).toBeUndefined()
 expect(isDownloadableMusicTrack(track)).toBe(false)
})
it.each(['wy','kg'])('rejects SDK %s identifiers as source identities',provider=>{
 for(const field of ['user_id','drive_id','tokenfrom','provider','type'])expect(musicPlaybackSource({...file,[field]:provider})).toBeUndefined()
 expect(musicPlaybackSource({...file,metadata_provider:provider} as any)).toBe('cloud')
})
it('permits owned file identities while keeping metadata-only matches out',()=>{
 expect(musicPlaybackSource(file)).toBe('cloud')
 expect(musicPlaybackSource({...file,metadata_provider:'qq'} as any)).toBe('cloud')
 expect(musicPlaybackSource({...file,media_server_id:'server',media_server_item_id:'file'})).toBe('server')
 expect(musicPlaybackSource({...file,user_id:'local',drive_id:'local',local_url:'blob:local-file'})).toBe('local')
 expect(musicPlaybackSource({file_id:'qq-result'})).toBeUndefined()
})
it.each(['qq','netease','kugou','kuwo','qishui','spotify'])('denies %s tracks for playback and downloads even if a URL was supplied',provider=>{
 const track={...file,user_id:provider,drive_id:provider,local_url:'https://cdn.invalid/song.flac'}
 expect(musicPlaybackSource(track)).toBeUndefined();expect(isDownloadableMusicTrack({...file,user_id:provider})).toBe(false)
 expect(musicPlaybackSource({...file,provider,local_url:'blob:forged-platform-audio'})).toBeUndefined()
})
it('refuses raw external audio masquerading as a local file and unresolved local identities',()=>{
 expect(musicPlaybackSource({...file,local_url:'https://cdn.invalid/song.flac'})).toBeUndefined()
 expect(musicPlaybackSource({...file,user_id:'local',drive_id:'local'})).toBeUndefined()
 expect(musicPlaybackSource({...file,local_url:'http://mediafile.localhost/opaque'})).toBe('local')
})

it('recognizes registered native folders without turning metadata or external URLs into local grants',()=>{
 const track={...file,user_id:'folder-grant',drive_id:'folder-grant',file_id:'nested/song.wav'}
 expect(musicPlaybackSource(track,['folder-grant'])).toBe('local')
 expect(musicPlaybackSource(track)).toBe('cloud')
 expect(musicPlaybackSource({...track,drive_id:'other'},['folder-grant'])).toBe('cloud')
 expect(musicPlaybackSource({...track,provider:'qq'},['folder-grant'])).toBeUndefined()
 expect(musicPlaybackSource({...track,local_url:'https://cdn.invalid/audio'},['folder-grant'])).toBeUndefined()
 expect(musicPlaybackSource({...track,file_id:''},['folder-grant'])).toBeUndefined()
})
