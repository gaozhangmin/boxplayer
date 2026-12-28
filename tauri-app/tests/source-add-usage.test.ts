import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nativeCall } from '@/platform/native'

const core = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }))
vi.mock('@tauri-apps/api/core', () => core)
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
const attemptId = '00000000-0000-4000-8000-000000000001'
const args = {
  requestId: 'synthetic-request', providerId: 'emby', baseUrl: 'https://synthetic.invalid/emby',
  name: 'SYNTHETIC_NAME', username: 'SYNTHETIC_USERNAME', password: 'SYNTHETIC_PASSWORD',
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('crypto', { randomUUID: () => attemptId })
})
afterEach(() => vi.unstubAllGlobals())

const events = () => core.invoke.mock.calls.filter(([command]) => command === 'usage_event').map(([, event]) => event)
const expected = (terminal: string, failureCode?: string, source = 'emby') => [
  { action: 'source_add_start', source, view: attemptId },
  { action: terminal, source, view: attemptId, ...(failureCode !== undefined && { failureCode }) },
]

it.each([
  ['LOGIN_CANCELLED', 'source_add_cancelled', undefined],
  ['LOGIN_BUSY', 'source_add_failed', 'LOGIN_BUSY'],
  ['LOGIN_BAD_REQUEST', 'source_add_failed', 'LOGIN_BAD_REQUEST'],
  ['LOGIN_AUTH_REQUIRED', 'source_add_failed', 'LOGIN_AUTH_REQUIRED'],
  ['LOGIN_FORBIDDEN', 'source_add_failed', 'LOGIN_FORBIDDEN'],
  ['LOGIN_ENDPOINT', 'source_add_failed', 'LOGIN_ENDPOINT'],
  ['LOGIN_RATE_LIMITED', 'source_add_failed', 'LOGIN_RATE_LIMITED'],
  ['LOGIN_SERVER_ERROR', 'source_add_failed', 'LOGIN_SERVER_ERROR'],
  ['LOGIN_RESPONSE_INVALID', 'source_add_failed', 'LOGIN_RESPONSE_INVALID'],
  ['LOGIN_FAILED', 'source_add_failed', 'LOGIN_FAILED'],
  ['INVALID_USER_AGENT', 'source_add_failed', 'INVALID_USER_AGENT'],
  ['URL_INVALID', 'source_add_failed', 'URL_INVALID'],
  ['HTTP_NETWORK', 'source_add_failed', 'HTTP_NETWORK'],
  ['HTTP_BODY', 'source_add_failed', 'HTTP_BODY'],
  ['BODY_LIMIT', 'source_add_failed', 'BODY_LIMIT'],
  ['TIMEOUT', 'source_add_failed', 'TIMEOUT'],
  ['PROXY_INVALID', 'source_add_failed', 'PROXY_INVALID'],
  ['REDIRECT_INVALID', 'source_add_failed', 'REDIRECT_INVALID'],
  ['REDIRECT_LIMIT', 'source_add_failed', 'REDIRECT_LIMIT'],
  ['REDIRECT_ORIGIN', 'source_add_failed', 'REDIRECT_ORIGIN'],
  ['HEADER_INVALID', 'source_add_failed', 'HEADER_INVALID'],
  ['ACCOUNT_INVALID', 'source_add_failed', 'ACCOUNT_INVALID'],
  ['ACCOUNT_STORAGE', 'source_add_failed', 'ACCOUNT_STORAGE'],
  ['CREDENTIAL_STORE', 'source_add_failed', 'CREDENTIAL_STORE'],
  ['SYNTHETIC_PRIVATE_URL', 'source_add_failed', 'UNKNOWN'],
] as [string, string, string | undefined][])('records %s as a distinct terminal outcome without sending error or credentials', async (code, terminal, failureCode) => {
  const failure = { code, message: 'SYNTHETIC_ERROR', retryable: false }
  core.invoke.mockImplementation(async command => {
    if (command === 'usage_event') return ''
    throw failure
  })
  await expect(nativeCall('server_login', args)).rejects.toBe(failure)
  expect(events()).toEqual(expected(terminal, failureCode))
})

it('records successful source persistence and excludes editing an existing source', async () => {
  const account = { id: 'synthetic', providerId: 'emby' }
  core.invoke.mockImplementation(async command => command === 'usage_event' ? '' : account)
  await expect(nativeCall('server_login', args)).resolves.toEqual(account)
  expect(events()).toEqual(expected('source_add_success'))
  core.invoke.mockClear()
  await nativeCall('server_update_connection', { ...args, accountId: account.id })
  await nativeCall('account_save', { account })
  expect(events()).toEqual([])
})

it('limits the failure code to Emby and Jellyfin server_login only', async () => {
  const failure = { code: 'LOGIN_FORBIDDEN', message: 'SYNTHETIC_ERROR', retryable: false }
  core.invoke.mockImplementation(async command => {
    if (command === 'usage_event') return ''
    throw failure
  })
  await expect(nativeCall('server_login', { ...args, providerId: 'jellyfin' })).rejects.toBe(failure)
  expect(events()).toEqual(expected('source_add_failed', 'LOGIN_FORBIDDEN', 'jellyfin'))
  core.invoke.mockClear()
  await expect(nativeCall('server_login', { ...args, providerId: 'alist' })).rejects.toBe(failure)
  expect(events()).toEqual(expected('source_add_failed', undefined, 'alist'))
  core.invoke.mockClear()
  await expect(nativeCall('account_save', { account: { providerId: 'emby' } })).rejects.toBe(failure)
  expect(events()).toEqual(expected('source_add_failed'))
})
