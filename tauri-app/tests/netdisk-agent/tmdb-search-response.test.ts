import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nativeCall } from '@/platform/native'
import { normalizeTmdbSearchResponse } from '@/features/netdisk-agent/tools/tmdbSearchResponse'
import { executeAgentTool } from '@/features/netdisk-agent/runtime/mediaScoutTools'

vi.mock('@/platform/native', async importOriginal => ({
  ...await importOriginal<typeof import('@/platform/native')>(), nativeCall: vi.fn(),
}))
vi.mock('@/features/netdisk-agent/agentClient', async importOriginal => ({
  ...await importOriginal<typeof import('@/features/netdisk-agent/agentClient')>(),
  wrapUntrustedToolResult: vi.fn(async (_source: string, body: string) => body),
}))

const movie = { id: 27205, title: '盗梦空间', release_date: '2010-07-16', overview: 'Synthetic test summary' }
const tv = { id: 42, name: 'Fixture series' }
const split = { code: 0, movies: [movie], tv: [tv], msg: '' }

describe('TMDB search response normalization', () => {
  it('normalizes the real split contract with explicit types even without TV dates', () => {
    expect(normalizeTmdbSearchResponse(split)).toEqual([
      { ...movie, media_type: 'movie' }, { ...tv, media_type: 'tv' },
    ])
  })
  it.each([
    [movie], { results: [movie] }, { data: [movie] },
    { code: 0, data: { results: [movie] } },
  ])('preserves legacy array and paged formats: %j', response => {
    expect(normalizeTmdbSearchResponse(response)).toEqual([movie])
  })
  it.each([[], { results: [] }, { code: 0, movies: [], tv: [] }])('accepts genuine empty results: %j', response => {
    expect(normalizeTmdbSearchResponse(response)).toEqual([])
  })
  it.each([
    { code: 503, movies: [movie], tv: [], msg: 'private upstream detail' },
    { code: 0, data: { code: 401, results: [] } },
  ])('rejects business errors before inspecting candidates: %j', response => {
    expect(() => normalizeTmdbSearchResponse(response)).toThrow('TMDB 搜索业务失败')
    expect(() => normalizeTmdbSearchResponse(response)).not.toThrow('private upstream detail')
  })
  it.each([undefined, null, {}, { code: 0, data: null }, { results: {} }, { movies: [], tv: null }, { movies: [] }, { results: [null] }])('rejects unknown or malformed response shapes: %j', response => {
    expect(() => normalizeTmdbSearchResponse(response)).toThrow('TMDB 搜索响应格式无效')
  })
})

describe('tmdb_search tool contract', () => {
  beforeEach(() => { vi.mocked(nativeCall).mockReset() })
  it('retains TV matches when movie results fill the first page', async () => {
    vi.mocked(nativeCall).mockResolvedValue({ code: 0, movies: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, title: `movie ${i}` })), tv: [{ id: 106379, name: '辐射' }] })
    const result = await executeAgentTool('tmdb_search', { query: 'Fallout' }, { runId: 'fixture', contextSnapshot: null })
    const entries = JSON.parse(result.wrappedPayload).results
    expect(entries).toHaveLength(6)
    expect(entries).toContainEqual(expect.objectContaining({ tmdbId: 106379, mediaType: 'tv' }))
  })
  it('returns movie and TV candidates from the server contract', async () => {
    vi.mocked(nativeCall).mockResolvedValue(split)
    const result = await executeAgentTool('tmdb_search', { query: 'Inception', year: '2010' }, { runId: 'fixture', contextSnapshot: null })
    expect(JSON.parse(result.wrappedPayload).results).toEqual([
      { tmdbId: 27205, mediaType: 'movie', title: '盗梦空间', year: '2010', overview: movie.overview },
      { tmdbId: 42, mediaType: 'tv', title: 'Fixture series', year: '' },
    ])
  })
  it.each([
    [{ code: 503, movies: [], tv: [] }, 'TMDB 搜索业务失败'],
    [{ unexpected: [] }, 'TMDB 搜索响应格式无效'],
  ])('propagates errors instead of reporting zero results: %j', async (response, message) => {
    vi.mocked(nativeCall).mockResolvedValue(response)
    await expect(executeAgentTool('tmdb_search', { query: 'Fixture' }, { runId: 'fixture', contextSnapshot: null })).rejects.toThrow(message)
  })
})
