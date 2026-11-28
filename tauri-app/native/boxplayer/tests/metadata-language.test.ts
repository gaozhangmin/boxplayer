import { afterEach, expect, test } from 'bun:test'
import { createBoxPlayerMetadataProvider } from '../resources'
import { bindBoxPlayerRuntime, unbindBoxPlayerRuntime } from '../runtimeBindings'

afterEach(() => unbindBoxPlayerRuntime())
test('uses runtime metadata language while retaining the TMDB proxy route', async () => {
  const requests: string[] = []
  bindBoxPlayerRuntime({
    requestConfig: async () => null,
    resolveStorage: () => { throw new Error('Storage is not used for metadata') },
    requestResource: async input => {
      requests.push(input.url)
      return { ok: true, status: 200, data: { id: 12, title: 'Fixture', release_date: '2026-01-01', runtime: 100 } }
    }
  })
  const provider = createBoxPlayerMetadataProvider({ model: null, boxplayerApiBaseURL: 'https://api.xbyvideohub.com/', metadataLanguage: 'ja-JP' })
  await provider.getMovieDetails(12)
  const url = new URL(requests[0]!)
  expect(url.origin).toBe('https://api.xbyvideohub.com')
  expect(url.pathname).toBe('/api/tmdb/proxy/movie/12')
  expect(url.searchParams.get('language')).toBe('ja-JP')
  await createBoxPlayerMetadataProvider({ model: null, boxplayerApiBaseURL: 'https://api.xbyvideohub.com' }).getMovieDetails(12)
  expect(new URL(requests[1]!).searchParams.get('language')).toBe('zh-CN')
})
