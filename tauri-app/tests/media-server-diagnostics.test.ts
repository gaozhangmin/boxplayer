import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reportMediaServerDecodeFailure } from '@/features/sources/transport'
import { nativeCall } from '@/platform/native'
import type { Account } from '@/features/sources/contracts'

vi.mock('@/platform/native', () => ({
  nativeCall: vi.fn().mockResolvedValue(undefined),
}))

describe('Tauri media server decode diagnostic reporting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('captures redacted JSON top keys and node shapes without leaking private text', () => {
    const account = {
      id: 'srv-1',
      providerId: 'emby',
      name: 'My Emby',
      baseUrl: 'https://emby.example.com:8920',
      userId: 'u1',
      deviceId: 'dev1',
      authOrigins: ['https://emby.example.com:8920'],
    } as Account

    reportMediaServerDecodeFailure(
      account,
      'GET',
      'https://emby.example.com:8920/emby/Users/u1/Items?Fields=Size&api_key=secret-token',
      'GetItems',
      {
        status: 200,
        headers: { server: 'cloudflare', 'content-type': 'application/json' },
        body: [],
        finalUrl: 'https://emby.example.com:8920/emby/Users/u1/Items',
      },
      {
        decodingKind: 'key_not_found',
        codingPath: 'Items',
        expectedType: 'Array',
        actualType: 'missing',
        parsed: { items: [{ Name: 'secret-movie-title', RunTimeTicks: '123456' }], TotalRecordCount: 1 },
      },
    )

    expect(vi.mocked(nativeCall)).toHaveBeenCalledTimes(1)
    const [cmd, payload] = vi.mocked(nativeCall).mock.calls[0]
    expect(cmd).toBe('report_network_diagnostic')
    const serialized = JSON.stringify(payload)
    expect(serialized).toContain('GetItems')
    expect(serialized).toContain('TotalRecordCount')
    expect(serialized).toContain('server=cloudflare')
    expect(serialized).not.toContain('secret-movie-title')
    expect(serialized).not.toContain('123456')
  })
})
