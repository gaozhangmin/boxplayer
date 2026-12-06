import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import Main from '@/entries/main/App.vue'
import { recoverRemoteOperationsWithPrompt } from '@/features/files/remoteRecoveryPrompt'
import ServerWorkspace from '@/features/servers/ServerWorkspace.vue'
import { serverDetail } from '@/features/servers/workspace'
import type { OpenRequest } from '@/platform/contracts'

vi.mock('@tauri-apps/api/core', async original => ({
  ...await original<typeof import('@tauri-apps/api/core')>(),
  invoke: vi.fn(),
  isTauri: () => true,
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
vi.mock('@/features/files/remoteRecoveryPrompt', () => ({ recoverRemoteOperationsWithPrompt: vi.fn() }))
vi.mock('@/features/acquisition/startLandingScan', () => ({ startLandingScan: async () => () => {} }))
vi.mock('@/features/netdisk-agent/state/backgroundIndex', () => ({ startBackgroundIndex: () => () => {} }))
vi.mock('@/features/netdisk-agent/state/useAgentStore', () => ({
  useAgentStore: () => ({ openWorkspaceSignal: { seq: 0 }, init: async () => {}, dispose: () => {} }),
}))
vi.mock('@/features/servers/workspace', async original => ({
  ...await original<typeof import('@/features/servers/workspace')>(), serverDetail: vi.fn(),
}))
vi.mock('vue-sonner', () => ({ Toaster: { template: '<div />' }, toast: { info: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))

const server = { id: 'fixture-server', providerId: 'jellyfin' as const, name: 'Fixture', userId: 'viewer', baseUrl: 'https://fixture.test', authOrigins: ['https://fixture.test'] }
let pending: OpenRequest[]
let opened: unknown[]
let notifyOpen: (() => void) | undefined
let stopOpen: ReturnType<typeof vi.fn>

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  pending = [{ kind: 'file', value: '/fixture/cold.mp4' }]
  opened = []
  notifyOpen = undefined
  stopOpen = vi.fn()
  vi.mocked(listen).mockImplementation(async (name, callback) => {
    if (name !== 'shell:open') return () => {}
    notifyOpen = () => callback({ event: name, id: 1, payload: undefined as never })
    return stopOpen
  })
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'take_open_requests') return pending.splice(0) as never
    if (command === 'player_open_file') opened.push(args)
    if (command === 'local_sources' || command === 'local_operations_recover') return [] as never
    if (command === 'accounts_list') return [server] as never
    if (command === 'catalog_load') return { schemaVersion: 1, revision: 0, items: [], playlists: {}, series: {} } as never
    return undefined as never
  })
})

afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals() })

it('opens cold and subsequently queued files and server links while startup recovery is pending', async () => {
  let finishRecovery!: (result: []) => void
  vi.mocked(recoverRemoteOperationsWithPrompt).mockReturnValue(new Promise(resolve => { finishRecovery = resolve }))
  vi.mocked(serverDetail).mockResolvedValue({
    id: 'movie', name: 'Fixture movie', kind: 'movie', playable: true, isDirectory: false, size: 0,
    overview: '', watched: false, genres: [], studios: [],
  })
  const wrapper = shallowMount(Main, { global: { plugins: [createPinia()], renderStubDefaultSlot: true } })
  try {
    await flushPromises()
    expect(recoverRemoteOperationsWithPrompt).toHaveBeenCalledOnce()
    expect(opened).toEqual([{ path: '/fixture/cold.mp4' }])

    pending.push({ kind: 'file', value: '/fixture/second.mp4' }, { kind: 'file', value: '/fixture/third.mp4' })
    notifyOpen?.()
    notifyOpen?.()
    await flushPromises()
    expect(opened).toEqual([{ path: '/fixture/cold.mp4' }, { path: '/fixture/second.mp4' }, { path: '/fixture/third.mp4' }])

    pending.push({ kind: 'deepLink', value: 'boxplayer://media?sourceId=fixture-server&itemId=movie' })
    notifyOpen?.()
    await flushPromises()
    expect(serverDetail).toHaveBeenCalledWith(server, 'movie')
    expect(wrapper.getComponent(ServerWorkspace).props('initialRoute')).toEqual({ kind: 'detail', id: 'movie', title: 'Fixture movie' })
  } finally {
    finishRecovery([])
    await flushPromises()
    wrapper.unmount()
  }
  expect(opened).toHaveLength(3)
  expect(stopOpen).toHaveBeenCalledOnce()
})

it('still claims a pending open if another startup listener cannot be installed', async () => {
  vi.mocked(listen).mockImplementation(async name => {
    if (name === 'player:state') throw new Error('fixture listener failure')
    return () => {}
  })
  const wrapper = shallowMount(Main, { global: { plugins: [createPinia()] } })
  try {
    await flushPromises()
    expect(opened).toEqual([{ path: '/fixture/cold.mp4' }])
  } finally {
    wrapper.unmount()
  }
})
