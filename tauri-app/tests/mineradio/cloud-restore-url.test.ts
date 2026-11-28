import {expect, it, vi} from 'vitest'
import {cachedMediaURL, resolveMediaURL} from '@/features/media/mediaPorts'
import {nativeCall} from '@/platform/native'

vi.mock('@/platform/native', () => ({nativeCall: vi.fn()}))

it('refreshes the same cloud file for restore and keeps its grant if preparation fails', async () => {
 const call = vi.mocked(nativeCall)
 call.mockResolvedValueOnce('first-grant').mockRejectedValueOnce(Error('source unavailable'))
  .mockResolvedValueOnce('new-grant').mockResolvedValueOnce(undefined)
 await expect(resolveMediaURL('account', 'file')).resolves.toBe('first-grant')
 await expect(resolveMediaURL('account', 'file')).resolves.toBe('first-grant')
 expect(call).toHaveBeenCalledTimes(1)

 await expect(resolveMediaURL('account', 'file', true)).rejects.toThrow('source unavailable')
 expect(cachedMediaURL('account', 'file')).toBe('first-grant')
 expect(call).not.toHaveBeenCalledWith('media_release', expect.anything())

 await expect(resolveMediaURL('account', 'file', true)).resolves.toBe('new-grant')
 expect(cachedMediaURL('account', 'file')).toBe('new-grant')
 expect(call.mock.calls).toEqual([
  ['media_prepare', {sourceId: 'account', fileId: 'file'}],
  ['media_prepare', {sourceId: 'account', fileId: 'file'}],
  ['media_prepare', {sourceId: 'account', fileId: 'file'}],
  ['media_release', {url: 'first-grant'}],
 ])
})
