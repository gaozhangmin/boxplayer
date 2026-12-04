import { expect, it, vi } from 'vitest'
import { parseMediaDeepLink, resolveMediaDeepLink } from '@/features/servers/mediaDeepLink'
import { json, SourceHttpError } from '@/features/sources/transport'

vi.mock('@/features/sources/transport', async original => ({
  ...await original<typeof import('@/features/sources/transport')>(), json: vi.fn(),
}))

const account = { id: 'owner', providerId: 'plex' as const, name: 'Test', baseUrl: 'https://example.test', authOrigins: ['https://example.test'] }
const url = 'boxplayer://media?sourceId=owner&itemId=12&title=Some%20Movie'

it('accepts only explicit media links and requires a single explicit autoplay flag', () => {
  expect(parseMediaDeepLink(url)).toEqual({ sourceId: 'owner', itemId: '12', title: 'Some Movie', autoplay: false })
  expect(parseMediaDeepLink(`${url}&autoplay=1`)?.autoplay).toBe(true)
  expect(parseMediaDeepLink(`${url}&sourceId=another`)).toBeUndefined()
  expect(parseMediaDeepLink(`${url}&url=https://example.test`)).toBeUndefined()
  expect(parseMediaDeepLink(url.replace('boxplayer://media', 'boxplayer://trakt'))).toBeUndefined()
})

it('searches within the owning server when the item is absent and never autoplays a search result', async () => {
  const link = parseMediaDeepLink(`${url}&autoplay=1`)!
  vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Metadata: [] } })
  await expect(resolveMediaDeepLink(account, link)).resolves.toEqual({ kind: 'search', query: 'Some Movie' })
  vi.mocked(json).mockRejectedValueOnce(new SourceHttpError(401, 'Authentication failed'))
  await expect(resolveMediaDeepLink(account, link)).rejects.toThrow('Authentication failed')
  await expect(resolveMediaDeepLink({ ...account, id: 'other' }, link)).rejects.toThrow('账号不匹配')
  vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Metadata: [{ ratingKey: 13, title: 'Other', type: 'movie' }] } })
  await expect(resolveMediaDeepLink(account, link)).rejects.toThrow('其他媒体条目')
  vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Metadata: [{ ratingKey: 12, title: 'Some Movie', type: 'movie' }] } })
  await expect(resolveMediaDeepLink(account, link)).resolves.toMatchObject({ kind: 'detail', item: { id: '12' }, autoplay: true })
})

it('uses an explicit empty Plex container and rejects malformed detail responses', async () => {
  const link = parseMediaDeepLink(`${url}&autoplay=1`)!
  vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { size: 0 } })
  await expect(resolveMediaDeepLink(account, link)).resolves.toEqual({ kind: 'search', query: 'Some Movie' })
  vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { size: 0, Metadata: 'invalid' } })
  await expect(resolveMediaDeepLink(account, link)).rejects.toThrow('服务器详情响应无效')
  vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Metadata: [{ ratingKey: 12 }, { ratingKey: 13 }] } })
  await expect(resolveMediaDeepLink(account, link)).rejects.toThrow('服务器详情响应无效')
})
