import { beforeEach, expect, it, vi } from 'vitest'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
import { nativeCall } from '@/platform/native'
beforeEach(()=>{vi.resetModules();vi.resetAllMocks()})
it('serializes native calls, caches results and skips obsolete queued generations',async()=>{
 const {localThumbnail}=await import('@/features/files/thumbnails')
 let resolve!:(value:string)=>void;let active=true
 vi.mocked(nativeCall).mockImplementationOnce(()=>new Promise<string>(done=>{resolve=done}) as never).mockResolvedValue('data:image/png;base64,c2Vjb25k')
 const first=localThumbnail('source','first',()=>true),obsolete=localThumbnail('source','old',()=>active),second=localThumbnail('source','second',()=>true)
 await Promise.resolve();expect(nativeCall).toHaveBeenCalledTimes(1);active=false;resolve('data:image/png;base64,Zmlyc3Q=')
 expect(await first).toContain('Zmlyc3Q=');expect(await obsolete).toBeNull();expect(await second).toContain('c2Vjb25k');expect(nativeCall).toHaveBeenCalledTimes(2)
 expect(await localThumbnail('source','first',()=>true)).toContain('Zmlyc3Q=');expect(nativeCall).toHaveBeenCalledTimes(2)
 expect(nativeCall).toHaveBeenLastCalledWith('local_thumbnail',{sourceId:'source',relativePath:'second'})
})
it('keeps one native slot occupied until completion even when the current row disappears',async()=>{
 const {localThumbnail}=await import('@/features/files/thumbnails');let finish!:()=>void,active=true
 vi.mocked(nativeCall).mockImplementationOnce(()=>new Promise<null>(done=>{finish=()=>done(null)}) as never).mockResolvedValue(null)
 const old=localThumbnail('source','old',()=>active);await Promise.resolve();active=false;const next=localThumbnail('source','next',()=>true);await Promise.resolve();expect(nativeCall).toHaveBeenCalledTimes(1);finish();await old;await next;expect(nativeCall).toHaveBeenCalledTimes(2)
})
it('releases the queue after errors and accepts only bounded native image data',async()=>{
 const {localThumbnail}=await import('@/features/files/thumbnails');vi.mocked(nativeCall).mockRejectedValueOnce(new Error('THUMBNAIL_BUSY')).mockResolvedValueOnce('https://provider.example/image?token=private').mockResolvedValueOnce('data:image/png;base64,b2s=')
 expect(await localThumbnail('source','busy',()=>true)).toBeNull();expect(await localThumbnail('source','unexpected-url',()=>true)).toBeNull();expect(await localThumbnail('source','valid',()=>true)).toBe('data:image/png;base64,b2s=')
})
it('serializes remote artwork and extraction and drops obsolete queued rows', async () => {
 const {remoteThumbnail, sourceArtwork} = await import('@/features/files/thumbnails')
 let release!: (value: string) => void
 let active = true
 vi.mocked(nativeCall)
  .mockImplementationOnce(() => new Promise<string>(done => {release = done}) as never)
  .mockResolvedValueOnce('data:image/png;base64,cmVtb3Rl')
 const artwork = sourceArtwork('account', 'poster', '', () => true)
 const obsolete = remoteThumbnail('account', 'obsolete', () => active)
 const remote = remoteThumbnail('account', 'file', () => true)
 await Promise.resolve()
 expect(nativeCall).toHaveBeenCalledTimes(1)
 active = false
 release('data:image/png;base64,YXJ0')
 await artwork
 expect(await obsolete).toBeNull()
 expect(await remote).toBe('data:image/png;base64,cmVtb3Rl')
 expect(nativeCall).toHaveBeenCalledTimes(2)
 expect(nativeCall).toHaveBeenLastCalledWith('source_thumbnail',{sourceId:'account',fileId:'file',local:false})
})

it('serializes legacy frame requests with local metadata previews', async () => {
 const {getLocalVideoPreview} = await import('@/features/files/adapters/localVideoPreview')
 const {localThumbnail} = await import('@/features/files/thumbnails')
 const png = 'data:image/png;base64,cHJldmlldw=='
 const metadata = {thumbnail:png,duration:60,width:3840,height:2160,hdr:true,dolbyVision:false}
 let release!: (value: typeof metadata) => void
 vi.mocked(nativeCall)
  .mockImplementationOnce(() => new Promise(done => {release = done}) as never)
  .mockResolvedValueOnce(png)
 const preview = getLocalVideoPreview(JSON.stringify(['local','metadata.mp4']))
 const thumbnail = localThumbnail('local','legacy.mp4',()=>true)
 await Promise.resolve()
 expect(nativeCall).toHaveBeenCalledTimes(1)
 release(metadata)
 expect(await preview).toEqual(metadata)
 expect(await thumbnail).toBe(png)
 expect(nativeCall).toHaveBeenLastCalledWith('local_thumbnail',{sourceId:'local',relativePath:'legacy.mp4'})
})

it.each(['source_artwork', 'source_thumbnail'] as const)(
 'completes local previews while %s is still waiting for the network',
 async command => {
  const {getLocalVideoPreview} = await import('@/features/files/adapters/localVideoPreview')
  const {localThumbnail, remoteThumbnail, sourceArtwork} = await import('@/features/files/thumbnails')
  const png = 'data:image/png;base64,cHJldmlldw=='
  const metadata = {thumbnail:png,duration:60,width:3840,height:2160,hdr:true,dolbyVision:false}
  let release!: (value: null) => void
  const waiting = new Promise<null>(resolve => {release = resolve})
  vi.mocked(nativeCall).mockImplementation((name) => {
   if (name === command) return waiting as never
   return Promise.resolve(name === 'local_video_preview' ? metadata : png) as never
  })
  const remote = command === 'source_artwork'
   ? sourceArtwork('account','video','',()=>true)
   : remoteThumbnail('account','video',()=>true)
  const preview = getLocalVideoPreview(JSON.stringify(['local','metadata.mp4']))
  const thumbnail = localThumbnail('local','legacy.mp4',()=>true)
  const complete = vi.fn()
  const local = Promise.all([preview, thumbnail]).then(complete)
  try {
   // The remote call remains unresolved during both real local entry points.
   await vi.waitFor(() => expect(complete).toHaveBeenCalledWith([metadata, png]), {timeout:250})
   expect(nativeCall).toHaveBeenNthCalledWith(1, command, expect.any(Object))
  } finally {
   release(null)
   await Promise.all([remote, local])
  }
 },
)
