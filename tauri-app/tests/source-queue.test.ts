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
