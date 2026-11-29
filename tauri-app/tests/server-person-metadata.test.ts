import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import ServerPerson from '@/features/servers/electron/ServerPerson.vue'
import { loadPersonMetadata } from '@/features/servers/personMetadata'
import { normalizeItem } from '@/features/servers/workspace'
import { nativeCall } from '@/platform/native'

vi.mock('@/platform/native', () => ({ nativeCall: vi.fn() }))
const request = vi.mocked(nativeCall)
const person = normalizeItem({ Type: 'Person', Id: '991', Name: 'Actor' }, false)
const film = normalizeItem({ Type: 'Movie', Id: 'm', ProviderIds: { Tmdb: '2' }, Name: 'Movie' }, false)
const episode = normalizeItem({ Type: 'Episode', Id: 'e', Name: 'Episode' }, false)
beforeEach(() => request.mockReset())

it('keeps server fields and fills missing ones after credits arrive, retaining poster shapes', async () => {
  request.mockResolvedValueOnce({ cast: [{ id: 10, name: 'Actor' }] })
    .mockResolvedValueOnce({ code: 0, data: { id: 10, birthday: '2000-01-01', place_of_birth: 'City', biography: 'Bio' } })
  const wrapper = mount(ServerPerson, { props: {
    person: { ...person, birthday: '1999-01-01' }, items: [],
    account: { id: 'a', name: 'A', providerId: 'emby', baseUrl: '', authOrigins: [] },
  }, global: { stubs: { ServerArtwork: true } } })
  await wrapper.setProps({ items: [film, episode] })
  await flushPromises()
  expect(wrapper.text()).toContain('1999-01-01')
  expect(wrapper.text()).toContain('City')
  expect(wrapper.text()).toContain('Bio')
  expect(wrapper.get('.poster-tile-portrait').text()).toContain('Movie')
  expect(wrapper.get('.poster-tile-landscape').text()).toContain('Episode')
  expect(request.mock.calls.map(([, args]) => args?.tmdbId)).toEqual(['2', '10'])
  wrapper.unmount()
})

it('uses the supplied person ID even without titles and tries English when biography is empty', async () => {
  request.mockResolvedValueOnce({ code: 0, data: { id: 9, birthday: '1999-01-01', biography: ' ' } })
    .mockResolvedValueOnce({ code: 0, data: { id: 9, biography: 'English bio' } })
  expect(await loadPersonMetadata({ ...person, tmdbId: 9 })).toMatchObject({ birthday: '1999-01-01', overview: 'English bio' })
  expect(request.mock.calls[1]?.[1]).toMatchObject({ tmdbId: '9', language: 'en-US' })
})

it('leaves ambiguous names unmatched and never queries by the private server ID', async () => {
  expect(await loadPersonMetadata(person)).toEqual({})
  request.mockResolvedValueOnce({ cast: [{ id: 1, name: 'Actor' }, { id: 2, name: 'Actor' }] })
  expect(await loadPersonMetadata(person, [{ kind: 'series', tmdbId: 5 }])).toEqual({})
  expect(request.mock.calls.map(([, args]) => args?.kind)).toEqual(['person-tv-credits'])
})
