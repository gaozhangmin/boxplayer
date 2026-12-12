import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asAppError } from '@/platform/native'

const mockError = vi.fn()
const mockPlay = vi.fn()

vi.mock('@/features/files/adapters/sourceServices', () => ({
  message: {
    error: (...args: unknown[]) => mockError(...args),
    success: vi.fn(),
  },
}))

vi.mock('@/features/library/catalog', () => ({
  useVideoCatalog: () => ({
    items: [
      {
        id: 'emby-1:ep-1',
        sourceId: 'emby-1',
        fileId: 'ep-1',
        fileName: 'S01E01.mkv',
        name: '第 1 集',
        type: 'tv',
        local: false,
        addedAt: '',
        genres: [],
        size: 0,
      },
    ],
    play: (...args: unknown[]) => mockPlay(...args),
    playMany: vi.fn(),
  }),
}))

describe('playback AppError toast formatting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('extracts human-readable AppError messages instead of [object Object]', async () => {
    expect(asAppError({ code: 'CUSTOM_PLAYER_MISSING', message: '请先设置路径', retryable: false }).message).toBe('请先设置路径')
    expect(asAppError({ message: '仅消息对象' }).message).toBe('仅消息对象')
    expect(asAppError({}).message).toBe('操作失败，请稍后重试')

    mockPlay.mockRejectedValueOnce({
      code: 'CUSTOM_PLAYER_MISSING',
      message: '已选择「自定义播放软件」，但尚未设置播放器路径',
      retryable: false,
    })

    const { menuOpenFile } = await import('@/features/library/adapters/detailNative')
    await menuOpenFile(
      {
        file_id: 'emby-1:ep-1',
        drive_id: 'emby-1',
        name: 'S01E01.mkv',
        parent_file_id: 'season-1',
        ext: 'mkv',
        description: '',
      },
      '',
    )

    expect(mockError).toHaveBeenCalledWith('已选择「自定义播放软件」，但尚未设置播放器路径')
  })
})
