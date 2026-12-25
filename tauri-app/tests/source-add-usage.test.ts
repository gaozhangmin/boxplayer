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
const expected = (terminal: string) => [
  { action: 'source_add_start', source: 'emby', view: attemptId },
  { action: terminal, source: 'emby', view: attemptId },
]

it.each([
  ['LOGIN_CANCELLED', 'source_add_cancelled'],
  ['LOGIN_FAILED', 'source_add_failed'],
  ['TIMEOUT', 'source_add_failed'],
])('records %s as a distinct terminal outcome without sending error or credentials', async (code, terminal) => {
  const failure = { code, message: 'SYNTHETIC_ERROR', retryable: false }
  core.invoke.mockImplementation(async command => {
    if (command === 'usage_event') return ''
    throw failure
  })
  await expect(nativeCall('server_login', args)).rejects.toBe(failure)
  expect(events()).toEqual(expected(terminal))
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
