import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as transport from '@/features/sources/transport'
import { browseServer } from '@/features/servers/workspace'

vi.mock('@/features/sources/transport', async original => ({
  ...await original<typeof import('@/features/sources/transport')>(),
  json: vi.fn(),
}))

const embyAccount = {
  id: 'emby-1',
  providerId: 'emby' as const,
  userId: 'user-1',
  name: 'Emby',
  baseUrl: 'https://emby.example.invalid',
  authOrigins: ['https://emby.example.invalid'],
}

describe('server season episodes, detail line-clamp and cast popover alignment', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('uses Emby Shows/{seriesId}/Episodes?SeasonId first and falls back to ParentId when empty', async () => {
    vi.mocked(transport.json).mockResolvedValueOnce({
      Items: [{ Id: 'ep-1', Name: '第一集', Type: 'Episode', IndexNumber: 1, ParentIndexNumber: 1 }],
      TotalRecordCount: 1,
    })

    const page = await browseServer(embyAccount, {
      kind: 'children',
      id: 'season-1',
      seriesId: 'series-1',
      title: '第 1 季',
    })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ id: 'ep-1', kind: 'episode', name: '第一集' })
    expect(vi.mocked(transport.json).mock.calls[0]?.[2]).toContain('/Shows/series-1/Episodes?')
    expect(vi.mocked(transport.json).mock.calls[0]?.[2]).toContain('SeasonId=season-1')
    expect(vi.mocked(transport.json)).toHaveBeenCalledTimes(1)

    vi.mocked(transport.json)
      .mockResolvedValueOnce({ Items: [], TotalRecordCount: 0 })
      .mockResolvedValueOnce({
        Items: [{ Id: 'ep-2', Name: '第二集', Type: 'Episode', IndexNumber: 2, ParentIndexNumber: 1 }],
        TotalRecordCount: 1,
      })

    const fallbackPage = await browseServer(embyAccount, {
      kind: 'children',
      id: 'season-1',
      seriesId: 'series-1',
      title: '第 1 季',
    })
    expect(fallbackPage.items).toHaveLength(1)
    expect(fallbackPage.items[0]).toMatchObject({ id: 'ep-2', name: '第二集' })
    expect(vi.mocked(transport.json).mock.calls[2]?.[2]).toContain('/Users/user-1/Items?')
    expect(vi.mocked(transport.json).mock.calls[2]?.[2]).toContain('ParentId=season-1')
  })

  it('clamps episode overview text lines and keeps top-bar cast popover inside the left edge', () => {
    const mediaDetailVue = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/library/electron/MediaDetail.vue'),
      'utf8',
    )
    const mediaDetailLess = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/media-detail/media-detail.less'),
      'utf8',
    )
    const electronPlaybackCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/player/electronPlayback.css'),
      'utf8',
    )

    expect(mediaDetailVue).not.toContain('.episode-select .episode-name')
    expect(mediaDetailLess).toMatch(/\.media-detail \.episode-name\s*\{[^}]*display:\s*-webkit-box[^}]*-webkit-line-clamp:\s*2/s)
    expect(electronPlaybackCss).toMatch(/\.electron-playing \.top-bar \.cast-popover__panel\s*\{[^}]*left:\s*0;[^}]*right:\s*auto;/s)
    expect(electronPlaybackCss).toMatch(/\.electron-playback-panel\s*\{[^}]*inset:\s*0 0 0 auto;/s)
    expect(electronPlaybackCss).not.toMatch(/\.electron-playback-panel\s*\{[^}]*(?:border-top:|border-top-left-radius:)/s)
  })
})
