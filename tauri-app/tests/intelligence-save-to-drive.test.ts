import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import IntelligenceDriveDialogHost from '@/features/files/drive/IntelligenceDriveDialogHost.vue'
import PanHubResultGroup from '@/features/media/electron/layout/PanHubResultGroup.vue'
import { modalDaoRuShareLink, modalSelectPanDir } from '@/features/media/electron/utils/modal'
import { normalizeMediaAcquisitionRootFolder } from '@/features/media/electron/services/mediaAcquisition/capabilities'
import { bindDrivePane, getDrivePane, hasDrivePane, type DrivePanePort } from '@/features/files/drive/ports'
import { executeAgentTool } from '@/features/netdisk-agent/runtime/mediaScoutTools'
import { useFileSourcesStore } from '@/stores/fileSources'
import { bpToast } from '@/components/bp/BpToast'

vi.mock('@/platform/native', () => ({
  isNative: () => false,
  nativeCall: vi.fn(),
  asAppError: (err: any) => ({ message: err?.message || String(err) }),
}))

const driverListMock = vi.fn().mockResolvedValue({
  entries: [{ id: 'dir-1', name: 'Movies', isDirectory: true, size: 0, playable: false }],
  nextCursor: undefined,
})

vi.mock('@/features/sources/drivers', () => ({
  driver: () => ({ list: driverListMock }),
}))

const body = () => new DOMWrapper(document.body)

describe('intelligence search & agent save-to-drive wiring', () => {
  let restorePane: (() => void) | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: vi.fn().mockResolvedValue('') },
    })
  })

  afterEach(() => {
    restorePane?.()
    restorePane = undefined
    document.body.innerHTML = ''
  })

  it('normalizes aliyun root folder id instead of leaking literal "aliyun"', () => {
    expect(normalizeMediaAcquisitionRootFolder('aliyun', 'aliyun')).toBe('root')
    expect(normalizeMediaAcquisitionRootFolder('aliyun', '')).toBe('root')
    expect(normalizeMediaAcquisitionRootFolder('aliyun', 'backup_root')).toBe('root')
    expect(normalizeMediaAcquisitionRootFolder('aliyun', 'real-folder-id')).toBe('real-folder-id')
  })

  it('handles PanHub "保存到网盘" click via IntelligenceDriveDialogHost and pre-fills share url/password', async () => {
    const sources = useFileSourcesStore()
    sources.accounts = [
      { id: 'quark-1', providerId: 'quark', name: '我的夸克网盘', userId: 'u1', baseUrl: 'https://pan.quark.cn', authOrigins: [] },
    ]
    sources.refresh = vi.fn().mockResolvedValue(undefined) as any

    const host = mount(IntelligenceDriveDialogHost, { attachTo: document.body })
    const group = mount(PanHubResultGroup, {
      props: {
        merged: {
          quark: [{ url: 'https://pan.quark.cn/s/Public123?pwd=abcd', password: '', note: 'Test Movie', datetime: '' }],
        },
        platformInfo: { quark: { name: '夸克网盘', color: '#6366f1' } },
        filterPlatform: 'all',
        sortType: 'default',
      },
      attachTo: document.body,
    })

    await group.get('.ph-save-btn').trigger('click')
    await flushPromises()

    expect(body().text()).toContain('导入分享链接')
    const shareInput = body().get('#DaoRuShareInput').element as HTMLInputElement
    expect(shareInput.value).toBe('https://pan.quark.cn/s/Public123?pwd=abcd')
    expect(hasDrivePane()).toBe(true)

    await body().findAll('button').find(btn => btn.text() === '取消')!.trigger('click')
    await flushPromises()
    expect(hasDrivePane()).toBe(false)

    group.unmount()
    host.unmount()
  })

  it('shows account picker when multiple matching drives exist and restores any previous drive pane on close', async () => {
    const sources = useFileSourcesStore()
    sources.accounts = [
      { id: 'ali-1', providerId: 'aliyun', name: '阿里主号', userId: 'u1', baseUrl: 'https://api.aliyundrive.com', authOrigins: [] },
      { id: 'ali-2', providerId: 'aliyun', name: '阿里备号', userId: 'u2', baseUrl: 'https://api.aliyundrive.com', authOrigins: [] },
    ]
    const existingPane = { sourceId: 'other-pane', action: vi.fn() } as unknown as DrivePanePort
    restorePane = bindDrivePane(existingPane)

    const host = mount(IntelligenceDriveDialogHost, { attachTo: document.body })
    modalDaoRuShareLink('https://www.alipan.com/s/umaDDMR7w4F', '8888')
    await flushPromises()

    expect(body().text()).toContain('选择保存网盘账号')
    await body().findAll('.intel-account-option').find(el => el.text().includes('阿里备号'))!.trigger('click')
    await flushPromises()

    expect(getDrivePane().sourceId).toBe('ali-2')
    const shareInput = body().get('#DaoRuShareInput').element as HTMLInputElement
    expect(shareInput.value).toBe('https://www.alipan.com/s/umaDDMR7w4F')

    await body().findAll('button').find(btn => btn.text() === '取消')!.trigger('click')
    await flushPromises()
    expect(getDrivePane()).toBe(existingPane)

    host.unmount()
  })

  it('opens SelectPanDirModal for modalSelectPanDir without mounted SourceDriveManager', async () => {
    const sources = useFileSourcesStore()
    sources.accounts = [
      { id: 'quark-1', providerId: 'quark', name: '夸克', userId: 'u1', baseUrl: 'https://pan.quark.cn', authOrigins: [] },
    ]
    const host = mount(IntelligenceDriveDialogHost, { attachTo: document.body })
    const onSelect = vi.fn()

    modalSelectPanDir('selectdir', '', onSelect, undefined, undefined, { user_id: 'quark-1', drive_id: 'quark-1' })
    await flushPromises()

    expect(body().text()).toContain('选择保存目录')
    expect(driverListMock).toHaveBeenCalled()

    await body().findAll('button').find(btn => btn.text() === '选择')!.trigger('click')
    await flushPromises()
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(hasDrivePane()).toBe(false)

    host.unmount()
  })

  it('allows Agent panhub_save_share to open searched share links and rejects unsupported share hosts', async () => {
    const sources = useFileSourcesStore()
    sources.accounts = [
      { id: 'ali-1', providerId: 'aliyun', name: '阿里云盘', userId: 'u1', baseUrl: 'https://api.aliyundrive.com', authOrigins: [] },
    ]
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent')

    const res = await executeAgentTool(
      'panhub_save_share',
      { url: 'https://www.alipan.com/s/umaDDMR7w4F', password: '1234' },
      { runId: 'run-agent', contextSnapshot: null },
    )
    expect(res.summary).toContain('已打开网盘分享导入弹窗')
    expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'boxplayer:intelligence-dialog' }))

    await expect(
      executeAgentTool(
        'panhub_save_share',
        { url: 'https://pan.baidu.com/s/1abcde' },
        { runId: 'run-agent', contextSnapshot: null },
      ),
    ).rejects.toThrow(/百度网盘/)

    const warnSpy = vi.spyOn(bpToast, 'warning').mockImplementation(() => '')
    const host = mount(IntelligenceDriveDialogHost, { attachTo: document.body })
    modalDaoRuShareLink('https://pan.quark.cn/s/NoAccount123', '')
    await flushPromises()
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('夸克网盘'))
    host.unmount()
    warnSpy.mockRestore()
    dispatchSpy.mockRestore()
  })
})
