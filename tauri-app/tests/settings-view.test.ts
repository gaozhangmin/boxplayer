import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import App from '@/entries/settings/App.vue'
import { defaultSettings, defaultPlaybackPreferences } from '@/platform/contracts'
import * as native from '@/platform/native'
import { resetSystemFontsCache } from '@/features/settings/systemFonts'
import { useMembershipStore } from '@/stores/membership'
import { useFileSourcesStore } from '@/stores/fileSources'
import { accountsList } from '@/features/sources/transport'
const events = vi.hoisted(() => ({ handlers: new Map<string, (event: { payload: unknown }) => void>() }))
const catalogFixture = vi.hoisted(() => ({ ensureLoaded: vi.fn(), update: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => { events.handlers.set(name, handler); return () => events.handlers.delete(name) }), emit: vi.fn(async () => {}) }))
vi.mock('@/features/sources/transport',async original=>({...await original<object>(),accountsList:vi.fn(async()=>[])}))
vi.mock('@/features/library/catalog', async original => ({ ...await original<object>(), useVideoCatalog: () => catalogFixture }))
let snapshot = defaultSettings()
vi.mock('@/platform/native', async importOriginal => {
  const actual = await importOriginal<typeof import('@/platform/native')>()
  return { ...actual, isNative: vi.fn(() => true), runtimeInfo: vi.fn(), listSystemFonts: vi.fn(async () => ['PingFang SC', 'Fixture Sans', 'Helvetica Neue']), nativeCall:vi.fn(), openFile:vi.fn(async()=>null), localSources:vi.fn(async()=>[]), inspectMigration:vi.fn(), importMigration:vi.fn(), exportMigration:vi.fn(), getSettings: vi.fn(), updateSettings: vi.fn(), onSettingsChanged: vi.fn(async () => () => {}) }
})
vi.mock('vue-sonner', () => ({ Toaster: { template: '<div />' }, toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))
beforeEach(() => {
  vi.clearAllMocks()
  resetSystemFontsCache()
  events.handlers.clear()
  window.history.replaceState({}, '', '/settings.html')
  snapshot = defaultSettings()
  vi.mocked(accountsList).mockResolvedValue([])
  vi.mocked(native.localSources).mockResolvedValue([])
  vi.mocked(native.listSystemFonts).mockResolvedValue(['PingFang SC', 'Fixture Sans', 'Helvetica Neue'])
  vi.mocked(native.updateSettings).mockImplementation(async (_revision, patch) => { snapshot = { ...snapshot, ...patch, playbackPreferences: { ...defaultPlaybackPreferences(), ...snapshot.playbackPreferences, ...patch.playbackPreferences }, revision: snapshot.revision + 1 }; return structuredClone(snapshot) })
  vi.mocked(native.isNative).mockReturnValue(true)
  vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(native.runtimeInfo).mockResolvedValue({ schemaVersion: 1, platform: 'macos', dataDirectory: '/dev-only', version: '0.1.0', pendingOpen: [] })
})
async function render(stubs: Record<string, any> = {}, pinia = createPinia()) {
  const wrapper = mount(App, { global: { plugins: [pinia], stubs } })
  const { useSettingsStore } = await import('@/stores/settings')
  await useSettingsStore(pinia).initialize()
  await flushPromises()
  return wrapper
}
describe('settings view', () => {
  it('shows membership and account as separate settings rows', async () => {
    const pinia = createPinia()
    const wrapper = await render({}, pinia)
    const rows = () => wrapper.findAll('.settings-membership-row')
    expect(rows().map(row => row.text())).toEqual(['BoxPlayer Pro解锁 Pro', '登录'])

    const account = { id: 'settings-fixture', providerId: 'boxplayer' as const,
      name: 'fixture@example.test', baseUrl: '', authOrigins: [] }
    useFileSourcesStore(pinia).accounts = [account]
    useMembershipStore(pinia).membership = { accountId: account.id, isPro: true,
      plan: '', productId: 'desktop_lifetime', entitlementScope: 'desktop', currentPeriodEnd: null }
    await flushPromises()
    expect(rows().map(row => row.text())).toEqual(['BoxPlayer Pro终身 · 查看订阅', '账号fixture@example.test'])
    expect(rows()[0].get('.settings-membership-icon').classes()).toContain('is-pro')
    const membership = useMembershipStore(pinia)
    membership.loading = true
    membership.accountsLoading = true
    await flushPromises()
    expect(rows()[0].text()).toBe('BoxPlayer Pro终身 · 查看订阅')
    expect(rows()[0].get('.settings-membership-icon').classes()).toContain('is-pro')
    membership.loading = false
    membership.accountsLoading = false
    for (const [productId, expected] of [['web_yearly', '包年'], ['web_monthly', '包月'], ['com.boxplayer.account.pro', '']] as const) {
      membership.membership = { accountId: account.id, isPro: true, plan: '',
        productId, entitlementScope: 'all', currentPeriodEnd: null }
      await flushPromises()
      expect(rows()[0].find('.settings-membership-period').exists() ? rows()[0].get('.settings-membership-period').text() : '').toBe(expected)
    }
    wrapper.unmount()
  })

  it('persists the selected theme through the Rust boundary', async () => {
    vi.mocked(native.updateSettings).mockResolvedValue({ ...defaultSettings(), revision: 1, theme: 'dark' })
    const wrapper = await render()
    await wrapper.get('[data-testid="theme-dark"]').trigger('click')
    await flushPromises()
    expect(native.updateSettings).toHaveBeenCalledWith(0, { theme: 'dark' })
    expect(wrapper.get('[data-testid="theme-dark"]').attributes('aria-checked')).toBe('true')
    wrapper.unmount()
  })
  it('changes the macOS Dock choice without a default button while locking Pro icons for free accounts', async () => {
    const wrapper = await render()
    const option = (id: string) => wrapper.get(`[data-testid="app-icon-${id}"]`)
    const groups = wrapper.findAll('.app-icon-group')
    expect(groups.map(group => group.findAll('button').length)).toEqual([5, 5, 5, 5, 5])
    expect(groups[0].findAll('button').every(button => 'disabled' in button.attributes())).toBe(true)
    expect(groups[0].get('summary').text()).toContain('BoxPlayer Pro')
    expect(groups.every(group => group.element.tagName === 'DETAILS')).toBe(true)
    expect(wrapper.find('[data-testid="app-icon-default"]').exists()).toBe(false)
    expect(wrapper.find('.app-icon-option[aria-pressed="true"]').exists()).toBe(false)
    expect(option('celadon').attributes()).toHaveProperty('disabled')
    await option('celadon').trigger('click')
    expect(native.updateSettings).not.toHaveBeenCalled()
    await option('invertedDark').trigger('click')
    await flushPromises()
    expect(native.updateSettings).toHaveBeenCalledWith(0, { appIcon: 'invertedDark' })
    expect(option('invertedDark').attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it.each([
    ['apple_all', 'com.boxplayer.lifetimely'],
    ['apple_mac', 'com.macos.boxplayer.lifetimely'],
    ['android', 'android_lifetime'],
    ['desktop', 'desktop_lifetime'],
  ])('uses device-authorized Pro instead of the %s purchase badge for icons', async (scope, productId) => {
    const pinia = createPinia()
    const wrapper = await render({}, pinia)
    const account = { id: 'icon-pro', providerId: 'boxplayer' as const, name: 'Fixture', baseUrl: '', authOrigins: [] }
    useFileSourcesStore(pinia).accounts = [account]
    const member = useMembershipStore(pinia)
    member.membership = { accountId: account.id, isPro: true, plan: 'lifetime', productId,
      entitlementScope: scope, currentPeriodEnd: null }
    await flushPromises()
    const icon = () => wrapper.get('[data-testid="app-icon-celadon"]')
    expect(icon().attributes()).not.toHaveProperty('disabled')
    await icon().trigger('click')
    await flushPromises()
    expect(native.updateSettings).toHaveBeenCalledWith(0, { appIcon: 'celadon' })
    member.membership = { ...member.membership!, isPro: false }
    await flushPromises()
    expect(icon().attributes()).toHaveProperty('disabled')
    member.membership = undefined
    await flushPromises()
    expect(icon().attributes()).toHaveProperty('disabled')
    wrapper.unmount()
  })

  it.each(['windows', 'linux'] as const)('shows the app icon picker on %s', async (platform) => {
    vi.mocked(native.runtimeInfo).mockResolvedValue({
      schemaVersion: 1, platform, dataDirectory: '/dev-only', version: '0.1.0', pendingOpen: [],
    })
    const wrapper = await render()
    expect(wrapper.find('.app-icon-picker').exists()).toBe(true)
    wrapper.unmount()
  })

  it('disables editable settings in browser preview and states the limit', async () => {
    vi.mocked(native.isNative).mockReturnValue(false)
    const wrapper = await render()
    expect(wrapper.get('fieldset').attributes()).toHaveProperty('disabled')
    expect(wrapper.text()).toContain('浏览器预览')
    expect(native.getSettings).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

it('inspects a migration manifest without importing, and shows import counts separately',async()=>{
 vi.mocked(native.inspectMigration).mockResolvedValue({schemaVersion:2,sourceVersion:'5.0.40',tables:{media:3,positions:2},sha256:'synthetic'})
 vi.mocked(native.importMigration).mockResolvedValue({applied:true,sourceCount:1,positionCount:2,mediaCount:3,preferences:{}})
 const wrapper=await render();await wrapper.findAll('button').find(row=>row.text()==='数据迁移')!.trigger('click');await wrapper.findAll('button').find(row=>row.text()==='检查迁移文件')!.trigger('click');await flushPromises();expect(wrapper.text()).toContain('media: 3');expect(native.importMigration).not.toHaveBeenCalled();await wrapper.findAll('button').find(row=>row.text()==='导入迁移数据')!.trigger('click');await flushPromises();expect(wrapper.text()).toContain('3 个视频');wrapper.unmount()
})

it('saves custom proxy settings and tests the draft without changing saved settings',async()=>{
 const wrapper=await render();await wrapper.findAll('button').find(row=>row.text()==='网络与代理')!.trigger('click')
 expect((wrapper.get('[data-testid="proxy-mode"]').element as HTMLSelectElement).value).toBe('system')
 await wrapper.get('[data-testid="proxy-mode"]').setValue('custom');await wrapper.get('[data-testid="proxy-url"]').setValue('socks5h://127.0.0.1:7890')
 vi.mocked(native.nativeCall).mockResolvedValue({milliseconds:85});await wrapper.get('[data-testid="proxy-test"]').trigger('click');await flushPromises()
 expect(native.nativeCall).toHaveBeenCalledWith('network_proxy_test',{proxy:{mode:'custom',url:'socks5h://127.0.0.1:7890'}});expect(native.updateSettings).not.toHaveBeenCalled();expect(wrapper.text()).toContain('Dropbox 连接正常')
 vi.mocked(native.updateSettings).mockResolvedValue({...defaultSettings(),revision:1,proxy:{mode:'custom',url:'socks5h://127.0.0.1:7890'}})
 await wrapper.get('form').trigger('submit');await flushPromises();expect(native.updateSettings).toHaveBeenCalledWith(0,{proxy:{mode:'custom',url:'socks5h://127.0.0.1:7890'}});wrapper.unmount()
})
it('rejects a proxy URL containing credentials before saving or testing',async()=>{
 const wrapper = await render()
 // Mount reads diagnostics settings. Restrict these assertions to the proxy actions.
 vi.mocked(native.nativeCall).mockClear()
 await wrapper.findAll('button').find(row=>row.text()==='网络与代理')!.trigger('click')
 await wrapper.get('[data-testid="proxy-mode"]').setValue('custom')
 await wrapper.get('[data-testid="proxy-url"]').setValue('http://user:secret@localhost:7890')
 await wrapper.get('form').trigger('submit')
 await wrapper.get('[data-testid="proxy-test"]').trigger('click')
 await flushPromises()
 expect(native.updateSettings).not.toHaveBeenCalled()
 expect(native.nativeCall).not.toHaveBeenCalled()
 wrapper.unmount()
})

it('opens Add provider directly from sidebar into its own full content route',async()=>{
 vi.mocked(native.nativeCall).mockImplementation(async(command:string)=>command==='intelligence_config'?{} as any:undefined as any)
 const wrapper=await render()
 const navigation=wrapper.get('nav[aria-label="偏好设置"]')
 const add=navigation.findAll('button').find(button=>button.text()==='添加供应商')!
 expect(add).toBeDefined();await add.trigger('click');await flushPromises()
 expect(wrapper.get('.settings-pane-title h1').text()).toBe('添加供应商')
 expect(wrapper.get('.settings-body').classes()).toContain('provider-page')
 expect(wrapper.find('.cc-switch-catalog').exists()).toBe(true)
 expect(wrapper.find('.cc-empty').exists()).toBe(false)
 expect(wrapper.find('.ai-reedy-label').exists()).toBe(false)
 await navigation.findAll('button').find(button=>button.text()==='AI 与媒体获取')!.trigger('click');await flushPromises()
 expect(wrapper.find('.cc-switch-catalog').exists()).toBe(false)
 expect(wrapper.find('.cc-provider-manager').exists()).toBe(false)
 expect(wrapper.text()).toContain('Reedy')
 wrapper.unmount()
})


const orderedPanels = [
  'sync',
  'general', 'language',
  'video-notes', 'migration', 'storage',
  'media-library', 'series-versions',
  'player', 'shortcuts',
  'video', 'audio', 'subtitle', 'danmaku',
  'providers', 'add-provider', 'ai',
  'launch', 'network', 'transfers', 'about',
] as const
const macPanels = ['player','video','audio','subtitle','shortcuts','language','danmaku','media-library','series-versions','sync'] as const
async function navigate(wrapper: Awaited<ReturnType<typeof render>>, panel: string) {
 await wrapper.get(`[data-testid="settings-nav-${panel}"]`).trigger('click'); await flushPromises()
}
it('puts sync first, keeps AI after common settings, and mounts all panels',async()=>{
 const wrapper=await render()
 expect(wrapper.findAll('.settings-nav .settings-tab').map(button=>button.attributes('data-testid')?.replace('settings-nav-',''))).toEqual([...orderedPanels])
 expect(wrapper.findAll('.settings-nav-group-title').map(el=>el.text())).toEqual(['通用','数据','媒体库','播放器','音视频','AI 与智能','桌面与网络'])
 for(const panel of macPanels){await navigate(wrapper,panel);expect(wrapper.get(`[data-testid="settings-nav-${panel}"]`).attributes('aria-current')).toBe('page');expect(wrapper.get('.settings-pane-title h1').text()).toBe(wrapper.get(`[data-testid="settings-nav-${panel}"]`).attributes('aria-label'))}
 await navigate(wrapper,'media-library');expect(wrapper.find('[data-testid="library-preferences"]').exists()).toBe(true);expect(wrapper.find('[data-testid="series-preferences"]').exists()).toBe(false)
 await navigate(wrapper,'series-versions');expect(wrapper.find('[data-testid="series-preferences"]').exists()).toBe(true);expect(wrapper.find('[data-testid="library-preferences"]').exists()).toBe(false)
 expect(native.updateSettings).not.toHaveBeenCalled();wrapper.unmount()
})
it.each([...orderedPanels])('opens initial URL panel=%s through the same panel registry',async panel=>{
 window.history.replaceState({},'',`/settings.html?panel=${panel}`)
 const wrapper=await render();expect(wrapper.get(`[data-testid="settings-nav-${panel}"]`).attributes('aria-current')).toBe('page');wrapper.unmount()
})
it('routes settings:panel to every panel, ignores unknown events and defaults unknown URLs to general',async()=>{
 window.history.replaceState({},'','/settings.html?panel=not-supported')
 const wrapper=await render();expect(wrapper.get('[data-testid="settings-nav-general"]').attributes('aria-current')).toBe('page')
 const handle=events.handlers.get('settings:panel')!
 expect(handle).toBeTypeOf('function')
 for(const panel of [...orderedPanels]){handle({payload:panel});await flushPromises();expect(wrapper.get(`[data-testid="settings-nav-${panel}"]`).attributes('aria-current')).toBe('page')}
 handle({payload:'not-supported'});await flushPromises();expect(wrapper.get('[data-testid="settings-nav-about"]').attributes('aria-current')).toBe('page')
 wrapper.unmount();expect(events.handlers.has('settings:panel')).toBe(false)
})
it('registers the panel listener before asking native to deliver a queued panel', async () => {
  window.history.replaceState({}, '', '/settings.html?generation=4&panel=general')
  const invoke = vi.mocked(native.nativeCall)
  invoke.mockImplementation(async (command) => {
    if (command === 'settings_window_ready') {
      const deliver = events.handlers.get('settings:panel')
      expect(deliver).toBeTypeOf('function')
      deliver?.({ payload: 'about' })
    }
    return undefined as never
  })
  try {
    const wrapper = await render()
    expect(invoke).toHaveBeenCalledWith('settings_window_ready', { generation: 4 })
    expect(wrapper.get('[data-testid="settings-nav-about"]').attributes('aria-current')).toBe('page')
    wrapper.unmount()
  } finally {
    invoke.mockReset()
  }
})
it.each([
 ['player','seekForwardSeconds',30],['video','hardwareDecode',false],['audio','audioDelay',1.5],['subtitle','subtitleFont','Fixture Sans'],
] as const)('saves the %s playback group through an isolated nested patch',async(panel,key,value)=>{
 const wrapper=await render();await navigate(wrapper,panel)
 const input=wrapper.get(`[data-testid="playback-${key}"]`)
 if(typeof value==='boolean')await input.trigger('click');else await input.setValue(value)
 await flushPromises();expect(native.updateSettings).toHaveBeenCalledWith(0,{playbackPreferences:{[key]:value}})
 expect(wrapper.get('[role="status"]').text()).toContain('已保存')
 const {useSettingsStore}=await import('@/stores/settings');expect(useSettingsStore().value.playbackPreferences?.subtitleColor).toBe('#FFFFFF')
 wrapper.unmount()
})
it('uses dropdown selectors (no free-text inputs) for audio/subtitle language and system font',async()=>{
 const wrapper=await render()
 await navigate(wrapper,'audio')
 const audioLang=wrapper.get('[data-testid="playback-audioLanguage"]')
 expect(audioLang.element.tagName).toBe('SELECT')
 await audioLang.setValue('ja-JP');await flushPromises()
 expect(native.updateSettings).toHaveBeenLastCalledWith(0,{playbackPreferences:{audioLanguage:'ja-JP'}})
 await navigate(wrapper,'subtitle')
 const subLang=wrapper.get('[data-testid="playback-subtitleLanguage"]')
 const subFont=wrapper.get('[data-testid="playback-subtitleFont"]')
 expect(subLang.element.tagName).toBe('SELECT')
 expect(subFont.element.tagName).toBe('SELECT')
 expect(subFont.findAll('option').map(o=>o.attributes('value'))).toContain('PingFang SC')
 await subLang.setValue('zh-CN');await flushPromises()
 expect(native.updateSettings).toHaveBeenLastCalledWith(1,{playbackPreferences:{subtitleLanguage:'zh-CN'}})
 wrapper.unmount()
})
it('retains confirmed playback values on save failure and rejects invalid input before persistence',async()=>{
 const wrapper=await render();await navigate(wrapper,'player')
 vi.mocked(native.updateSettings).mockRejectedValueOnce(new Error('Disk full'))
 const input=wrapper.get<HTMLInputElement>('[data-testid="playback-seekForwardSeconds"]');await input.setValue(30);await flushPromises()
 expect(wrapper.get('[role="alert"]').text()).toContain('Disk full');expect(input.element.value).toBe('5');expect(wrapper.find('[role="status"]').exists()).toBe(false)
 vi.mocked(native.updateSettings).mockClear();await input.setValue(0);await flushPromises();expect(native.updateSettings).not.toHaveBeenCalled();expect(input.element.value).toBe('5')
 wrapper.unmount()
})
it('reads server accounts once while moving between playback modes and reuses the actual server quality form',async()=>{
 vi.mocked(accountsList).mockResolvedValue([{id:'fixture-emby',providerId:'emby',name:'Fixture Emby',baseUrl:'https://fixture.invalid',authOrigins:[]}])
 const wrapper=await render();await navigate(wrapper,'player')
 for(const panel of ['video','audio','subtitle','player'])await navigate(wrapper,panel)
 expect(accountsList).toHaveBeenCalledOnce();expect(native.localSources).toHaveBeenCalledOnce()
 await wrapper.get('[data-testid="playback-server-source"]').setValue('fixture-emby')
 await wrapper.get('.playback-server-open').trigger('click');await flushPromises()
 expect(wrapper.find('form.playback-settings').exists()).toBe(true);expect(wrapper.text()).not.toContain('复用现有')
 wrapper.unmount()
})
it('opens the complete account and Trakt components and loads the catalog before applying sync progress',async()=>{
 const wrapper=await render({BoxPlayerAccount:{name:'BoxPlayerAccount',template:'<div data-testid="account-component" />'},TraktAccount:{name:'TraktAccount',props:['visible'],emits:['close','progress'],template:'<div data-testid="trakt-component" />'}})
 await wrapper.findAll('.settings-membership-row')[1].trigger('click');expect(wrapper.find('[data-testid="account-component"]').exists()).toBe(true)
 await navigate(wrapper,'sync');expect(wrapper.find('[data-testid="account-component"]').exists()).toBe(false)
 await wrapper.get('[data-testid="settings-open-trakt"]').trigger('click');expect(wrapper.getComponent({name:'TraktAccount'}).props('visible')).toBe(true)
 const calls:string[]=[];catalogFixture.ensureLoaded.mockImplementation(async()=>{calls.push('load')});catalogFixture.update.mockImplementation(async()=>{calls.push('update')})
 wrapper.getComponent({name:'TraktAccount'}).vm.$emit('progress',[]);await flushPromises();expect(calls).toEqual(['load','update'])
 wrapper.unmount()
})


it('offers only working Show and Hidden title modes',async()=>{
 const wrapper=await render();await navigate(wrapper,'player')
 expect(wrapper.get('[data-testid="playback-playbackTitleMode"]').findAll('option').map(option=>option.attributes('value'))).toEqual(['Show','Hidden'])
 expect(native.updateSettings).not.toHaveBeenCalled();wrapper.unmount()
})
it('preserves legacy Editable title mode on mount and unrelated saves without selecting a replacement',async()=>{
 snapshot={...defaultSettings(),playbackPreferences:{...defaultPlaybackPreferences(),playbackTitleMode:'Editable'}}
 vi.mocked(native.getSettings).mockResolvedValue(structuredClone(snapshot))
 const wrapper=await render();await navigate(wrapper,'player')
 const {useSettingsStore}=await import('@/stores/settings')
 expect(useSettingsStore().value.playbackPreferences?.playbackTitleMode).toBe('Editable')
 expect(native.updateSettings).not.toHaveBeenCalled()
 const selector=wrapper.get<HTMLSelectElement>('[data-testid="playback-playbackTitleMode"]')
 expect(selector.findAll('option').map(option=>option.attributes('value'))).toEqual(['Show','Hidden'])
 expect(selector.element.selectedIndex).toBe(-1)
 expect(wrapper.text()).toContain('已保存的可编辑标题模式保持不变')
 await wrapper.get('[data-testid="playback-seekForwardSeconds"]').setValue(30);await flushPromises()
 expect(native.updateSettings).toHaveBeenCalledWith(0,{playbackPreferences:{seekForwardSeconds:30}})
 expect(useSettingsStore().value.playbackPreferences?.playbackTitleMode).toBe('Editable')
 expect(selector.element.selectedIndex).toBe(-1);wrapper.unmount()
})
it.each(['Show','Hidden'] as const)('allows an explicit legacy Editable-to-%s choice',async mode=>{
 snapshot={...defaultSettings(),playbackPreferences:{...defaultPlaybackPreferences(),playbackTitleMode:'Editable'}}
 vi.mocked(native.getSettings).mockResolvedValue(structuredClone(snapshot))
 const wrapper=await render();await navigate(wrapper,'player')
 await wrapper.get('[data-testid="playback-playbackTitleMode"]').setValue(mode);await flushPromises()
 expect(native.updateSettings).toHaveBeenCalledWith(0,{playbackPreferences:{playbackTitleMode:mode}})
 const {useSettingsStore}=await import('@/stores/settings');expect(useSettingsStore().value.playbackPreferences?.playbackTitleMode).toBe(mode)
 wrapper.unmount()
})
it('defaults NFO scraping off and shows a rate-limit warning when enabled in general and media-library panels',async()=>{
 const wrapper=await render()
 expect(wrapper.find('[data-testid="nfo-scraping-warning"]').exists()).toBe(false)
 await wrapper.get('[data-testid="nfo-scraping-switch"]').trigger('click');await flushPromises()
 expect(native.updateSettings).toHaveBeenCalledWith(0,{nfoScrapingEnabled:true})
 expect(wrapper.get('[data-testid="nfo-scraping-warning"]').text()).toContain('限流很厉害')
 await navigate(wrapper,'media-library')
 expect(wrapper.get('[data-testid="media-library-nfo-scraping-warning"]').text()).toContain('建议不要开启')
 await wrapper.get('[data-testid="media-library-nfo-scraping-switch"]').trigger('click');await flushPromises()
 expect(native.updateSettings).toHaveBeenLastCalledWith(1,{nfoScrapingEnabled:false})
 expect(wrapper.find('[data-testid="media-library-nfo-scraping-warning"]').exists()).toBe(false)
 wrapper.unmount()
})

it('opens legacy account URLs and events directly without an account settings page', async () => {
 window.history.replaceState({}, '', '/settings.html?panel=account')
 const wrapper = await render({ BoxPlayerAccount: { name: 'BoxPlayerAccount', template: '<div data-testid="account-component" />' } })
 expect(wrapper.find('[data-testid="settings-nav-account"]').exists()).toBe(false)
 expect(wrapper.find('[data-testid="settings-open-account"]').exists()).toBe(false)
 expect(wrapper.find('[data-testid="account-component"]').exists()).toBe(true)
 await navigate(wrapper, 'sync')
 expect(wrapper.find('[data-testid="account-component"]').exists()).toBe(false)
 events.handlers.get('settings:panel')!({ payload: 'account' })
 await flushPromises()
 expect(wrapper.find('[data-testid="account-component"]').exists()).toBe(true)
 expect(wrapper.get('[data-testid="settings-nav-sync"]').attributes('aria-current')).toBe('page')
 wrapper.unmount()
})

it('starts new panels at the top and restores each settings panel’s scroll position on return', async () => {
 const wrapper = await render()
 try {
   const scroll = wrapper.get<HTMLElement>('.settings-scroll').element
   scroll.scrollTop = 195
   await navigate(wrapper, 'network')
   expect(scroll.scrollTop).toBe(0)
   scroll.scrollTop = 68
   await navigate(wrapper, 'general')
   expect(scroll.scrollTop).toBe(195)
   await navigate(wrapper, 'network')
   expect(scroll.scrollTop).toBe(68)
 } finally { wrapper.unmount() }
})

it('renders AI subtitle translation preferences in Subtitle settings and persists changes', async () => {
 vi.mocked(native.nativeCall).mockImplementation(async cmd => {
   if (cmd === 'player_subtitle_ai_status') return { signedIn: true, isPro: true, providerMode: 'boxplayer-cloud' }
   return undefined
 })
 const wrapper = await render()
 try {
   await navigate(wrapper, 'subtitle')
   expect(wrapper.find('[data-testid="playback-aiSubtitleEnabled"]').exists()).toBe(true)
   expect(wrapper.find('[data-testid="playback-aiSubtitleMode"]').exists()).toBe(true)
   expect(wrapper.find('[data-testid="playback-aiSubtitleTranslatedOnTop"]').exists()).toBe(true)
   expect(wrapper.find('[data-testid="playback-aiSubtitleTargetLang"]').exists()).toBe(true)

   await wrapper.get('[data-testid="playback-aiSubtitleEnabled"]').trigger('click')
   await flushPromises()
   expect(native.updateSettings).toHaveBeenCalledWith(0, { playbackPreferences: { aiSubtitleEnabled: true } })

   await wrapper.get('[data-testid="playback-aiSubtitleTargetLang"]').setValue('ja-JP')
   await flushPromises()
   expect(native.updateSettings).toHaveBeenCalledWith(1, { playbackPreferences: { aiSubtitleTargetLang: 'ja-JP' } })

   await wrapper.get('[data-testid="playback-aiSubtitleTranslatedOnTop"]').trigger('click')
   await flushPromises()
   expect(native.updateSettings).toHaveBeenCalledWith(2, { playbackPreferences: { aiSubtitleTranslatedOnTop: false } })

   await wrapper.get('[data-testid="playback-aiSubtitleMode"]').setValue('translatedOnly')
   await flushPromises()
   expect(native.updateSettings).toHaveBeenCalledWith(3, { playbackPreferences: { aiSubtitleMode: 'translatedOnly' } })
   expect(wrapper.find('[data-testid="playback-aiSubtitleTopRow"]').exists()).toBe(false)
 } finally { wrapper.unmount() }
})

it('gates AI subtitle settings toggle behind Pro when user is free', async () => {
 vi.mocked(native.nativeCall).mockImplementation(async cmd => {
   if (cmd === 'player_subtitle_ai_status') return { signedIn: true, isPro: false, providerMode: 'boxplayer-cloud' }
   return undefined
 })
 const wrapper = await render()
 try {
   await navigate(wrapper, 'subtitle')
   await wrapper.get('[data-testid="playback-aiSubtitleEnabled"]').trigger('click')
   await flushPromises()
   expect(native.updateSettings).not.toHaveBeenCalled()
   expect(wrapper.get('[data-testid="playback-ai-pro-gate"]').text()).toContain('BoxPlayer Pro')
 } finally { wrapper.unmount() }
})

it('switches playback engine to custom external player and updates path via input or file picker', async () => {
  vi.mocked(native.openFile).mockResolvedValueOnce('/Applications/IINA.app')
  const wrapper = await render()
  try {
    await navigate(wrapper, 'player')
    const engine = wrapper.get('[data-testid="playback-playerEngine"]')
    expect((engine.element as HTMLSelectElement).value).toBe('mpv')
    expect(wrapper.find('[data-testid="playback-customPlayerPath"]').exists()).toBe(false)

    await engine.setValue('custom')
    await flushPromises()
    expect(native.updateSettings).toHaveBeenCalledWith(0, { playbackPreferences: { playerEngine: 'custom' } })

    const pathInput = wrapper.get<HTMLInputElement>('[data-testid="playback-customPlayerPath"]')
    await pathInput.setValue('/usr/local/bin/mpv')
    await flushPromises()
    expect(native.updateSettings).toHaveBeenCalledWith(1, { playbackPreferences: { customPlayerPath: '/usr/local/bin/mpv' } })

    await wrapper.get('[data-testid="playback-customPlayerBrowse"]').trigger('click')
    await flushPromises()
    expect(native.openFile).toHaveBeenCalledOnce()
    expect(native.updateSettings).toHaveBeenCalledWith(2, { playbackPreferences: { customPlayerPath: '/Applications/IINA.app' } })
  } finally { wrapper.unmount() }
})

it.each([
  ['Win32', null], ['Linux x86_64', null], ['MacIntel', null],
  ['MacIntel', ''], ['MacIntel', 'eac3'], ['MacIntel', 'truehd'], ['MacIntel', 'eac3,truehd'],
] as const)('gates Dolby passthrough for %s with %s', async (platform, formats) => {
  const call = vi.mocked(native.nativeCall)
  const previous = call.getMockImplementation()
  call.mockImplementation(async cmd => cmd === 'player_coreaudio_dolby' ? formats : undefined)
  const mock = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  try {
    const wrapper = await render()
    await navigate(wrapper, 'audio')
    const toggle = wrapper.find('[data-testid="playback-dolbyPassthrough"]')
    expect(toggle.exists()).toBe(platform !== 'MacIntel' || formats !== null)
    if (formats !== null) {
      const note = wrapper.get('[data-testid="coreaudio-formats"]').text()
      expect(note.includes('PCM')).toBe(!formats)
      expect(note.includes('Dolby Digital Plus')).toBe(formats.includes('eac3'))
      expect(note.includes('TrueHD')).toBe(formats.includes('truehd'))
    }
    if (toggle.exists()) {
      await toggle.trigger('click')
      await flushPromises()
      expect(native.updateSettings).toHaveBeenCalledWith(0, { playbackPreferences: { dolbyPassthrough: true } })
    }
    wrapper.unmount()
  } finally {
    call.mockImplementation(previous ?? (async () => undefined))
    mock.mockRestore()
  }
})
