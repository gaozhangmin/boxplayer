import { describe, it, expect, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useFileSourcesStore } from '@/stores/fileSources'
import { nativeCall } from '@/platform/native'
import { parseDav, webdav } from '@/features/sources/webdav'
import { mediaRefreshController } from '@/features/sources/transport'
import type { Account } from '@/features/sources/contracts'
const account:Account={id:'a',providerId:'webdav',name:'dav',baseUrl:'https://example.test/dav/',authOrigins:['https://example.test']}
describe('WebDAV listing boundary',()=>{
 it('parses namespaced successful props and skips self/failed props',()=>{
  const xml=`<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/</d:href></d:response><d:response><d:href>/dav/a%20b.mp4</d:href><d:propstat><d:prop><d:getcontentlength>42</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response><d:response><d:href>/dav/no.mp4</d:href><d:propstat><d:prop/><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response></d:multistatus>`
  expect(parseDav(account,'',xml).entries[0]).toMatchObject({id:'https://example.test/dav/a%20b.mp4',name:'a b.mp4',size:42,isDirectory:false,playable:true,electronModel:{drive_id:'a',file_id:'https://example.test/dav/a%20b.mp4',icon:'iconfile_video'}})
 })
 it('rejects a cross-origin or escaped root href',()=>{
  for(const path of ['https://evil.test/dav/a.mp4','/outside/a.mp4'])expect(()=>parseDav(account,'',`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${path}</d:href></d:response></d:multistatus>`)).toThrow()
 })
})

it('stops WebDAV backup probing after the playback refresh has been cancelled', async () => {
 setActivePinia(createPinia())
 const source = { ...account, authOrigins: ['https://example.test', 'https://backup.test'] }
 useFileSourcesStore().accounts = [source]
 const controller = mediaRefreshController('refresh-id')
 const probes: string[] = []
 vi.mocked(nativeCall).mockImplementation(async (command, args) => {
  if (command === 'webdav_connection_info') return {backupAddresses: 'backup.test'} as never
  if (command === 'http_cancel') return true as never
  if (command !== 'http_request') throw Error('Unexpected native call: ' + command)
  expect(args?.refreshId).toBe('refresh-id')
  probes.push((args?.request as {url: string}).url)
  controller.abort()
  throw Error('Connection closed')
 })
 const movie = { id: 'https://example.test/dav/a.mp4', name: 'a.mp4', size: 0, playable: true, isDirectory: false }
 await expect(webdav.resolve(source, movie, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
 expect(probes).toEqual([movie.id])
})

vi.mock('@/platform/native', async original => ({
 ...await original<typeof import('@/platform/native')>(),
 nativeCall: vi.fn(),
}))

it('tries WebDAV backups in order and keeps canonical file identity for listing and playback', async () => {
 setActivePinia(createPinia())
 const primary = 'https://example.test'
 const unavailable = 'https://first.test'
 const backup = 'https://backup.test:8443'
 const id = primary + '/dav/a%20b.mp4'
 const source = { ...account, authOrigins: [primary, unavailable, backup] }
 useFileSourcesStore().accounts = [source]
 const calls: string[] = []
 vi.mocked(nativeCall).mockImplementation(async (command, args) => {
  if (command === 'webdav_connection_info') return {backupAddresses: 'first.test, backup.test:8443'} as never
  if (command !== 'http_request') throw Error('Unexpected native call: ' + command)
  const { url, headers } = (args as {request: {url: string; headers: Record<string, string>}}).request
  calls.push(url)
  const file = url.endsWith('.mp4')
  expect(headers.Depth).toBe(file ? '0' : '1')
  if (url.startsWith(unavailable) || (!file && url.startsWith(primary))) throw Error('Connection refused')
  const href = file ? url : backup + '/dav/a%20b.mp4'
  const status = url.startsWith(primary) ? '404 Not Found' : '200 OK'
  const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getcontentlength>42</d:getcontentlength></d:prop><d:status>HTTP/1.1 ${status}</d:status></d:propstat></d:response></d:multistatus>`
  return {status: 207, body: [...new TextEncoder().encode(xml)], headers: {}, finalUrl: url} as never
 })
 const { entries: [file] } = await webdav.list(source, '')
 expect(file).toMatchObject({id, electronModel: {file_id: id, parent_file_id: ''}})
 expect(await webdav.resolve(source, file!)).toMatchObject({sourceId: source.id, fileId: id, url: backup + '/dav/a%20b.mp4'})
 expect(calls).toEqual([primary, unavailable, backup].map(origin => origin + '/dav/')
  .concat([primary, unavailable, backup].map(origin => origin + '/dav/a%20b.mp4')))
})
