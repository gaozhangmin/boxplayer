import {beforeEach,expect,it,vi} from 'vitest'
import {playSource} from '@/features/sources/drivers'
import {networkSidecarParent} from '@/features/player/subtitleCandidates'
import {nativeCall} from '@/platform/native'
import type {Account,SourceEntry} from '@/features/sources/contracts'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(async()=>true)}))
beforeEach(() => vi.clearAllMocks())
it('passes the visible playable siblings in order with the selected index, without eager link requests',async()=>{
 const entries:SourceEntry[]=[{id:'folder',name:'folder',isDirectory:true,playable:false,size:0},...['a','b'].map(id=>({id,name:id+'.mp4',isDirectory:false,playable:true,size:10}))]
 await playSource({id:'server',providerId:'jellyfin'} as Account,entries[2]!,entries)
 expect(nativeCall).toHaveBeenCalledTimes(1);expect(nativeCall).toHaveBeenCalledWith('player_open_source_queue',{accountId:'server',entries:[{fileId:'a',title:'a.mp4'},{fileId:'b',title:'b.mp4'}],index:1})
})

it.each([
 ['smb', 'network:/Season 1/Show.mp4', 'network:/Season 1'],
 ['nfs', 'network:/Season 1/Show.mp4', 'network:/Season 1'],
 ['ftp', 'network:/Show.mp4', 'network:/'],
 ['webdav', 'https://example.test/dav/Season%201/Show.mp4', 'https://example.test/dav/Season%201/'],
 ['alist', '/Shows/Season 1/Show.mp4', '/Shows/Season 1'],
])('uses the actual parent for %s file identities', (provider, fileId, parent) => {
 expect(networkSidecarParent(provider, fileId)).toBe(parent)
})

it('rediscovers sidecars when continuing a network file with no current directory list', async () => {
 const entry = {id: 'network:/S1/Show.mp4', name: 'Show.mp4', isDirectory: false, playable: true, size: 10}
 const account = {id: 'source', providerId: 'smb'} as Account
 vi.mocked(nativeCall).mockResolvedValueOnce({entries: [
  {id: 'network:/S1/Show.en.srt', name: 'Show.en.srt', isDirectory: false},
  {id: 'network:/S2/Show.en.srt', name: 'Show.en.srt', isDirectory: false},
  {id: 'network:/S1/Show2.srt', name: 'Show2.srt', isDirectory: false},
 ]})
 await playSource(account, entry)
 expect(nativeCall).toHaveBeenNthCalledWith(1, 'network_share_list', {accountId: 'source', parent: 'network:/S1'})
 expect(nativeCall).toHaveBeenNthCalledWith(2, 'player_open_source_queue', {
  accountId: 'source', index: 0, entries: [{fileId: entry.id, title: entry.name,
   subtitles: [{fileId: 'network:/S1/Show.en.srt', title: 'Show.en.srt'}]}],
 })
})

it('opens a mounted playlist with saved file identities and the actual filenames for subtitles', async () => {
 const entry=(id:string,name:string,isDirectory=false,playable=false)=>({id,name,isDirectory,playable,size:50})
 const account = {id:'nas',providerId:'smb'} as Account
 const manifest = entry('network:/Video/Films.m3u8','Films.m3u8')
 vi.mocked(nativeCall)
  .mockResolvedValueOnce([{parts:['Season 1','A.mkv'],title:'First'}, {parts:['B.mp4'],title:null}, {parts:['Missing.mp4'],title:null}])
  .mockResolvedValueOnce({entries:[entry('network:/Video/Season 1','Season 1',true),entry('network:/Video/B.mp4','B.mp4',false,true)]})
  .mockResolvedValueOnce({entries:[entry('network:/Video/Season 1/A.mkv','A.mkv',false,true),entry('network:/Video/Season 1/A.en.srt','A.en.srt')]})
 await playSource(account,manifest)
 expect(nativeCall).toHaveBeenNthCalledWith(1,'source_video_playlist_references',{accountId:'nas',fileId:manifest.id})
 expect(nativeCall).toHaveBeenNthCalledWith(4,'player_open_source_queue',{accountId:'nas',index:0,entries:[
  {fileId:'network:/Video/Season 1/A.mkv',title:'First',subtitles:[{fileId:'network:/Video/Season 1/A.en.srt',title:'A.en.srt'}]},
  {fileId:'network:/Video/B.mp4',title:'B.mp4',subtitles:[]},
 ]})
})

it('drops the mounted playlist after navigation changes', async () => {
 const account = {id:'nas',providerId:'ftp'} as Account
 const manifest = {id:'network:/Films.m3u',name:'Films.m3u',isDirectory:false,playable:false,size:50}
 vi.mocked(nativeCall).mockResolvedValueOnce([{parts:['Movie.mp4'],title:null}])
 await playSource(account,manifest,undefined,()=>false)
 expect(nativeCall).toHaveBeenCalledTimes(1)
})
