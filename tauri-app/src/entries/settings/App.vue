<script setup lang="ts">
import { retryWithFocus } from '@/lib/retryFocus'
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { ArrowDownUp, Bookmark, FolderOpen, SlidersHorizontal, AppWindow, Globe, Database, HardDrive, Info, Download, Sparkles, ArrowLeft, ChevronsLeft, ChevronsRight, Monitor, Sun, Moon, ChevronRight, ChevronDown, Plus, Bot, Play, Volume2, Subtitles, Keyboard, Languages, Film, Layers, MessageSquare, CircleUserRound, RefreshCw, ExternalLink, Trophy, LockKeyhole, Search, X, Check } from 'lucide-vue-next'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { toast } from 'vue-sonner'
import ProviderManager from '@/features/intelligence/cc-switch/ProviderManager.vue'
import IntelligenceSettings from '@/features/intelligence/IntelligencePreferences.vue'
import TransferSettings from '@/features/files/drive/TransferSettings.vue'
import NetworkProxySettings from '@/features/sources/NetworkProxySettings.vue'
import MacPlaybackPreferences from '@/features/settings/MacPlaybackPreferences.vue'
import AppIconPreferences from '@/features/settings/AppIconPreferences.vue'
import { appIcons } from '@/features/settings/appIcons'
import LibraryPreferences from '@/features/settings/LibraryPreferences.vue'
import VideoNotesWorkspace from '@/features/video-notes/VideoNotesWorkspace.vue'
import PlaybackDiagnosticSettings from '@/features/settings/PlaybackDiagnosticSettings.vue'
import LanguagePreferences from '@/features/settings/LanguagePreferences.vue'
import DanmakuPreferences from '@/features/settings/DanmakuPreferences.vue'
import ShortcutsPreferences from '@/features/settings/ShortcutsPreferences.vue'
import BoxPlayerAccount from '@/features/sources/BoxPlayerAccount.vue'
import AccountSyncSection from '@/features/settings/AccountSyncSection.vue'
import TraktAccount from '@/features/trakt/TraktAccount.vue'
import { playbackPatches } from '@/features/trakt/progress'
import { traktStatus, type PlaybackProgress } from '@/features/trakt/client'
import { useVideoCatalog } from '@/features/library/catalog'
import AppFrame from '@/components/AppFrame.vue'
import WindowBar from '@/components/WindowBar.vue'
import { Button } from '@/components/ui/button'
import { useSettingsStore } from '@/stores/settings'
import { membershipBillingPeriod, useMembershipStore } from '@/stores/membership'
import { useI18n } from '@/lib/i18n'
import { asAppError, checkAppUpdate, installAppUpdate, isNative, nativeCall, onAppUpdateProgress, revealData, runtimeInfo, exportMigration, importMigration, inspectMigration, openWebsite } from '@/platform/native'
import type { AccentColor, AppUpdateInfo, AppUpdateProgress, RuntimeInfo, SettingsPatch, Theme, Language } from '@/platform/contracts'
const accentColorPresets: ReadonlyArray<{ value: AccentColor; zh: string; en: string; swatch: string; darkSwatch: string; onDark: string }> = [
  { value: 'amber', zh: '琥珀橙', en: 'Warm Amber', swatch: '#bf560a', darkSwatch: '#f3903f', onDark: '#1a0d02' },
  { value: 'blue', zh: '海湾蓝', en: 'Ocean Blue', swatch: '#0066cc', darkSwatch: '#4da3ff', onDark: '#061529' },
  { value: 'emerald', zh: '翡翠绿', en: 'Emerald', swatch: '#127a48', darkSwatch: '#3cd08c', onDark: '#041b10' },
  { value: 'crimson', zh: '绯红', en: 'Crimson', swatch: '#c82838', darkSwatch: '#ff6b78', onDark: '#220508' },
  { value: 'violet', zh: '星云紫', en: 'Violet', swatch: '#7a3ec8', darkSwatch: '#b584ff', onDark: '#150826' },
  { value: 'rose', zh: '玫瑰粉', en: 'Rose', swatch: '#c4256a', darkSwatch: '#ff6ba8', onDark: '#240513' },
  { value: 'teal', zh: '青黛', en: 'Teal', swatch: '#0b7a7e', darkSwatch: '#36cfd4', onDark: '#031a1b' },
  { value: 'gold', zh: '流金', en: 'Gold', swatch: '#9a6700', darkSwatch: '#f2be3b', onDark: '#1f1400' },
]
const settings = useSettingsStore()
const membership = useMembershipStore()
const settingsAccount = computed(() => membership.accounts.find(account => account.id === membership.selectedId))
const membershipTitle = 'BoxPlayer Pro'
// The subscription API already evaluates access for this device; tier is a purchase badge.
const proIcons = computed(() => membership.membership?.isPro === true)
const { t } = useI18n()
const migrationResult=ref('')
async function inspect(){try{const result=await inspectMigration();if(result)migrationResult.value=`${result.sourceVersion} · `+Object.entries(result.tables).map(([name,count])=>`${name}: ${count}`).join(' · ')}catch(error){toast.error(asAppError(error).message)}}

const panelGroups = [
  {
    id: 'base',
    zh: '',
    en: '',
    items: [
      { id: 'sync', zh: '同步', en: 'Sync', icon: RefreshCw, tint: 'teal' },
    ],
  },
  {
    id: 'general-group',
    zh: '通用',
    en: 'General',
    items: [
      { id: 'general', label: 'general' as const, icon: SlidersHorizontal, tint: 'gray' },
      { id: 'language', zh: '语言', en: 'Language', icon: Languages, tint: 'blue' },
    ],
  },
  {
    id: 'data-group',
    zh: '数据',
    en: 'Data',
    items: [
      { id: 'video-notes', zh: '记录与视频笔记', en: 'Records & video notes', icon: Bookmark, tint: 'primary' },
      { id: 'migration', label: 'dataMigration' as const, icon: Database, tint: 'purple' },
      { id: 'storage', label: 'storage' as const, icon: HardDrive, tint: 'gray' },
    ],
  },
  {
    id: 'library-group',
    zh: '媒体库',
    en: 'Media Library',
    items: [
      { id: 'media-library', zh: '媒体库', en: 'Media library', icon: Film, tint: 'red' },
      { id: 'series-versions', zh: '系列与版本', en: 'Series & versions', icon: Layers, tint: 'teal' },
    ],
  },
  {
    id: 'player-group',
    zh: '播放器',
    en: 'Player',
    items: [
      { id: 'player', zh: '播放设置', en: 'Playback', icon: Play, tint: 'purple' },
      { id: 'shortcuts', zh: '快捷键', en: 'Keyboard shortcuts', icon: Keyboard, tint: 'pink' },
    ],
  },
  {
    id: 'av-group',
    zh: '音视频',
    en: 'Audio & Video',
    items: [
      { id: 'video', zh: '视频设置', en: 'Video', icon: Monitor, tint: 'blue' },
      { id: 'audio', zh: '音频设置', en: 'Audio', icon: Volume2, tint: 'blue' },
      { id: 'subtitle', zh: '字幕设置', en: 'Subtitles', icon: Subtitles, tint: 'green' },
      { id: 'danmaku', zh: '弹幕设置', en: 'Danmaku', icon: MessageSquare, tint: 'primary' },
    ],
  },
  {
    id: 'ai-group',
    zh: 'AI 与智能',
    en: 'AI & Intelligence',
    items: [
      { id: 'providers', label: 'aiProviders' as const, icon: Bot, tint: 'primary' },
      { id: 'add-provider', label: 'addAiProvider' as const, icon: Plus, tint: 'green' },
      { id: 'ai', label: 'aiSettings' as const, icon: SlidersHorizontal, tint: 'purple' },
    ],
  },
  {
    id: 'desktop-group',
    zh: '桌面与网络',
    en: 'Desktop & Network',
    items: [
      { id: 'launch', label: 'launch' as const, icon: AppWindow, tint: 'gray' },
      { id: 'network', label: 'network' as const, icon: Globe, tint: 'blue' },
      { id: 'transfers', label: 'transfers' as const, icon: ArrowDownUp, tint: 'green' },
      { id: 'about', zh: '关于', en: 'About', icon: Info, tint: 'gray' },
    ],
  },
] as const

type PanelItem = (typeof panelGroups)[number]['items'][number]
const panels: readonly PanelItem[] = panelGroups.flatMap(group => [...group.items])
type PanelId = PanelItem['id']
function isPanelId(value: unknown): value is PanelId { return typeof value === 'string' && panels.some(panel => panel.id === value) }
const windowParams = new URL(window.location.href).searchParams
const initialPanel = windowParams.get('panel')
const selectedPanel = ref<PanelId>(isPanelId(initialPanel) ? initialPanel : 'general')
function panelLabel(panel: PanelItem) { return 'label' in panel ? t(panel.label) : en.value ? panel.en : panel.zh }
const playbackMode = computed(() => ['player','video','audio','subtitle'].includes(selectedPanel.value) ? selectedPanel.value as 'player'|'video'|'audio'|'subtitle' : undefined)
const accountOpen = ref(initialPanel === 'account'), traktOpen = ref(false), syncError = ref(''), syncBusy = ref(false), accountSyncRefreshTick = ref(0)
const settingsScroll = ref<HTMLElement>()
function retrySettings(event: MouseEvent) {
  return retryWithFocus(event, settingsScroll.value, () => settings.initialize(), 'fieldset:not(:disabled) :is(button, input, select):not(:disabled)')
}
const panelScrollPositions = new Map<PanelId, number>()
watch(selectedPanel, async (panel, previous) => {
  accountOpen.value = false
  traktOpen.value = false
  syncError.value = ''
  const scroll = settingsScroll.value
  if (!scroll) return
  panelScrollPositions.set(previous, scroll.scrollTop)
  await nextTick()
  if (selectedPanel.value === panel) scroll.scrollTop = panelScrollPositions.get(panel) ?? 0
})
async function importTraktProgress(records: PlaybackProgress[]) {
  if(syncBusy.value)return
  syncBusy.value=true;syncError.value=''
  try { const catalog=useVideoCatalog();await catalog.ensureLoaded();await catalog.update(draft => {
    for(const {id,patch} of playbackPatches(draft.items,records,traktStatus.value.settings.range)){
      const item=draft.items.find(row=>row.id===id);if(item)Object.assign(item,patch)
    }
  }) } catch(cause) { syncError.value=asAppError(cause).message;toast.error(syncError.value) }
  finally { syncBusy.value=false }
}
const collapsed=ref(false)
const panelQuery = ref('')
const panelFilterInput = ref<HTMLInputElement>()
const settingsNavEl = ref<HTMLElement>()
let accountReturnFocus: HTMLElement | null = null
function openAccountModal() {
  const active = document.activeElement
  accountReturnFocus = active instanceof HTMLElement ? active : null
  accountOpen.value = true
}
async function closeAccountModal() {
  accountOpen.value = false
  accountSyncRefreshTick.value++
  await nextTick()
  if (accountReturnFocus?.isConnected) accountReturnFocus.focus({ preventScroll: true })
  accountReturnFocus = null
}
const panelSearchAliases: Record<string, string> = {
  sync: 'icloud trakt account 账号 同步',
  general: 'appearance theme accent color dark light icon nfo auto sign 外观 主题 主题色 深色 浅色 图标 诊断',
  language: 'locale audio subtitle 界面 音轨 字幕 语言',
  'video-notes': 'records notes screenshots gallery 记录 视频笔记 截图 画廊',
  providers: 'ai model api key openai 模型 供应商',
  'add-provider': 'ai model add 添加 供应商',
  ai: 'ai media acquisition tmdb 智能 刮削',
  player: 'seek playback title mode 播放 进度 快进',
  shortcuts: 'hotkey keybind 快捷键 键盘',
  video: 'hardware decode hdr 视频 硬解',
  audio: 'volume audio track 音频 声道',
  subtitle: 'font size color position 字幕 字体 大小 颜色',
  danmaku: 'bullet comment 弹幕',
  'media-library': 'scan nfo metadata 媒体库 扫描 刮削',
  'series-versions': 'version merge 剧集 系列 版本',
  launch: 'tray login startup 启动 托盘 开机',
  network: 'proxy http socks5 网络 代理',
  transfers: 'download upload concurrency 传输 下载 上传',
  migration: 'export import backup 数据 迁移 导出 导入',
  storage: 'data directory path log 存储 数据目录 路径',
  about: 'version update release notes changelog 关于 版本 更新',
}
const filteredPanelGroups = computed(() => {
  const q = panelQuery.value.trim().toLowerCase()
  if (!q) return panelGroups
  return panelGroups
    .map(group => {
      const groupMatched = group.zh.toLowerCase().includes(q) || group.en.toLowerCase().includes(q)
      const items = group.items.filter(item => {
        if (groupMatched) return true
        const label = panelLabel(item).toLowerCase()
        const aliases = panelSearchAliases[item.id] ?? ''
        return label.includes(q) || item.id.toLowerCase().includes(q) || aliases.includes(q)
      })
      return { ...group, items }
    })
    .filter(group => group.items.length > 0)
})
async function focusPanelFilter() {
  if (collapsed.value) {
    collapsed.value = false
    await nextTick()
  }
  panelFilterInput.value?.focus()
  panelFilterInput.value?.select()
}
function clearPanelFilter() {
  panelQuery.value = ''
  panelFilterInput.value?.focus()
}
function onNavKeydown(event: KeyboardEvent) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const tabs = [...(settingsNavEl.value?.querySelectorAll<HTMLButtonElement>('.settings-tab') ?? [])]
  if (!tabs.length) return
  event.preventDefault()
  const activeIndex = tabs.indexOf(document.activeElement as HTMLButtonElement)
  const nextIndex = event.key === 'Home' ? 0
    : event.key === 'End' ? tabs.length - 1
    : activeIndex === -1 ? (event.key === 'ArrowUp' ? tabs.length - 1 : 0)
    : (activeIndex + (event.key === 'ArrowUp' ? -1 : 1) + tabs.length) % tabs.length
  tabs[nextIndex]?.focus()
}
function onFilterKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && panelQuery.value) {
    event.preventDefault()
    event.stopPropagation()
    panelQuery.value = ''
    return
  }
  if (event.key === 'ArrowDown') {
    const first = settingsNavEl.value?.querySelector<HTMLButtonElement>('.settings-tab')
    if (first) {
      event.preventDefault()
      first.focus()
    }
    return
  }
  if (event.key === 'Enter') {
    const first = filteredPanelGroups.value[0]?.items[0]
    if (first) {
      event.preventDefault()
      selectedPanel.value = first.id
    }
  }
}
const providerPanel=computed(()=>selectedPanel.value==='providers'||selectedPanel.value==='add-provider')
const activePanel=computed(()=>panels.find(panel=>panel.id===selectedPanel.value)!)
const en=computed(()=>settings.value.language==='en')
const membershipPeriodLabel = computed(() => {
  const period = membershipBillingPeriod(membership.membership)
  if (!period) return ''
  return (en.value ? { lifetime: 'Lifetime', yearly: 'Yearly', monthly: 'Monthly' }
    : { lifetime: '终身', yearly: '包年', monthly: '包月' })[period]
})
const membershipAction = computed(() => {
  if (!membership.membership && (membership.loading || membership.accountsLoading)) return en.value ? 'Loading' : '加载中'
  if (membership.membership?.isPro || membership.error || membership.accountsError) {
    return en.value ? 'View plan' : '查看订阅'
  }
  return en.value ? 'Unlock Pro' : '解锁 Pro'
})
const settingsAccountTitle = computed(() => settingsAccount.value || membership.accountsLoading || membership.accountsError
  ? (en.value ? 'Account' : '账号')
  : (en.value ? 'Sign in' : '登录'))

async function close() { if(isNative()) {try {await getCurrentWindow().close()} catch(e) {toast.error(asAppError(e).message)}} }
const info = ref<RuntimeInfo>()
const supportsAppIcons = computed(() => ['macos', 'windows', 'linux'].includes(info.value?.platform ?? ''))
const selectedAppIcon = computed(() => settings.value.appIcon ?? 'default')
const settingsBrandIcon = computed(() => supportsAppIcons.value
  ? (appIcons.find(icon => icon.id === selectedAppIcon.value) ?? appIcons[0]).src
  : '/app-icon.png')
async function save(patch: SettingsPatch) { try { await settings.save(patch); toast.success(t('saved')) } catch (e) { toast.error(asAppError(e).message) } }
async function migrate(kind: 'import' | 'export') { try { const result = kind === 'import' ? await importMigration() : await exportMigration(); if (result) { if(typeof result==='object')migrationResult.value=`${result.applied?'已导入':'已导入过，未重复写入'} · ${result.mediaCount||0} 个视频 · ${result.sourceCount} 个本地来源 · ${result.positionCount} 条进度`;if(typeof result==='object'&&result.preferences){for(const [key,value]of Object.entries(result.preferences)){if(localStorage.getItem(key)===null)localStorage.setItem(key,value)}window.dispatchEvent(new Event('boxplayer:series-preferences'));window.dispatchEvent(new Event('boxplayer:general-preferences'))}toast.success(t('migrationDone')) } } catch (e) { toast.error(asAppError(e).message) } }
async function reveal() { try { await revealData() } catch (e) { toast.error(asAppError(e).message) } }
async function openSupport(target: 'help' | 'feedback' | 'download' | 'releases' | 'github' | 'website' | 'changelog' | 'changelog-en') { try { await openWebsite(target) } catch (e) { toast.error(asAppError(e).message) } }
const updateChecking = ref(false)
const updateInstalling = ref(false)
const updateInfo = ref<AppUpdateInfo | null>(null)
const updateProgress = ref<AppUpdateProgress | null>(null)
const updateError = ref('')
const showRecentNotes = ref(false)
async function runUpdateCheck(options: { silent?: boolean } = {}) {
  if (updateChecking.value || updateInstalling.value) return
  updateChecking.value = true
  if (!options.silent) updateError.value = ''
  try {
    const result = await checkAppUpdate()
    if (!disposed && result && typeof result.hasUpdate === 'boolean') {
      updateInfo.value = result
      if (!options.silent) updateError.value = ''
    }
  } catch (e) {
    if (!options.silent && !disposed) updateError.value = asAppError(e).message
  } finally {
    if (!disposed) updateChecking.value = false
  }
}
async function applyUpdate() {
  if (updateInstalling.value || !updateInfo.value?.hasUpdate) return
  if (!updateInfo.value.canInstallInApp) {
    await openSupport('releases')
    return
  }
  updateInstalling.value = true
  updateError.value = ''
  updateProgress.value = { stage: 'downloading', downloaded: 0, total: null, percent: 0 }
  try {
    await installAppUpdate()
  } catch (e) {
    if (!disposed) {
      const msg = asAppError(e).message
      updateError.value = msg
      toast.error(msg)
      updateInstalling.value = false
      updateProgress.value = null
    }
  }
}
let stopPanelListener: (() => void) | undefined
let stopUpdateProgressListener: (() => void) | undefined
let disposed=false
function onSettingsKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
    if (accountOpen.value || traktOpen.value) return
    event.preventDefault()
    event.stopPropagation()
    void focusPanelFilter()
    return
  }
  if (event.key === 'Escape') {
    if (accountOpen.value || traktOpen.value) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (target?.closest('.electron-modal, [role="dialog"], [aria-modal="true"]')) return
    event.preventDefault()
    event.stopPropagation()
    void close()
  }
}
onMounted(async () => {
  window.addEventListener('keydown', onSettingsKeydown)
  if(!isNative())return
  await Promise.all([
    runtimeInfo().then(value=>{if(!disposed)info.value=value}).catch(error=>toast.error(asAppError(error).message)),
    listen<unknown>('settings:panel', event => {
      if (event.payload === 'account') accountOpen.value = true
      else if (isPanelId(event.payload)) selectedPanel.value = event.payload
    }).then(async stop => {
      if (disposed) { stop(); return }
      stopPanelListener = stop
      const generation = windowParams.get('generation')
      if (generation !== null) await nativeCall<void>('settings_window_ready', { generation: Number(generation) })
    }).catch(error => { if (!disposed) toast.error(asAppError(error).message) }),
    onAppUpdateProgress(progress=>{if(!disposed)updateProgress.value=progress}).then(stop=>{if(disposed)stop();else stopUpdateProgressListener=stop}).catch(()=>{}),
  ])
  if (!disposed) void runUpdateCheck({ silent: true })
})
onUnmounted(() => { disposed=true;window.removeEventListener('keydown', onSettingsKeydown);stopPanelListener?.();stopUpdateProgressListener?.() })
</script>
<template>
  <AppFrame>
    <div class="settings-layout" :class="{'settings-collapsed':collapsed}">
      <aside class="settings-nav">
        <WindowBar :controls="false" class="settings-brand-header"><div class="settings-brand-title"><img :src="settingsBrandIcon" alt="" width="25" height="25"/><strong v-if="!collapsed">BoxPlayer</strong><button class="settings-collapse" :aria-label="collapsed?t('expand'):t('collapse')" @click="collapsed=!collapsed"><component :is="collapsed?ChevronsRight:ChevronsLeft" :size="17"/></button></div></WindowBar>
        <button class="settings-back" :title="t('back')" @click="close"><ArrowLeft :size="17"/><span v-if="!collapsed">{{t('back')}}</span></button>
        <div v-if="!collapsed" class="settings-nav-caption">{{t('settings')}}</div>
        <div v-if="!collapsed" class="settings-nav-search">
          <Search :size="13" aria-hidden="true" />
          <input
            ref="panelFilterInput"
            v-model="panelQuery"
            type="search"
            data-testid="settings-panel-filter"
            :placeholder="en ? 'Filter settings (⌘F)' : '筛选设置 (⌘F)'"
            :aria-label="en ? 'Filter settings' : '筛选设置'"
            @keydown="onFilterKeydown"
          />
          <button
            v-if="panelQuery"
            type="button"
            class="settings-nav-search-clear"
            :aria-label="en ? 'Clear filter' : '清空筛选'"
            @click="clearPanelFilter"
          >
            <X :size="12" />
          </button>
        </div>
        <nav ref="settingsNavEl" :aria-label="t('preferences')" @keydown="onNavKeydown">
          <div v-if="!collapsed && !panelQuery.trim()" class="settings-membership-rows">
            <button data-glass-control="off" class="settings-membership-row" @click="openAccountModal">
              <span class="settings-membership-icon" :class="{ 'is-pro': membership.tier !== 'standard' }" aria-hidden="true">
                <component :is="membership.tier === 'standard' ? LockKeyhole : Trophy" :size="15" />
              </span>
              <div class="settings-membership-copy">
                <strong :title="membershipTitle">{{ membershipTitle }}</strong>
                <small>
                  <span v-if="membershipPeriodLabel" class="settings-membership-period">{{ membershipPeriodLabel }}</span>
                  <span v-if="membershipPeriodLabel" aria-hidden="true"> · </span>
                  <span>{{ membershipAction }}</span>
                </small>
              </div>
              <ChevronRight :size="14" aria-hidden="true" />
            </button>
            <button data-glass-control="off" class="settings-membership-row" @click="openAccountModal">
              <span class="settings-membership-icon settings-account-icon" aria-hidden="true"><CircleUserRound :size="18" /></span>
              <div class="settings-membership-copy">
                <strong>{{ settingsAccountTitle }}</strong>
                <small v-if="settingsAccount" :title="settingsAccount.name">{{ settingsAccount.name }}</small>
              </div>
              <ChevronRight :size="14" aria-hidden="true" />
            </button>
          </div>
          <div v-for="group in filteredPanelGroups" :key="group.id" class="settings-nav-group" :data-testid="'settings-group-' + group.id">
            <div v-if="group.zh && !collapsed" class="settings-nav-group-title">{{ en ? group.en : group.zh }}</div>
            <div v-else-if="group.zh && collapsed" class="settings-nav-group-divider" aria-hidden="true" />
            <button
              v-for="panel in group.items"
              :key="panel.id"
              class="settings-tab"
              :class="[{ active: selectedPanel === panel.id }, `tint-${panel.tint}`]"
              :title="panel.id === 'about' && updateInfo?.hasUpdate ? (en ? 'Settings · New version of BoxPlayer available' : '设置 · BoxPlayer 有新版本') : panelLabel(panel)"
              :aria-label="panelLabel(panel)"
              :data-testid="'settings-nav-' + panel.id"
              :aria-current="selectedPanel === panel.id ? 'page' : undefined"
              @click="selectedPanel = panel.id"
            >
              <component :is="panel.icon" :size="18" class="settings-tab-icon" />
              <span v-if="!collapsed">{{ panelLabel(panel) }}</span>
              <span v-if="panel.id === 'about' && updateInfo?.hasUpdate && !collapsed" class="settings-tab-update-dot" data-testid="about-update-dot" aria-hidden="true" />
            </button>
          </div>
          <div v-if="!collapsed && panelQuery.trim() && !filteredPanelGroups.length" class="settings-nav-empty" role="status">
            <span>{{ en ? 'No matching settings' : '没有匹配的设置项' }}</span>
            <button type="button" @click="clearPanelFilter">{{ en ? 'Reset' : '重置' }}</button>
          </div>
        </nav>
        <div class="settings-brand"><span v-if="!collapsed">BoxPlayer <span v-if="info?.version">v{{info.version}}</span></span></div>
      </aside>
      <main class="settings-pane">
        <WindowBar :controls="true" class="settings-pane-title"><component :is="activePanel.icon" :size="21"/><h1>{{panelLabel(activePanel)}}</h1></WindowBar>
        <div ref="settingsScroll" tabindex="-1" class="settings-scroll" :class="{'provider-scroll':providerPanel}"><div class="settings-body" :class="{'provider-page':providerPanel}">
          <div v-if="!settings.ready && settings.error" role="alert" class="settings-recovery">
            <strong>{{ en ? 'Settings could not be loaded' : '未能读取设置' }}</strong>
            <p>{{ settings.error }}</p>
            <Button type="button" @click="retrySettings">{{ t('retry') }}</Button>
          </div>
          <ContentLoading v-else-if="!settings.ready" :label="t('settingsLoading')" />
          <fieldset v-if="settings.ready" :disabled="settings.preview || settings.saving" :class="{'provider-fieldset':providerPanel}">
            <ProviderManager v-if="providerPanel" :key="selectedPanel" :mode="selectedPanel==='add-provider'?'add':'manage'" page @navigate="selectedPanel=$event==='add'?'add-provider':'providers'"/>
            <template v-if="selectedPanel==='general'">
              <section class="settings-section"><h2>{{t('appearance')}}</h2><div class="settings-card">
                <label class="setting-row"><span>{{en?'Interface language':'界面语言'}}</span><span class="settings-select"><select :value="settings.value.language" data-testid="language" @change="save({ language: ($event.target as HTMLSelectElement).value as Language })"><option value="zh-CN">简体中文</option><option value="en">English</option></select><ChevronDown :size="14"/></span></label>
                <div class="setting-row"><span>{{t('theme')}}</span><div class="settings-segment" role="radiogroup" :aria-label="t('theme')"><button v-for="option in ([{value:'system',label:t('system'),icon:Monitor},{value:'light',label:t('light'),icon:Sun},{value:'dark',label:t('dark'),icon:Moon}] as const)" :key="option.value" type="button" role="radio" :aria-checked="settings.value.theme===option.value" :data-testid="'theme-'+option.value" @click="save({theme:option.value as Theme})"><component :is="option.icon" :size="15"/>{{option.label}}</button></div></div>
                <div class="setting-row"><span>{{en?'Accent color':'主题色'}}</span><div class="accent-swatches" role="radiogroup" :aria-label="en?'Accent color':'主题色'"><button v-for="preset in accentColorPresets" :key="preset.value" type="button" role="radio" class="accent-swatch" :class="{'is-selected':(settings.value.accentColor||'amber')===preset.value}" :aria-checked="(settings.value.accentColor||'amber')===preset.value" :aria-label="en?preset.en:preset.zh" :title="en?preset.en:preset.zh" :data-testid="'accent-'+preset.value" :style="{'--swatch-light':preset.swatch,'--swatch-dark':preset.darkSwatch,'--swatch-on-dark':preset.onDark}" @click="save({accentColor:preset.value})"><Check v-if="(settings.value.accentColor||'amber')===preset.value" :size="12" :stroke-width="2.8" /></button></div></div>
                <AppIconPreferences
                  v-if="supportsAppIcons"
                  :selected="selectedAppIcon"
                  :dock="info?.platform === 'macos'"
                  :english="en"
                  :saving="settings.saving"
                  :has-pro="proIcons"
                  @select="save({ appIcon: $event })"
                />
              </div></section>
              <section class="settings-section"><h2>{{en?'Accounts & library':'账号与媒体库'}}</h2><div class="settings-card">
                <label class="setting-row"><span>{{en?'Automatically check in to Aliyun web accounts':'自动签到阿里网页账号'}}</span><SwitchRoot class="settings-switch" :model-value="!!settings.value.autoSign" @update:model-value="save({autoSign:$event})"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
                <label class="setting-row"><span>{{en?'Library incremental scan':'媒体库增量扫描'}}</span><span class="settings-select"><select :value="settings.value.libraryScanMinutes||0" @change="save({libraryScanMinutes:Number(($event.target as HTMLSelectElement).value)})"><option :value="0">{{en?'Off':'关闭'}}</option><option :value="15">15 {{en?'minutes':'分钟'}}</option><option :value="60">1 {{en?'hour':'小时'}}</option><option :value="1440">{{en?'Daily':'每天'}}</option></select><ChevronDown :size="14"/></span></label>
                <label class="setting-row"><span>{{en?'Prefer NFO file metadata':'优先使用 NFO 数据'}}</span><SwitchRoot class="settings-switch" data-testid="nfo-scraping-switch" :model-value="!!settings.value.nfoScrapingEnabled" @update:model-value="save({nfoScrapingEnabled:$event})"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
                <div v-if="settings.value.nfoScrapingEnabled" class="settings-card-note nfo-rate-limit-warning" data-testid="nfo-scraping-warning" role="note">{{en?'Reading NFO files triggers heavy cloud rate limiting. Keeping this off is recommended.':'开启后会读取云盘/目录中的 NFO 文件，限流很厉害，建议不要开启。'}}</div>
              </div></section>
              <PlaybackDiagnosticSettings :english="en" />
              <section class="settings-section"><h2>{{en?'Help & support':'帮助与支持'}}</h2><div class="settings-card">
                <div class="setting-row"><span>{{en?'Help center':'帮助中心'}}</span><Button variant="outline" :disabled="settings.preview" @click="openSupport('help')"><ExternalLink :size="14"/>{{en?'Open':'打开'}}</Button></div>
                <div class="setting-row"><span>{{en?'Support Tickets':'工单支持'}}</span><Button variant="outline" :disabled="settings.preview" @click="openSupport('feedback')"><ExternalLink :size="14"/>{{en?'Open support page':'打开支持页面'}}</Button></div>
              </div></section>
            </template>
            <MacPlaybackPreferences v-if="playbackMode" :mode="playbackMode" />
            <VideoNotesWorkspace v-if="selectedPanel==='video-notes'" />
            <LibraryPreferences v-if="selectedPanel==='media-library'||selectedPanel==='series-versions'" :key="selectedPanel" :mode="selectedPanel==='media-library'?'library':'series'" />
            <section v-if="selectedPanel==='media-library'" class="settings-section"><h2>{{en?'Metadata & scraping':'刮削与元数据'}}</h2><div class="settings-card">
              <label class="setting-row"><span>{{en?'Prefer NFO file metadata':'优先使用 NFO 数据'}}</span><SwitchRoot class="settings-switch" data-testid="media-library-nfo-scraping-switch" :model-value="!!settings.value.nfoScrapingEnabled" @update:model-value="save({nfoScrapingEnabled:$event})"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
              <div v-if="settings.value.nfoScrapingEnabled" class="settings-card-note nfo-rate-limit-warning" data-testid="media-library-nfo-scraping-warning" role="note">{{en?'Reading NFO files triggers heavy cloud rate limiting. Keeping this off is recommended.':'开启后会读取云盘/目录中的 NFO 文件，限流很厉害，建议不要开启。'}}</div>
            </div></section>
            <LanguagePreferences v-if="selectedPanel==='language'" />
            <DanmakuPreferences v-if="selectedPanel==='danmaku'" />
            <ShortcutsPreferences v-if="selectedPanel==='shortcuts'" />
            <template v-if="selectedPanel==='sync'">
              <AccountSyncSection :refresh-trigger="accountSyncRefreshTick" @open-account="accountOpen=true" />
              <section class="settings-section"><h2>Trakt</h2><div class="settings-card"><div class="setting-row"><span>{{en?'Watch progress, watchlist and personal ratings':'观看进度、待看列表与个人评分'}}</span><Button data-testid="settings-open-trakt" @click="traktOpen=true">{{en?'Open Trakt sync':'打开 Trakt 同步'}}</Button></div></div><p v-if="syncError" role="alert">{{syncError}}</p><p v-if="syncBusy" role="status">{{en?'Importing matched playback progress…':'正在导入匹配的观看进度…'}}</p></section>
            </template>
            <IntelligenceSettings v-if="selectedPanel==='ai'" /><NetworkProxySettings v-if="selectedPanel==='network'" /><TransferSettings v-if="selectedPanel==='transfers'" />
            <section v-if="selectedPanel==='launch'" class="settings-section"><h2>{{t('launch')}}</h2><div class="settings-card">
              <label class="setting-row"><span>{{t('launchAtLogin')}}</span><SwitchRoot class="settings-switch" :model-value="settings.value.launchAtLogin" @update:model-value="save({launchAtLogin:$event})"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
              <label class="setting-row"><span>{{t('closeToTray')}}</span><SwitchRoot class="settings-switch" :model-value="settings.value.closeToTray" @update:model-value="save({closeToTray:$event})"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
              <label class="setting-row"><span>{{t('startHidden')}}</span><SwitchRoot class="settings-switch" :model-value="settings.value.startHidden" @update:model-value="save({startHidden:$event})"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
            </div></section>
          </fieldset>
          <section v-if="selectedPanel==='migration'" class="settings-section"><h2>{{t('dataMigration')}}</h2><div class="settings-card">
            <div class="settings-card-note">{{en?'Transfer videos, playlists, custom series, watch progress and favorites. Existing records are preserved. Failed imports are rolled back.':'支持视频、播放列表、自定义系列、观看进度与收藏布局。已有目标记录保留，失败时事务回滚。'}}</div>
            <div class="setting-row"><span>{{en?'Inspect a migration file':'检查迁移文件'}}</span><Button variant="ghost" :disabled="settings.preview" @click="inspect">{{en?'Choose file':'检查迁移文件'}}<ChevronRight :size="16"/></Button></div>
            <div class="setting-row"><span>{{t('exportData')}}</span><Button variant="outline" :disabled="settings.preview" @click="migrate('export')">{{t('exportData')}}</Button></div>
            <div class="setting-row"><span>{{t('importData')}}</span><Button variant="outline" :disabled="settings.preview" @click="migrate('import')">{{t('importData')}}</Button></div>
          </div><p v-if="migrationResult" class="settings-feedback" role="status">{{migrationResult}}</p></section>
          <section v-if="selectedPanel==='storage'" class="settings-section"><h2>{{en?'Application':'应用信息'}}</h2><div class="settings-card"><div class="setting-row"><span>{{t('version')}}</span><span class="setting-value">{{info?.version??'—'}}</span></div></div><h2 class="settings-subheading">{{t('storage')}}</h2><div class="settings-card"><div class="settings-card-note"><span>{{t('dataDirectory')}}</span><code class="data-path">{{info?.dataDirectory??'—'}}</code></div><div class="setting-row"><span>{{t('reveal')}}</span><Button variant="outline" :disabled="settings.preview" @click="reveal"><FolderOpen :size="16"/>{{t('reveal')}}</Button></div></div></section>
          <section v-if="selectedPanel==='about'" class="settings-section" data-testid="about-panel">
            <div class="settings-card about-card">
              <div class="about-header">
                <div class="about-identity">
                  <img :src="settingsBrandIcon" alt="BoxPlayer" width="44" height="44" class="about-app-icon" />
                  <div class="about-title-block">
                    <div class="about-app-name">BoxPlayer</div>
                    <div class="about-app-version" data-testid="about-version">{{en?'Version':'版本'}} v{{info?.version??updateInfo?.currentVersion??'6.0.0'}}</div>
                  </div>
                </div>
                <button
                  v-if="updateInfo?.hasUpdate"
                  type="button"
                  class="about-update-cta"
                  :disabled="settings.preview || updateInstalling"
                  data-testid="about-update-cta"
                  @click="applyUpdate"
                >
                  <Download :size="15" />
                  <span v-if="updateInstalling && (updateProgress?.stage==='installing' || updateProgress?.stage==='restarting')">{{en?'Updating…':'正在更新…'}}</span>
                  <span v-else-if="updateInstalling">{{en?`Downloading ${updateProgress?.percent??0}%`:`下载中 ${updateProgress?.percent??0}%`}}</span>
                  <span v-else>{{en?`Update to v${updateInfo.latestVersion}`:`更新到 v${updateInfo.latestVersion}`}}</span>
                </button>
                <Button
                  v-else
                  variant="outline"
                  :disabled="settings.preview || updateChecking"
                  data-testid="check-updates"
                  @click="runUpdateCheck()"
                >
                  <RefreshCw :size="15" />{{updateChecking?(en?'Checking…':'检查中…'):(en?'Check for updates':'检查更新')}}
                </Button>
              </div>
              <div class="about-status-row" data-testid="about-status">
                <template v-if="updateInstalling">
                  <div class="about-status-text">
                    {{updateProgress?.stage==='installing'||updateProgress?.stage==='restarting'
                      ?(en?'Installing update, restarting shortly…':'正在安装更新，完成后将自动重启…')
                      :(en?`Downloading update… ${updateProgress?.percent??0}%`:`正在下载更新… ${updateProgress?.percent??0}%`)}}
                  </div>
                  <div class="about-progress-track" role="progressbar" :aria-valuenow="updateProgress?.percent??0" aria-valuemin="0" aria-valuemax="100">
                    <div class="about-progress-fill" :style="{ width: `${updateProgress?.percent??0}%` }" />
                  </div>
                </template>
                <div v-else-if="updateError" class="about-error" role="alert">{{updateError}}</div>
                <div v-else-if="updateInfo?.hasUpdate" class="about-status-text">
                  {{en?`New version available: ${updateInfo.latestVersion}`:`检测到新版本: ${updateInfo.latestVersion}`}}
                </div>
                <div v-else-if="updateInfo" class="about-status-text">
                  {{en?'You are on the latest version':'已是最新版本'}}
                </div>
                <div v-else-if="updateChecking" class="about-status-text">
                  {{en?'Checking for updates…':'正在检查更新…'}}
                </div>
                <div v-else class="about-status-text">
                  {{en?'Click to check for updates':'点击右上角按钮检查更新'}}
                </div>
              </div>
              <div class="about-links-row">
                <button type="button" class="about-link-btn" :disabled="settings.preview" data-testid="about-link-github" @click="openSupport('github')">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.11.78-.25.78-.55 0-.27-.01-1.17-.01-2.13-3.2.69-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11.04 11.04 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.77.11 3.06.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.4-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.67.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>
                  <span>GitHub</span>
                </button>
                <button type="button" class="about-link-btn" :disabled="settings.preview" data-testid="about-link-website" @click="openSupport('website')">
                  <Globe :size="14" />
                  <span>{{en?'Official website':'官方网站'}}</span>
                </button>
                <button type="button" class="about-link-btn" :disabled="settings.preview" data-testid="about-link-changelog" @click="openSupport(en?'changelog-en':'changelog')">
                  <ExternalLink :size="14" />
                  <span>{{en?'Changelog':'更新日志'}}</span>
                </button>
                <button type="button" class="about-link-btn" :aria-expanded="showRecentNotes" data-testid="about-link-recent" @click="showRecentNotes=!showRecentNotes">
                  <Sparkles :size="14" />
                  <span>{{en?'Recent updates':'近期更新'}}</span>
                </button>
              </div>
              <div v-if="showRecentNotes" class="about-notes-panel" data-testid="about-notes-panel">
                <pre v-if="updateInfo?.releaseNotes" class="about-notes-body">{{updateInfo.releaseNotes}}</pre>
                <p v-else class="about-notes-empty">{{en?'View detailed release notes on GitHub Releases or the changelog page.':'暂无摘要，可点击“更新日志”或前往 GitHub Releases 查看详细更新内容。'}}</p>
                <button type="button" class="about-notes-link" :disabled="settings.preview" @click="openSupport('releases')">
                  <ExternalLink :size="13" /><span>{{en?'Open GitHub Releases':'查看 GitHub Releases'}}</span>
                </button>
              </div>
            </div>
          </section>
        </div></div>
      </main>
      <BoxPlayerAccount v-if="accountOpen" @close="closeAccountModal" />
      <TraktAccount v-if="traktOpen" :visible="traktOpen" @close="traktOpen=false" @progress="importTraktProgress" />
    </div>
  </AppFrame>
</template>

<style scoped>
.settings-membership-rows { display:grid; grid-template-columns:minmax(0,1fr); gap:4px; padding-bottom:12px; }
.settings-membership-row {
  display:grid; grid-template-columns:26px minmax(0,1fr) 14px; align-items:center; gap:8px;
  width:100%; min-width:0; min-height:56px; padding:8px; border:0; border-radius:var(--bp-radius-sm);
  background:transparent; color:var(--foreground); text-align:start; cursor:pointer;
}
.settings-membership-row:hover { background:var(--settings-selected); }
.settings-membership-row:focus-visible { outline:2px solid var(--primary); outline-offset:-2px; }
.settings-membership-row > svg { color:var(--muted-text); }
.settings-membership-icon {
  display:grid; place-items:center; width:26px; height:26px; border-radius:var(--bp-radius-sm);
  color:var(--muted-text); background:var(--secondary);
}
.settings-membership-icon.is-pro { color:var(--bp-brand-primary); background:var(--bp-brand-tint); }
.dark .settings-membership-icon.is-pro { color:var(--bp-brand-primary); background:var(--bp-brand-tint); }
.settings-account-icon { background:transparent; }
.settings-membership-copy { min-width:0; display:grid; gap:3px; line-height:1.35; }
.settings-membership-copy strong { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; font-weight:600; }
.settings-membership-copy small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:11px; color:var(--muted-text); }
</style>

<style scoped>
.settings-recovery { display: grid; justify-items: start; gap: 10px; padding: 20px; overflow-wrap: anywhere; }
.settings-recovery p { margin: 0; color: var(--muted-text); }
.settings-nav-search { display:flex; align-items:center; gap:6px; margin:0 10px 8px; padding:5px 8px; border:1px solid var(--border); border-radius:var(--bp-radius-sm); background:var(--background); color:var(--muted-text); }
.settings-nav-search input { flex:1; min-width:0; border:0; outline:none; background:transparent; color:var(--foreground); font-size:12px; }
.settings-nav-search input::-webkit-search-cancel-button { display:none; }
.settings-nav-search:focus-within { outline:2px solid var(--primary); outline-offset:-1px; }
.settings-nav-search-clear { display:grid; place-items:center; width:18px; height:18px; border:0; border-radius:var(--bp-radius-xs); padding:0; background:transparent; color:var(--muted-text); cursor:pointer; }
.settings-nav-search-clear:hover { background:var(--settings-selected); color:var(--foreground); }
.settings-nav-empty { display:grid; justify-items:start; gap:8px; padding:12px 10px; font-size:12px; color:var(--muted-text); }
.settings-nav-empty button { border:1px solid var(--border); border-radius:var(--bp-radius-xs); padding:4px 10px; background:var(--background); color:var(--foreground); font-size:12px; cursor:pointer; }
.accent-swatches { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.accent-swatch {
  display:grid; place-items:center; width:24px; height:24px; padding:0; border:0; border-radius:var(--bp-radius-pill);
  background:var(--swatch-light); color:#ffffff; cursor:pointer; transition:transform .14s ease, box-shadow .14s ease;
}
:root.dark .accent-swatch { background:var(--swatch-dark); color:var(--swatch-on-dark); }
.accent-swatch:hover { transform:scale(1.08); }
.accent-swatch.is-selected { box-shadow:0 0 0 2px var(--bp-surface-elevated), 0 0 0 4px var(--swatch-light); }
:root.dark .accent-swatch.is-selected { box-shadow:0 0 0 2px var(--bp-surface-elevated), 0 0 0 4px var(--swatch-dark); }
.accent-swatch:focus-visible { outline:2px solid var(--bp-border-focus); outline-offset:2px; }
</style>
