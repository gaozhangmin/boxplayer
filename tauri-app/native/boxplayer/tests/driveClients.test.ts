import { afterEach, describe, expect, it } from 'bun:test'
import { createBoxPlayerDriveClient } from '../driveClients'
import { providerFolderId } from '../driveIdentity'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('boxplayer Aliyun driveId & folder normalization', () => {
  it('normalizes aliyun root aliases and unwraps JSON directory tokens', () => {
    expect(providerFolderId('aliyun', 'aliyun')).toBe('root')
    expect(providerFolderId('aliyun', 'alipan')).toBe('root')
    expect(providerFolderId('aliyun', 'backup_root')).toBe('root')
    expect(providerFolderId('aliyun', '{"driveId":"778899","fileId":"folder-xyz"}')).toBe('folder-xyz')
  })

  it('resolves numeric Aliyun resource_drive_id instead of sending placeholder/UUID driveId', async () => {
    const requests: Array<{ url: string; body: any }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
      requests.push({ url, body })
      if (url === 'https://user.aliyundrive.com/v2/user/get') {
        return new Response(JSON.stringify({ resource_drive_id: '22334455', default_drive_id: '11223344' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.startsWith('https://api.aliyundrive.com/adrive/v3/file/list') && body.share_id) {
        return new Response(
          JSON.stringify({
            items: [{ file_id: 'share-file-1', name: 'Movie.mkv', type: 'file', size: 1024 }],
            next_marker: '',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === 'https://api.aliyundrive.com/adrive/v3/file/list') {
        return new Response(
          JSON.stringify({
            items: [{ file_id: 'f1', name: 'Folder', type: 'folder', size: 0 }],
            next_marker: '',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === 'https://api.aliyundrive.com/v2/share_link/get_share_token') {
        return new Response(JSON.stringify({ share_token: 'st-token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === 'https://api.aliyundrive.com/adrive/v4/batch') {
        return new Response(JSON.stringify({ responses: [{ id: 'share-file-1', status: 201, body: {} }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch

    const client = await createBoxPlayerDriveClient({
      platform: 'aliyun',
      userId: 'acct-uuid-1',
      driveId: 'aliyun',
    })
    const items = await client.listFiles('root')
    expect(items).toEqual([{ id: 'f1', name: 'Folder', isDirectory: true, size: 0 }])
    const listReq = requests.find(r => r.url.endsWith('/adrive/v3/file/list') && !r.body.share_id)
    expect(listReq?.body?.drive_id).toBe('22334455')

    await client.importShare!({
      url: 'https://www.alipan.com/s/umaDDMR7w4F',
      password: '',
      directoryId: 'root',
    })
    const batchReq = requests.find(r => r.url.endsWith('/adrive/v4/batch'))
    expect(batchReq?.body?.requests?.[0]?.body?.to_drive_id).toBe('22334455')
    expect(requests.filter(r => r.url === 'https://user.aliyundrive.com/v2/user/get')).toHaveLength(1)
  })
})
