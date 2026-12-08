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

it.each([true, false])('decodes valid native artwork with or without the WebView byte decoder (%s)', async useNativeDecoder => {
 const decoder = vi.fn((value: string) => new Uint8Array(Buffer.from(value, 'base64')))
 const original = Uint8Array as typeof Uint8Array & { fromBase64?: typeof decoder }
 const descriptor = Object.getOwnPropertyDescriptor(original, 'fromBase64')
 Object.defineProperty(original, 'fromBase64', { configurable: true, value: useNativeDecoder ? decoder : undefined })
 const urls = vi.fn((_blob: Blob) => 'blob:verified-artwork')
 vi.stubGlobal('URL', class extends URL { static createObjectURL = urls })
 const account = { id: 'server-a', providerId: 'jellyfin' as const, name: 'Fixture',
  baseUrl: 'https://fixture.invalid', authOrigins: [] }
 const load = vi.mocked(nativeCall)
 try {
  load.mockResolvedValueOnce('data:image/webp;base64,gP8AEA==')
  expect(await serverArtwork(account, 'Items/a/Images/Primary')).toBe('blob:verified-artwork')
  expect(decoder).toHaveBeenCalledTimes(useNativeDecoder ? 1 : 0)
  const blob = urls.mock.calls[0]![0]
  expect(blob.type).toBe('image/webp')
  expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([128, 255, 0, 16])

  load.mockResolvedValueOnce('data:image/svg+xml;base64,AAAA')
  await expect(serverArtwork(account, 'Items/a/Images/Primary')).rejects.toThrow('服务器封面格式无效')
  expect(urls).toHaveBeenCalledTimes(1)
 } finally {
  if (descriptor) Object.defineProperty(original, 'fromBase64', descriptor)
  else delete original.fromBase64
  load.mockReset()
  vi.unstubAllGlobals()
 }
})

it('passes the card rendition to native with the same cancellation identity', async () => {
 const account = {id:'server-a', providerId:'emby' as const, name:'Fixture',
  baseUrl:'https://fixture.invalid', authOrigins:[]}
 const path = 'Items/movie/Images/Primary?maxWidth=400&tag=v1'
 const load = vi.mocked(nativeCall)
 const createObjectURL = vi.fn(() => 'blob:fixture')
 vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL })
 try {
  load.mockResolvedValueOnce('data:image/png;base64,iVBORw0KGgo=')
  await expect(serverArtwork(account, path, new AbortController().signal, {width:128,height:192}))
   .resolves.toBe('blob:fixture')
  expect(load).toHaveBeenCalledWith('server_artwork', {
   accountId:account.id, path, requestId:expect.any(String), rendition:{width:128,height:192},
  })
 } finally {
  load.mockReset()
  vi.unstubAllGlobals()
 }
})
