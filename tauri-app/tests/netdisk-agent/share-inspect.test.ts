import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
const host = vi.hoisted(() => ({ native: vi.fn(), anon: vi.fn(), token: vi.fn(), list: vi.fn() }))
vi.mock('@/platform/native', async original => ({ ...await original<object>(), nativeCall: host.native, isNative: () => true }))
vi.mock('@/features/files/drive/electron/providers/aliImport', () => ({ ApiGetShareAnonymous: host.anon, ApiGetShareToken: host.token, ApiShareFileList: host.list }))
import { inspectShareLinkTree } from '@/features/netdisk-agent/tools/shareInspect'
import { executeAgentTool } from '@/features/netdisk-agent/runtime/mediaScoutTools'
import { useFileSourcesStore } from '@/stores/fileSources'
const quark = 'https://pan.quark.cn/s/fixture'
const ali = 'https://alipan.com/s/fixture12345'
beforeEach(() => {
  vi.resetAllMocks(); setActivePinia(createPinia())
  useFileSourcesStore().accounts = [
    { id: 'quark-fixture', providerId: 'quark', name: 'Fixture', baseUrl: 'https://fixture.invalid', authOrigins: [] },
    { id: 'guangya-fixture', providerId: 'guangya', name: 'Fixture', baseUrl: 'https://fixture.invalid', authOrigins: [] },
  ]
  host.anon.mockResolvedValue({ shareinfo: { share_name: 'Fixture' }, error: '' })
  host.token.mockResolvedValue('synthetic-share-capability')
  host.list.mockResolvedValue({ items: [], next_marker: '' })
  host.native.mockImplementation(async (command, args) => {
    if (command === 'agent_wrap_untrusted') return `<tool-result trust="untrusted">${args.payload}</tool-result>`
    return { ok: true, items: [] }
  })
})

describe('share inspect outcome semantics', () => {
  it.each([
    { code: 'AUTH_EXPIRED', message: '请重新登录账号', retryable: false },
    { code: 'HTTP_TIMEOUT', message: '请求超时，请重试', retryable: true },
    { code: 'HTTP_NETWORK', message: '网络连接失败', retryable: true },
    { code: 'HTTP_404', message: 'HTTP 404', retryable: false },
    { code: 'BOXPLAYER_STORAGE', message: 'QUARK_SHARE_TOKEN_FAILED: code=41027 分享不存在', retryable: false },
  ])('normalizes structured $code as unknown and returns only its safe message', async error => {
    host.native.mockRejectedValueOnce({ ...error, body: 'PRIVATE_BODY_FIXTURE', credentials: 'PRIVATE_CREDENTIAL_FIXTURE' })
    const report = await inspectShareLinkTree({ url: quark })
    expect(report).toMatchObject({ alive: null, note: error.message, items: [] })
    for (const forbidden of ['[object Object]', 'PRIVATE_BODY_FIXTURE', 'PRIVATE_CREDENTIAL_FIXTURE', 'credentials']) expect(JSON.stringify(report)).not.toContain(forbidden)
  })
  it('keeps an opaque object failure unknown without displaying object coercion', async () => {
    host.native.mockRejectedValueOnce({ unexpected: true, body: 'PRIVATE_BODY_FIXTURE' })
    const report = await inspectShareLinkTree({ url: quark })
    expect(report).toMatchObject({ alive: null, note: '分享检查失败，请稍后重试' })
    expect(JSON.stringify(report)).not.toContain('PRIVATE_BODY_FIXTURE')
  })
  it.each([quark, 'https://guangyapan.com/s/fixture', ali])('preserves successful empty shares: %s', async url => {
    expect(await inspectShareLinkTree({ url })).toMatchObject({ alive: true, items: [], videoCount: 0, subtitleCount: 0 })
  })
  it('counts a real successful listing including video/subtitle bytes', async () => {
    host.native.mockResolvedValueOnce({ ok: true, items: [
      { id: 'video', name: 'Fixture.mkv', isDirectory: false, size: 64 },
      { id: 'sub', name: 'Fixture.srt', isDirectory: false, size: 4 },
      { id: 'folder', name: 'Season', isDirectory: true, size: 99 },
    ] })
    expect(await inspectShareLinkTree({ url: quark })).toMatchObject({ alive: true, videoCount: 1, subtitleCount: 1, totalSizeBytes: 68 })
  })
  it.each([
    { shareStatus: 'expired', shareReason: '分享链接已过期失效' },
    { shareStatus: 'cancelled', shareReason: '分享链接已被取消' },
    { shareStatus: 'not_found', shareReason: '分享链接不存在' },
  ] as const)('marks structured native dead-share response as alive:false ($shareStatus)', async dead => {
    host.native.mockResolvedValueOnce({ ok: false, items: [], ...dead })
    const report = await inspectShareLinkTree({ url: quark })
    expect(report).toMatchObject({ alive: false, note: dead.shareReason, items: [] })
  })
  it.each([null, {}, { ok: false, items: [] }, { ok: true }])('does not treat an unconfirmed native response as a successful empty share: %j', async response => {
    host.native.mockResolvedValueOnce(response)
    expect((await inspectShareLinkTree({ url: quark })).alive).toBeNull()
  })
  it.each(['https://unsupported.invalid/s/fixture', 'https://mypikpak.com/s/fixture'])('keeps unsupported checks unknown: %s', async url => {
    expect((await inspectShareLinkTree({ url })).alive).toBeNull()
    expect(host.native).not.toHaveBeenCalled()
  })
  it('does not label a share dead when no account is connected', async () => {
    useFileSourcesStore().accounts = []
    expect((await inspectShareLinkTree({ url: quark })).alive).toBeNull()
    expect(host.native).not.toHaveBeenCalled()
  })
  it.each(['missing-account', 'guangya-fixture', ''])('does not switch to another connected account when explicitly selected source is invalid/mismatched: %s', async preferredSourceId => {
    useFileSourcesStore().accounts.push({ id: 'quark-second', providerId: 'quark', name: 'Second fixture', baseUrl: 'https://fixture.invalid', authOrigins: [] })
    const report = await inspectShareLinkTree({ url: quark, preferredSourceId })
    expect(report.alive).toBeNull()
    expect(report.note).toContain(preferredSourceId === 'guangya-fixture' ? '不匹配' : '不存在或已移除')
    expect(host.native).not.toHaveBeenCalled()
  })
  it('uses the explicitly selected second account and falls back to first only when no source was specified', async () => {
    useFileSourcesStore().accounts.push({ id: 'quark-second', providerId: 'quark', name: 'Second fixture', baseUrl: 'https://fixture.invalid', authOrigins: [] })
    expect((await inspectShareLinkTree({ url: quark, preferredSourceId: 'quark-second' })).alive).toBe(true)
    expect(host.native).toHaveBeenLastCalledWith('boxplayer_request', expect.objectContaining({ args: expect.objectContaining({ userId: 'quark-second', driveId: 'quark-second' }) }))
    expect((await inspectShareLinkTree({ url: quark })).alive).toBe(true)
    expect(host.native).toHaveBeenLastCalledWith('boxplayer_request', expect.objectContaining({ args: expect.objectContaining({ userId: 'quark-fixture', driveId: 'quark-fixture' }) }))
  })
  it.each(['，提取码错误', '，网络错误请重试', '，TooManyRequests', '，分享链接违规禁止访问', ''])('keeps non-authoritative Ali token failures unknown: %s', async token => {
    host.token.mockResolvedValueOnce(token)
    expect((await inspectShareLinkTree({ url: ali })).alive).toBeNull()
    expect(host.list).not.toHaveBeenCalled()
  })
  it.each(['，分享链接被取消分享了', '，分享链接过期失效了', '，ShareLink.Expired'])('only marks authoritative Ali cancellation/expiry dead: %s', async token => {
    host.token.mockResolvedValueOnce(token)
    expect((await inspectShareLinkTree({ url: ali })).alive).toBe(false)
  })
  it.each(['ShareLink.Expired', 'ShareLink.Cancelled'])('recognizes an explicit structured provider invalidation code: %s', async code => {
    host.anon.mockRejectedValueOnce({ code, message: 'provider confirmation', retryable: false })
    expect((await inspectShareLinkTree({ url: ali })).alive).toBe(false)
  })
  it.each(['anon', 'token', 'list'] as const)('normalizes a structured error from the Ali %s call', async stage => {
    host[stage].mockRejectedValueOnce({ code: 'HTTP_TIMEOUT', message: '请求超时，请重试', retryable: true, body: 'PRIVATE_BODY_FIXTURE' })
    const report = await inspectShareLinkTree({ url: ali })
    expect(report).toMatchObject({ alive: null, note: '请求超时，请重试' })
    expect(JSON.stringify(report)).not.toContain('PRIVATE_BODY_FIXTURE')
  })
  it.each(['error 429', '分享文件夹不存在', 'AccessTokenInvalid', 'ShareLink.Forbidden'])('does not convert failed Ali pagination to alive/dead: %s', async next_marker => {
    host.list.mockResolvedValueOnce({ items: [], next_marker })
    expect((await inspectShareLinkTree({ url: ali })).alive).toBeNull()
  })
  it('does not claim success after a partially read listing failed', async () => {
    host.list.mockResolvedValueOnce({ items: [{ file_id: 'partial', name: 'Partial.mkv', isDir: false, size: 64 }], next_marker: 'error 503' })
    expect(await inspectShareLinkTree({ url: ali })).toMatchObject({ alive: null, items: [] })
  })
})

describe('share_inspect_tree model/UI summary', () => {
  it.each(['success', 'unknown', 'expired'])('uses distinct %s summaries and preserves three states in wrapped model data', async mode => {
    const url = mode === 'expired' ? ali : quark
    if (mode === 'expired') host.token.mockResolvedValueOnce('，分享链接过期失效了')
    if (mode === 'unknown') host.native.mockRejectedValueOnce({ code: 'AUTH_EXPIRED', message: '请重新登录账号', retryable: false })
    const result = await executeAgentTool('share_inspect_tree', { url }, { runId: 'fixture-run', contextSnapshot: null })
    const alive = mode === 'success' ? true : mode === 'expired' ? false : null
    expect(result.wrappedPayload).toContain(`"alive": ${alive}`)
    expect(result.summary).toContain(mode === 'success' ? '分享有效' : mode === 'expired' ? '已确认失效' : '分享状态未知')
    if (mode === 'unknown') { expect(result.summary).toContain('请重新登录账号'); expect(result.summary).not.toContain('失效'); expect(result.summary).not.toContain('[object Object]') }
  })
})
