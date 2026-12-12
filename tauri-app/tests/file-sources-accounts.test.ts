import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { useFileSourcesStore } from '@/stores/fileSources'
import { accountsList } from '@/features/sources/transport'
import type { Account } from '@/features/sources/contracts'
import { buildFileSidebarEntries } from '@/features/files/sidebar'
vi.mock('@/platform/native', () => ({ isNative: () => true, localSources: vi.fn(async () => [{ id: 'local', name: 'Films' }]) }))
vi.mock('@/features/sources/transport', () => ({ accountsList: vi.fn(async () => [
  { id: 'drive', providerId: 'onedrive', name: 'Drive' }, { id: 'server', providerId: 'jellyfin', name: 'Jellyfin' }, { id: 'boxplayer', providerId: 'boxplayer', name: 'Account' },
]) }))
beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())
it('keeps server identity separate while rendering a flat unified files hierarchy', async () => {
  const store = useFileSourcesStore(createPinia());await store.refresh()
  expect(store.snapshot.drives.map(source => source.id)).toEqual(['drive']);expect(store.snapshot.mediaServers.map(source => source.id)).toEqual(['server'])
  expect(buildFileSidebarEntries(store.snapshot, 'URL').map(entry => [entry.title, entry.kind])).toEqual([['Drive', 'drive'], ['Films', 'localFolder'], ['Jellyfin', 'mediaServer']])
})

it('does not restore a removed account when an older refresh finishes last', async () => {
  const store = useFileSourcesStore(createPinia())
  const removed: Account = {
    id: 'retired', name: 'Retired share', providerId: 'webdav', baseUrl: 'https://fixture.invalid', authOrigins: [],
  }
  let finishOld!: (accounts: Account[]) => void
  vi.mocked(accountsList)
    .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve }))
    .mockResolvedValueOnce([])
  const old = store.refresh()
  await store.refresh()
  finishOld([removed])
  await old
  expect(store.accounts).toEqual([])
  expect(store.snapshot.drives).toEqual([])
})

it('makes a superseded refresh caller wait for the current account snapshot', async () => {
  const store = useFileSourcesStore(createPinia())
  const account: Account = {
    id: 'new', name: 'New share', providerId: 'webdav', baseUrl: 'https://fixture.invalid', authOrigins: [],
  }
  let finishNew!: (accounts: Account[]) => void
  vi.mocked(accountsList)
    .mockResolvedValueOnce([])
    .mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve }))
  const old = store.refresh()
  const latest = store.refresh()
  const consumer = old.then(() => store.accounts.map(row => row.id))
  await flushPromises()
  finishNew([account])
  await latest
  expect(await consumer).toEqual([account.id])
})


it('publishes initial loading, failure and a verified empty snapshot on retry',async()=>{
 const store=useFileSourcesStore(createPinia())
 expect(store.sourceListState).toBe('idle')
 let fail!:(e:Error)=>void
 vi.mocked(accountsList).mockImplementationOnce(()=>new Promise((_ok,no)=>{fail=no})).mockResolvedValueOnce([])
 const first=store.refresh()
 expect(store.sourceListState).toBe('loading')
 fail(Error('read failed'));await expect(first).rejects.toThrow('read failed')
 expect(store.sourceListState).toBe('error')
 await store.refresh()
 expect(store.sourceListState).toBe('ready')
 expect(store.accounts).toEqual([])
})
