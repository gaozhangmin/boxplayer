import { expect, it, vi } from 'vitest'
import { createBoxPlayerMetadataProvider } from '../native/boxplayer/resources'

const resource = vi.hoisted(() => vi.fn(async (_input: { url: string; method: string; headers?: Record<string, string> }) => ({ ok: true, status: 200, data: { id: 12, title: 'Fixture', release_date: '2026-01-01', runtime: 100 } })))
vi.mock('../native/boxplayer/runtimeBindings', () => ({ requestPanHub: resource, modelOverride: vi.fn() }))

it('uses the runtime settings metadata locale for sidecar movie details without changing the proxy route', async () => {
  const provider = createBoxPlayerMetadataProvider({ model: null, boxplayerApiBaseURL: 'https://api.xbyvideohub.com/', metadataLanguage: 'ja-JP' })
  await provider.getMovieDetails(12)
  const url = new URL(resource.mock.calls[0]![0].url)
  expect(url.origin).toBe('https://api.xbyvideohub.com')
  expect(url.pathname).toBe('/api/tmdb/proxy/movie/12')
  expect(url.searchParams.get('language')).toBe('ja-JP')
})
