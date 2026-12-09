import { expect, it, vi } from 'vitest'
import { createServerHomeRequestQueue } from '@/features/servers/homeRequests'
import type { BrowseRoute } from '@/features/servers/workspace'
import type { Account } from '@/features/sources/contracts'
import { json } from '@/features/sources/transport'

vi.mock('@/features/sources/transport', async original => ({
  ...await original<typeof import('@/features/sources/transport')>(),
  json: vi.fn(),
}))

const account: Account = {
  id: 'plex', providerId: 'plex', name: 'Plex', baseUrl: 'https://plex.test',
  userId: 'viewer', authOrigins: ['https://plex.test'],
}
const root: BrowseRoute = { kind: 'root', title: 'Libraries' }
const latest: BrowseRoute = { kind: 'category', category: 'latest', title: 'Recently added' }
const movies: BrowseRoute = { kind: 'category', category: 'movies', title: 'Movies' }
const read = vi.mocked(json)
const directory = (id: string) => ({ MediaContainer: { Directory: [{ key: id, title: id, type: 'movie' }] } })
const film = (id: string) => ({ MediaContainer: { Metadata: [{ ratingKey: id, title: id, type: 'movie', addedAt: 1 }] } })
const path = (url: string) => new URL(url).pathname
const directories = () => read.mock.calls.filter(([, , url]) => path(url) === '/library/sections')

function deferredDirectory() {
  let resolve!: (value: ReturnType<typeof directory>) => void
  const promise = new Promise<ReturnType<typeof directory>>(done => { resolve = done })
  return { promise, finish: (id: string) => resolve(directory(id)) }
}

it('shares one Plex directory read across discovery and concurrent Home categories', async () => {
  const held = deferredDirectory()
  read.mockImplementation(async (_account, _method, url) =>
    path(url) === '/library/sections' ? held.promise : film('film'))
  const controller = new AbortController()
  const request = createServerHomeRequestQueue(controller.signal)
  try {
    const results = Promise.all([request(account, root, 100), request(account, latest, 24), request(account, movies, 24)])
    held.finish('1')
    expect((await results).map(page => page.items[0]?.id)).toEqual(['section:1', 'film', 'film'])
    expect(directories()).toHaveLength(1)
    expect(await request(account, root, 60)).toMatchObject({ items: [{ id: 'section:1' }] })
    expect(directories()).toHaveLength(1)
  } finally {
    controller.abort()
  }
})

it('evicts a failed directory read and retries for all waiting consumers', async () => {
  read.mockImplementation(async (_account, _method, url) =>
    path(url) === '/library/sections' ? directory('new') : film('new-film'))
  read.mockRejectedValueOnce(new Error('Directory unavailable'))
  const controller = new AbortController()
  const request = createServerHomeRequestQueue(controller.signal)
  try {
    const failed = await Promise.allSettled([request(account, root, 100), request(account, latest, 24)])
    expect(failed).toEqual([
      { status: 'rejected', reason: new Error('Directory unavailable') },
      { status: 'rejected', reason: new Error('Directory unavailable') },
    ])
    expect(directories()).toHaveLength(1)
    expect(await request(account, latest, 24)).toMatchObject({ items: [{ id: 'new-film' }] })
    expect(await request(account, root, 100)).toMatchObject({ items: [{ id: 'section:new' }] })
    expect(directories()).toHaveLength(2)
  } finally {
    controller.abort()
  }
})

it('invalidates the cached directory on source refresh and preserves other account directories', async () => {
  const other = { ...account, id: 'other' }
  let section = 'initial'
  read.mockImplementation(async (owner, _method, url) =>
    path(url) === '/library/sections' ? directory(owner.id === other.id ? 'other' : section) : film('film'))
  const controller = new AbortController()
  const request = createServerHomeRequestQueue(controller.signal)
  try {
    await Promise.all([request(account, root, 100), request(other, root, 100)])
    const waiting = request(account, movies, 24)
    request.cancelAccount(account.id)
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    section = 'refreshed'
    expect(await request(account, root, 100)).toMatchObject({ items: [{ id: 'section:refreshed' }] })
    expect(await request(other, root, 100)).toMatchObject({ items: [{ id: 'section:other' }] })
    expect(directories().map(([owner]) => owner.id)).toEqual([account.id, other.id, account.id])
    expect(read.mock.calls.every(([, , url]) => path(url) === '/library/sections')).toBe(true)
  } finally {
    controller.abort()
  }
})

it('keeps directories separate for a reused Plex account ID with a different endpoint or user', async () => {
  const backup = { ...account, baseUrl: 'https://backup.test' }
  const otherUser = { ...account, userId: 'another-viewer' }
  read.mockImplementation(async (owner) =>
    directory(new URL(owner.baseUrl).hostname + '/' + owner.userId))
  const controller = new AbortController()
  const request = createServerHomeRequestQueue(controller.signal)
  try {
    const owners = [account, backup, otherUser, account]
    const results = await Promise.all(owners.map(owner => request(owner, root, 100)))
    expect(results.map(page => page.items[0]?.id)).toEqual([
      'section:plex.test/viewer', 'section:backup.test/viewer',
      'section:plex.test/another-viewer', 'section:plex.test/viewer',
    ])
    expect(directories()).toHaveLength(3)
  } finally {
    controller.abort()
  }
})

it('does not use a late directory after switching Plex A → B → A', async () => {
  const backup = { ...account, baseUrl: 'https://backup.test' }
  const first = deferredDirectory()
  const second = deferredDirectory()
  const third = deferredDirectory()
  let primary = first
  read.mockImplementation(async (owner, _method, url) => {
    if (path(url) === '/library/sections') {
      return (owner.baseUrl === backup.baseUrl ? second : primary).promise
    }
    return film(path(url).split('/').at(-2)!)
  })
  const a = new AbortController()
  const b = new AbortController()
  const current = new AbortController()
  try {
    const oldA = createServerHomeRequestQueue(a.signal)
    const droppedA = Promise.allSettled([oldA(account, root, 100), oldA(account, latest, 24)])
    a.abort()
    const oldB = createServerHomeRequestQueue(b.signal)
    const droppedB = Promise.allSettled([oldB(backup, root, 100), oldB(backup, latest, 24)])
    b.abort()
    primary = third
    const request = createServerHomeRequestQueue(current.signal)
    const result = Promise.all([request(account, root, 100), request(account, latest, 24)])
    third.finish('current-a')
    first.finish('old-a')
    second.finish('old-b')
    expect((await result).map(page => page.items[0]?.id)).toEqual(['section:current-a', 'current-a'])
    for (const result of [...await droppedA, ...await droppedB]) {
      expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } })
    }
    expect(read.mock.calls.map(([, , url]) => path(url))).toEqual([
      '/library/sections', '/library/sections', '/library/sections', '/library/sections/current-a/all',
    ])
    expect(directories().map(call => call[6]?.aborted)).toEqual([true, true, false])
  } finally {
    a.abort()
    b.abort()
    current.abort()
  }
})
