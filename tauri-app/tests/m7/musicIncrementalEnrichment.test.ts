import { describe, expect, it, vi } from 'vitest'
import { applyMusicCatalogMatch, shouldEnrichMusic } from '@/features/media/electron/utils/musicCatalog'
const ports = vi.hoisted(() => ({ candidates: vi.fn(), update: vi.fn(), post: vi.fn(), all: vi.fn() }))
vi.mock('@/features/media/nativeHttp', () => ({ default: { post: ports.post } }))
vi.mock('@/features/media/electron/store/musiclibrary', () => ({ default: () => ({ getEnrichmentCandidates: ports.candidates, updateTrackEnrichment: ports.update }) }))
vi.mock('@/features/media/electron/utils/db', () => ({ default: { getAllMusicTracks: ports.all } }))
vi.mock('@/features/media/electron/config', () => ({ default: { BOXPLAYER_API_URL: 'https://catalog.example' } }))
vi.mock('@/features/media/electron/utils/debuglog', () => ({ default: { mSaveWarning: vi.fn() } }))
import { enrichMusicLibrary } from '@/features/media/electron/utils/musicEnrichment'

describe('musicIncrementalEnrichment', () => {
  it('publishes the first catalogue batch before a slow second batch completes', async () => {
    ports.candidates.mockReset()
    ports.update.mockReset()
    ports.post.mockReset()
    ports.all.mockReset()
    ports.candidates.mockResolvedValue(Array.from({ length: 13 }, (_, i) => ({
      id: String(i), title: `歌曲${i}`, artist: '周杰伦', parent_path: '/周杰伦/2000.11.07 - Jay', file_name: `${i + 1}.歌曲${i}.flac`
    })))
    ports.all.mockResolvedValue([])
    let release!: (response: unknown) => void
    ports.post.mockResolvedValueOnce({ data: { matches: [], retryableFailureIDs: [] } })
      .mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const running = enrichMusicLibrary()
    try {
      await vi.waitFor(() => expect(ports.post).toHaveBeenCalledTimes(2))
      expect(ports.update).toHaveBeenCalledTimes(11)
    } finally { release({ data: { matches: [], retryableFailureIDs: [] } }) }
    expect(await running).toBe(13)
    expect(ports.update).toHaveBeenCalledTimes(13)
  })

  it('respects Retry-After backoff for retryable failures and skips re-query until deadline', async () => {
    ports.candidates.mockReset()
    ports.update.mockReset()
    ports.post.mockReset()
    ports.all.mockReset()
    const before = Date.now()
    ports.candidates.mockResolvedValue([{
      id: 't1', user_id: 'u1', drive_id: 'd1', file_id: 'f1', parent_file_id: 'p1',
      title: '晴天', artist: '周杰伦', parent_path: '/周杰伦/叶惠美', file_name: '周杰伦 - 晴天.flac',
      ext: 'flac', size: 1, category: 'audio', scanned_at: before
    }])
    ports.all.mockResolvedValue([])
    ports.post.mockResolvedValueOnce({
      data: { matches: [], retryableFailureIDs: ['0'] },
      headers: { 'retry-after': '120' }
    })
    await enrichMusicLibrary()
    const savedPatch = ports.update.mock.calls[0][1]
    expect(savedPatch.metadata_retry_at).toBeGreaterThanOrEqual(before + 119000)
    expect(shouldEnrichMusic(savedPatch, before + 60000)).toBe(false)
    expect(shouldEnrichMusic(savedPatch, savedPatch.metadata_retry_at + 10)).toBe(true)
  })

  it('applies 1h cooldown when no match meets confidence threshold and blocks failed cover reuse for 5 minutes', async () => {
    ports.candidates.mockReset()
    ports.update.mockReset()
    ports.post.mockReset()
    ports.all.mockReset()
    const now = Date.now()
    const failedUrl = 'https://y.qq.com/music/photo_new/T002R600x600M000bad.jpg'
    const baseTrack: any = {
      id: 't2', user_id: 'u1', drive_id: 'd1', file_id: 'f2', parent_file_id: 'p1',
      title: '无匹配曲目', artist: '周杰伦', album: 'Jay',
      parent_path: '/周杰伦/Jay', file_name: '周杰伦 - 无匹配曲目.flac',
      ext: 'flac', size: 1, category: 'audio', scanned_at: now,
      artwork_failed_url: failedUrl, artwork_failed_at: now - 10000
    }
    expect(applyMusicCatalogMatch(baseTrack, {
      id: '0', title: '无匹配曲目', artist: '周杰伦', album: 'Jay',
      artworkURL: failedUrl, provider: 'qq', confidence: 0.95
    }).cover_url).toBeUndefined()

    ports.candidates.mockResolvedValue([baseTrack])
    ports.all.mockResolvedValue([{ ...baseTrack, id: 't3', cover_url: failedUrl, artwork_failed_url: undefined, artwork_failed_at: undefined }])
    ports.post.mockResolvedValueOnce({ data: { matches: [], retryableFailureIDs: [] } })
    await enrichMusicLibrary()
    const saved = ports.update.mock.calls[0][1]
    expect(saved.cover_url).toBeUndefined()
    expect(saved.metadata_retry_at).toBeGreaterThanOrEqual(now + 3590000)
  })
})
