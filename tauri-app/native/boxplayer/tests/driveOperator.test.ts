import { describe, expect, it } from 'bun:test'
import { executeDriveOperator, sanitizeDriveError } from '../driveOperatorHost'
import { request } from '../protocol'

describe('driveOperatorHost (NA-P2.1)', () => {
  it('blocks write operations on readonly protocols like webdav and alist', async () => {
    await expect(
      executeDriveOperator({
        op: 'rename',
        platform: 'webdav',
        userId: 'u1',
        driveId: 'd1',
        fileId: 'f1',
        name: 'new.mkv',
      }),
    ).rejects.toThrow('仅支持只读操作')

    await expect(
      executeDriveOperator({
        op: 'trash',
        platform: 'alist',
        userId: 'u1',
        driveId: 'd1',
        fileIds: ['f1'],
      }),
    ).rejects.toThrow('仅支持只读操作')
  })

  it('rejects unsupported operations and redacts bearer/token secrets in errors', () => {
    const sanitized = sanitizeDriveError('HTTP 401 Bearer secret_abc_123 token=xyz999')
    expect(sanitized).not.toContain('secret_abc_123')
    expect(sanitized).not.toContain('xyz999')
    expect(sanitized).toContain('Bearer [REDACTED]')
    expect(sanitized).toContain('token=[REDACTED]')
  })

  it('validates driveOp protocol arguments safely', async () => {
    const res = await request({
      id: 21,
      method: 'driveOp',
      args: { op: 'unknown_op', platform: 'quark', userId: 'u1', driveId: 'd1' },
    })
    expect(res.error?.code).toBe('BOXPLAYER_STORAGE')
  })

  it('supports stat, mkdir, rename, move, space, and inspectShare via adapter and redacts errors', async () => {
    const adapter = {
      list: async () => [{ id: 'f1', name: 'old.mkv', isDirectory: false, size: 123 }],
      mkdir: async (_p: string, name: string) => `dir_${name}`,
      rename: async () => {},
      move: async () => {},
      trash: async () => {},
      space: async () => ({ totalBytes: 1000, usedBytes: 250 }),
      inspectShare: async () => [{ id: 's1', name: 'S01E01.mkv', isDirectory: false, size: 500 }],
    }

    const statRes = await executeDriveOperator(
      { op: 'stat', platform: 'quark', userId: 'u1', driveId: 'd1', fileId: 'f1', folderId: '0' },
      adapter,
    )
    expect(statRes.ok).toBe(true)
    expect(statRes.items?.[0]?.name).toBe('old.mkv')

    const mkdirRes = await executeDriveOperator(
      { op: 'mkdir', platform: '123', userId: 'u1', driveId: 'd1', folderId: '0', name: 'Season 1' },
      adapter,
    )
    expect(mkdirRes.platform).toBe('cloud123')
    expect(mkdirRes.createdId).toBe('dir_Season 1')

    const spaceRes = await executeDriveOperator(
      { op: 'space', platform: 'guangya', userId: 'u1', driveId: 'd1' },
      adapter,
    )
    expect(spaceRes.space?.usedBytes).toBe(250)

    const shareRes = await executeDriveOperator(
      { op: 'inspectShare', platform: 'quark', userId: 'u1', driveId: 'd1', shareUrl: 'https://pan.quark.cn/s/abc' },
      adapter,
    )
    expect(shareRes.items?.[0]?.name).toBe('S01E01.mkv')
  })

  it('classifies explicit Quark and GuangYa dead-share codes into structured inspectShare responses while keeping auth/passcode failures thrown', async () => {
    const baseAdapter = {
      list: async () => [],
      mkdir: async () => 'dir',
      rename: async () => {},
      move: async () => {},
      trash: async () => {},
    }

    const expiredQuark = await executeDriveOperator(
      { op: 'inspectShare', platform: 'quark', userId: 'u1', driveId: 'd1', shareUrl: 'https://pan.quark.cn/s/dead1' },
      { ...baseAdapter, inspectShare: async () => { throw new Error('QUARK_SHARE_TOKEN_FAILED: code=41011 分享地址已失效') } },
    )
    expect(expiredQuark).toMatchObject({ op: 'inspectShare', platform: 'quark', ok: false, shareStatus: 'expired' })

    const cancelledQuark = await executeDriveOperator(
      { op: 'inspectShare', platform: 'quark', userId: 'u1', driveId: 'd1', shareUrl: 'https://pan.quark.cn/s/dead2' },
      { ...baseAdapter, inspectShare: async () => { throw new Error('QUARK_SHARE_TOKEN_FAILED: code=41012 好友已取消了分享') } },
    )
    expect(cancelledQuark).toMatchObject({ op: 'inspectShare', platform: 'quark', ok: false, shareStatus: 'cancelled' })

    const expiredGuangya = await executeDriveOperator(
      { op: 'inspectShare', platform: 'guangya', userId: 'u1', driveId: 'd1', shareUrl: 'https://guangyapan.com/s/dead3' },
      { ...baseAdapter, inspectShare: async () => { throw new Error('GUANGYA_API_FAILED: /userres/v1/get_share_access_token status=200 code=201 msg=分享已失效') } },
    )
    expect(expiredGuangya).toMatchObject({ op: 'inspectShare', platform: 'guangya', ok: false, shareStatus: 'expired' })

    await expect(
      executeDriveOperator(
        { op: 'inspectShare', platform: 'quark', userId: 'u1', driveId: 'd1', shareUrl: 'https://pan.quark.cn/s/pwd' },
        { ...baseAdapter, inspectShare: async () => { throw new Error('QUARK_SHARE_TOKEN_FAILED: code=41008 提取码错误') } },
      ),
    ).rejects.toThrow('41008')
  })
})
