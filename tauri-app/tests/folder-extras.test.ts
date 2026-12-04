import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localList, nativeCall } from '@/platform/native'
import type { DriveFileItem } from '@/features/files/electron/mediaTypes'
import { folderExtraLayout, loadFolderExtras, playFolderExtra } from '@/features/library/folderExtras'
import { driver } from '@/features/sources/drivers'
import type { Account, SourceDriver } from '@/features/sources/contracts'

vi.mock('@/platform/native', () => ({ localList: vi.fn(), nativeCall: vi.fn() }))
vi.mock('@/features/sources/drivers', () => ({ driver: vi.fn() }))

const entry = (name: string, relativePath = name, isDirectory = false) => ({
  name, id: relativePath, relativePath, isDirectory, playable: !isDirectory, size: 0, modified: 0,
})

const film: DriveFileItem = {
  id: 'catalog-item', name: 'Film.mkv', path: 'Movies/Film.mkv', cloudType: 'local',
  userId: 'mounted-folder', driveId: 'local', driveServerId: 'local', fileSize: 0,
}

describe('folder extras', () => {
  beforeEach(() => vi.clearAllMocks())

  it('keeps generic folders scoped to one video without treating Specials as extras', () => {
    const movie = entry('Film.mkv')
    const trailer = entry('Film-trailer.mp4')
    const folder = entry('Extras', 'Extras', true)
    const specials = entry('Specials', 'Specials', true)
    const rows = [movie, trailer, folder, specials]
    expect(folderExtraLayout(rows)).toEqual({ extras: [trailer], folders: [folder], owner: movie })
    expect(folderExtraLayout([...rows, entry('Other.iso')])).toEqual({
      extras: [trailer], folders: [], owner: undefined,
    })
    expect(folderExtraLayout([trailer]).extras).toEqual([])
  })

  it('opens a single local feature with its own path and subtitle identity', async () => {
    vi.mocked(localList).mockImplementation(async (sourceId, relativePath = '') => ({
      sourceId, relativePath, parentPath: null,
      entries: relativePath === 'Movies' ? [
        entry(film.name, film.path),
        entry('Featurettes', 'Movies/Featurettes', true),
      ] : [
        entry('Making of.mp4', 'Movies/Featurettes/Making of.mp4'),
        entry('Making of.zh.ass', 'Movies/Featurettes/Making of.zh.ass'),
      ],
    }))
    const [extra] = await loadFolderExtras(film, undefined, new AbortController().signal)
    expect(extra?.kind).toBe('specialFeatures')
    await playFolderExtra(film, extra!)
    expect(nativeCall).toHaveBeenCalledWith('player_open_catalog_queue', {
      entries: [{
        sourceId: 'mounted-folder', fileId: 'Movies/Featurettes/Making of.mp4', title: 'Making of.mp4',
        local: true, subtitles: [{ fileId: 'Movies/Featurettes/Making of.zh.ass', title: 'Making of.zh.ass' }],
      }],
      index: 0, loopPlayback: false,
    })
  })

  it('keeps encoded WebDAV identities across pages and ignores other folders', async () => {
    const source: Account = { id: 'nas', providerId: 'webdav', name: 'NAS', baseUrl: 'https://nas.invalid/', authOrigins: [] }
    const file = { ...film, userId: 'nas', cloudType: 'webdav', path: 'https://nas.invalid/Films/Film.mkv' }
    const folder = 'https://nas.invalid/Films/Trailers/'
    const extraId = folder + 'First%20look.mp4'
    const list = vi.fn(async (_: Account, path: string, cursor?: string) => {
      if (path === folder) return { entries: [
        entry('First look.mp4', extraId),
        entry('Other title.mp4', 'https://nas.invalid/Other/Other%20title.mp4'),
      ] }
      if (cursor) return { entries: [entry('Trailers', folder, true)] }
      return { entries: [entry(film.name, file.path)], nextCursor: 'page2' }
    })
    vi.mocked(driver).mockReturnValue({ list } as unknown as SourceDriver)
    const extras = await loadFolderExtras(file, source, new AbortController().signal)
    expect(extras.map(extra => [extra.kind, extra.file.id])).toEqual([['trailers', extraId]])
    await playFolderExtra(file, extras[0]!)
    expect(nativeCall).toHaveBeenCalledWith('player_open_catalog_queue', {
      entries: [{ sourceId: 'nas', fileId: extraId, title: 'First look.mp4', local: false, subtitles: [] }],
      index: 0, loopPlayback: false,
    })
  })
})
