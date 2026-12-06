import {expect,it,vi} from 'vitest'
vi.mock('@/platform/native',()=>({isNative:()=>true,nativeCall:vi.fn()}))
import {serverArtwork} from '@/features/sources/serverMetadata'
import {nativeCall} from '@/platform/native'
it('uses an account-bound native cache and creates only a local Blob URL',async()=>{vi.stubGlobal('URL',class extends URL{static createObjectURL=vi.fn(()=> 'blob:synthetic-artwork')});vi.mocked(nativeCall).mockResolvedValue('data:image/png;base64,iVBORw0KGgo=');const account={id:'server-a',providerId:'jellyfin' as const,name:'Fixture',baseUrl:'https://fixture.invalid',authOrigins:[]};expect(await serverArtwork(account,'Items/a/Images/Primary?tag=v1')).toBe('blob:synthetic-artwork');expect(nativeCall).toHaveBeenCalledWith('server_artwork',{accountId:'server-a',path:'Items/a/Images/Primary?tag=v1'});await expect(serverArtwork(account,'https://other.invalid/image')).rejects.toThrow();vi.unstubAllGlobals()})

it('cancels the same native poster request and skips decoding obsolete bytes', async () => {
 const createObjectURL = vi.fn()
 vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL })
 const account = { id: 'server-a', providerId: 'jellyfin' as const, name: 'Fixture',
  baseUrl: 'https://fixture.invalid', authOrigins: [] }
 const controller = new AbortController()
 let finish!: (value: string) => void
 const stop = vi.mocked(nativeCall)
 stop.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve }))
 stop.mockResolvedValueOnce(true)
 try {
  const request = serverArtwork(account, 'Items/a/Images/Primary', controller.signal)
  const requestId = stop.mock.calls[0]?.[1]?.requestId
  expect(requestId).toEqual(expect.any(String))
  controller.abort()
  expect(stop).toHaveBeenCalledWith('http_cancel', { requestId })
  finish('data:image/png;base64,iVBORw0KGgo=')
  await expect(request).rejects.toMatchObject({ name: 'AbortError' })
  await expect(serverArtwork(account, 'Items/b/Images/Primary', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(stop).toHaveBeenCalledTimes(2)
  expect(createObjectURL).not.toHaveBeenCalled()
 } finally {
  stop.mockReset()
  vi.unstubAllGlobals()
 }
})
