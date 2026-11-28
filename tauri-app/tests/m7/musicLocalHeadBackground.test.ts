import { expect, it, vi } from 'vitest'
import { isLocalAudioURL, scheduleLocalTrackHeads } from '@/features/media/electron/utils/musicHeadMetadata'

it('extracts local file tags after import without reading a remote item', async () => {
  const read = vi.fn().mockResolvedValue({size:4194304,version:'fixture',base64:'AA=='})
  vi.stubGlobal('window', {WebReadMusicLocal:read})
  vi.stubGlobal('Worker', class {
    onmessage: any; onerror: any; terminate() {}
    postMessage(data: any) { queueMicrotask(() => this.onmessage({data:{id:data.id,result:{status:'parsed',tags:{title:'Local tags'}}}})) }
  })
  const local = {user_id:'local',file_id:'local-file',local_url:'http://mediafile.localhost/audio'} as any
  try {
    scheduleLocalTrackHeads([local,{user_id:'drive',file_id:'remote',local_url:'https://example.test/song'} as any])
    await vi.waitFor(() => expect(local.local_tag_version).toBe(1))
    expect(local.title).toBe('Local tags')
    expect(read).toHaveBeenCalledTimes(2)
    expect(isLocalAudioURL('https://example.test/song')).toBe(false)
    expect(isLocalAudioURL('file://nas/share/song')).toBe(false)
  } finally { vi.unstubAllGlobals() }
})
