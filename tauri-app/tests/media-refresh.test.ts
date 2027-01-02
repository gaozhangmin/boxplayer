import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listenForMediaRefresh } from '@/features/player/mediaRefresh'
import { SourceHttpError } from '@/features/sources/transport'
import { nativeCall } from '@/platform/native'
import type { Account, ResolvedMedia } from '@/features/sources/contracts'
import { driver } from '@/features/sources/drivers'

const { handlers, resolve } = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  resolve: vi.fn(),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (event: string, handler: (event: { payload: unknown }) => void) => {
    handlers.set(event, handler)
    return () => handlers.delete(event)
  },
}))
vi.mock('@/platform/native', () => ({ nativeCall: vi.fn() }))
vi.mock('@/features/sources/drivers', () => ({ driver: vi.fn(() => ({ resolve })) }))

const account: Account = {
  id: 'account', providerId: 'alist', name: 'Fixture', baseUrl: 'https://example.invalid', authOrigins: [],
}
const request = { requestId: 'request', accountId: 'account', sourceId: 'account', fileId: '/movie.mp4' }
const media: ResolvedMedia = {
  schemaVersion: 1, accountId: 'account', sourceId: 'account', fileId: request.fileId,
  url: 'https://example.invalid/movie.mp4', headers: {},
}
const refresh = vi.fn()

function emit(event: string, payload: unknown) {
  handlers.get(event)?.({ payload })
}

describe('playback media refresh', () => {
  beforeEach(() => {
    handlers.clear()
    vi.clearAllMocks()
    vi.mocked(nativeCall).mockResolvedValue(true)
    resolve.mockReset().mockResolvedValue(media)
  })

  it('skips provider work if native already discarded the request', async () => {
    vi.mocked(nativeCall).mockResolvedValueOnce(false)
    const stop = await listenForMediaRefresh({ accounts: [], refresh })
    emit('media:refresh-cancelled', request.requestId)
    emit('media:refresh-request', request)
    await Promise.resolve()
    expect(nativeCall).toHaveBeenCalledExactlyOnceWith('media_refresh_pending', { requestId: request.requestId })
    expect(refresh).not.toHaveBeenCalled()
    expect(driver).not.toHaveBeenCalled()
    stop()
  })

  it('aborts an in-flight provider and ignores its late result while completing a replacement', async () => {
    let unblock!: (value: ResolvedMedia) => void
    resolve.mockImplementationOnce(() => new Promise<ResolvedMedia>(done => { unblock = done }))
    const stop = await listenForMediaRefresh({ accounts: [account], refresh })
    emit('media:refresh-request', request)
    await Promise.resolve()
    const signal = resolve.mock.calls[0]?.[2] as AbortSignal
    emit('media:refresh-cancelled', request.requestId)
    expect(signal.aborted).toBe(true)
    emit('media:refresh-request', { ...request, requestId: 'replacement' })
    unblock(media)
    await vi.waitFor(() => expect(nativeCall).toHaveBeenCalledWith('media_refresh_complete', { requestId: 'replacement', media }))
    expect(vi.mocked(nativeCall).mock.calls.filter(([command]) => command === 'media_refresh_complete')).toHaveLength(1)
    stop()
  })

  it('abandons a pending resolution and removes both listeners when the main window unmounts', async () => {
    let unblock!: (value: ResolvedMedia) => void
    resolve.mockImplementationOnce(() => new Promise<ResolvedMedia>(done => { unblock = done }))
    const stop = await listenForMediaRefresh({ accounts: [account], refresh })
    emit('media:refresh-request', request)
    await Promise.resolve()
    const signal = resolve.mock.calls[0]?.[2] as AbortSignal
    stop()
    expect(signal.aborted).toBe(true)
    expect(handlers.size).toBe(0)
    unblock(media)
    await Promise.resolve()
    expect(vi.mocked(nativeCall).mock.calls.filter(([command]) => command === 'media_refresh_complete')).toEqual([
      ['media_refresh_complete', { requestId: request.requestId, media: null }],
    ])
  })

  it.each([
    [new SourceHttpError(404, 'missing'), { httpStatus: 404 }],
    [{ code: 'SERVER_PLAYBACK', sourceHttpStatus: 401, message: 'denied' }, { httpStatus: 401 }],
    [{ code: 'AUTH_EXPIRED', message: 'expired' }, { code: 'AUTH_EXPIRED' }],
    [{ code: 'HTTP_NETWORK', message: 'offline' }, { code: 'HTTP_NETWORK' }],
  ] as const)('preserves bounded source evidence for %j', async (error, failure) => {
    resolve.mockRejectedValueOnce(error)
    const stop = await listenForMediaRefresh({ accounts: [account], refresh })
    try {
      emit('media:refresh-request', request)
      await vi.waitFor(() => expect(nativeCall).toHaveBeenCalledWith('media_refresh_complete', {
        requestId: request.requestId, media: null, error: error.message, failure,
      }))
    } finally { stop() }
  })

  it.each([
    [{ code: 'BAIDU', sourceHttpStatus: 403, message: '百度取链请求失败' }, { httpStatus: 403 }],
    [{ code: 'BAIDU', sourceHttpStatus: 503, message: '百度取链请求失败' }, { httpStatus: 503 }],
    [{ code: 'BAIDU', message: '百度取链返回错误，请重新登录或检查下载权限（errno=403）' }, undefined],
  ] as const)('forwards only actual Baidu source HTTP evidence for %j', async (error, failure) => {
    resolve.mockRejectedValueOnce(error)
    const stop = await listenForMediaRefresh({ accounts: [{ ...account, providerId: 'baidu' }], refresh })
    try {
      emit('media:refresh-request', { ...request, fileId: '9007199254740993' })
      await vi.waitFor(() => expect(nativeCall).toHaveBeenCalledWith('media_refresh_complete', {
        requestId: request.requestId, media: null, error: error.message, ...(failure && { failure }),
      }))
    } finally { stop() }
  })

  it('forwards provider failure message when resolution throws before cancellation', async () => {
    resolve.mockRejectedValueOnce(new Error('123 下载地址请求失败（5113）'))
    const stop = await listenForMediaRefresh({ accounts: [account], refresh })
    emit('media:refresh-request', request)
    await vi.waitFor(() => expect(nativeCall).toHaveBeenCalledWith('media_refresh_complete', {
      requestId: request.requestId,
      media: null,
      error: '123 下载地址请求失败（5113）',
    }))
    stop()
  })
})

it('propagates a denied stream retry without exposing the old signed URL', async () => {
  vi.mocked(nativeCall).mockResolvedValue(true)
  resolve.mockReset().mockResolvedValue(media)
  const stop = await listenForMediaRefresh({ accounts: [{ ...account, providerId: 'aliyun' }], refresh })
  try {
    emit('media:refresh-request', { ...request, accessDenied: true })
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledOnce())
    expect(resolve.mock.calls[0]?.[3]).toEqual({ accessDenied: true })
  } finally { stop() }
})
