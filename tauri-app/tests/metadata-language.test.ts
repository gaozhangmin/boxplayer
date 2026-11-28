import { beforeEach, expect, it, vi } from 'vitest'
import { getSettings, isNative, nativeCall } from '@/platform/native'
import { getMetadataLanguage, metadataLanguages, metadataLanguageFromSettings } from '@/platform/metadataLanguage'
import { fetchRankingPages } from '@/features/library/recommendations'
import { TmdbService } from '@/features/files/adapters/tmdb'

vi.mock('@/platform/native', () => ({ getSettings: vi.fn(), isNative: vi.fn(), nativeCall: vi.fn() }))
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isNative).mockReturnValue(true)
  vi.mocked(getSettings).mockResolvedValue({ language: 'en', metadataLanguage: 'ja-JP' } as unknown as Awaited<ReturnType<typeof getSettings>>)
})
it('reads the current saved metadata locale for each request, independently of UI language', async () => {
  expect(await getMetadataLanguage()).toBe('ja-JP')
  vi.mocked(getSettings).mockResolvedValue({ language: 'zh-CN', metadataLanguage: 'fr-FR' } as unknown as Awaited<ReturnType<typeof getSettings>>)
  expect(await getMetadataLanguage()).toBe('fr-FR')
  expect(metadataLanguageFromSettings({})).toBe('zh-CN')
  expect(metadataLanguages.map(item => item.value)).toContain('zh-TW')
})
it('keeps explicit locale precedence and fails rather than silently replacing invalid values or read errors', async () => {
  vi.mocked(getSettings).mockRejectedValue(new Error('read failed'))
  expect(await getMetadataLanguage('en-GB')).toBe('en-GB')
  expect(getSettings).not.toHaveBeenCalled()
  await expect(getMetadataLanguage()).rejects.toThrow('read failed')
  await expect(getMetadataLanguage('')).rejects.toThrow('不支持')
  expect(() => metadataLanguageFromSettings({ metadataLanguage: null })).toThrow('不支持')
})
it('uses the metadata default in browser preview without reading native settings', async () => {
  vi.mocked(isNative).mockReturnValue(false)
  expect(await getMetadataLanguage()).toBe('zh-CN')
  expect(getSettings).not.toHaveBeenCalled()
})
it('retains ranking pagination and request parameters with configured or explicit locales', async () => {
  const request = vi.fn(async (_url: string) => new Response(JSON.stringify({ results: [{ id: 7 }], total_pages: 2 })))
  expect(await fetchRankingPages('https://fixture.test', '/trending', 'movie', request)).toEqual([{ id: 7, type: 'movie' }])
  expect(request.mock.calls.map(call => call[0])).toEqual(['https://fixture.test/trending?language=ja-JP&page=1', 'https://fixture.test/trending?language=ja-JP&page=2'])
  request.mockClear()
  await fetchRankingPages('https://fixture.test', '/trending', 'movie', request, 1, 'zh-TW')
  expect(request).toHaveBeenCalledWith('https://fixture.test/trending?language=zh-TW&page=1')
})
it('forwards explicit movie/season/search locales while omitted locales remain native-owned', async () => {
  vi.mocked(nativeCall).mockResolvedValue({ data: { id: 123, results: [] } })
  const service = TmdbService.getInstance()
  await service.getTvByTmdbId(123, 2, 'de-DE')
  expect(nativeCall).toHaveBeenLastCalledWith('catalog_metadata', { kind: 'tv', query: '', year: null, tmdbId: '123', page: null, season: 2, language: 'de-DE' })
  await service.getMovieByTmdbId(123)
  expect(nativeCall).toHaveBeenLastCalledWith('catalog_metadata', { kind: 'movie', query: '', year: null, tmdbId: '123', page: null, season: null })
  await service.searchMedia('原始标题', true, 'en-US')
  expect(nativeCall).toHaveBeenLastCalledWith('catalog_metadata', expect.objectContaining({ query: '原始标题', language: 'en-US' }))
})
