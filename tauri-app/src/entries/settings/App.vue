<script setup lang="ts">
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { ArrowDownUp, FolderOpen, SlidersHorizontal, AppWindow, Globe, Database, HardDrive, ArrowLeft, ChevronsLeft, ChevronsRight, Monitor, Sun, Moon, ChevronRight, ChevronDown, Plus, Bot, Play, Volume2, Subtitles, Keyboard, Languages, Film, Layers, MessageSquare, CircleUserRound, RefreshCw, ExternalLink } from 'lucide-vue-next'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { toast } from 'vue-sonner'
import ProviderManager from '@/features/intelligence/cc-switch/ProviderManager.vue'
import IntelligenceSettings from '@/features/intelligence/IntelligencePreferences.vue'
import TransferSettings from '@/features/files/drive/TransferSettings.vue'
import NetworkProxySettings from '@/features/sources/NetworkProxySettings.vue'
import MacPlaybackPreferences from '@/features/settings/MacPlaybackPreferences.vue'
import LibraryPreferences from '@/features/settings/LibraryPreferences.vue'
import LanguagePreferences from '@/features/settings/LanguagePreferences.vue'
import DanmakuPreferences from '@/features/settings/DanmakuPreferences.vue'
import ShortcutsPreferences from '@/features/settings/ShortcutsPreferences.vue'
import BoxPlayerAccount from '@/features/sources/BoxPlayerAccount.vue'
import TraktAccount from '@/features/trakt/TraktAccount.vue'
import { playbackPatches } from '@/features/trakt/progress'
import { traktStatus, type PlaybackProgress } from '@/features/trakt/client'
import { useVideoCatalog } from '@/features/library/catalog'
import AppFrame from '@/components/AppFrame.vue'
import WindowBar from '@/components/WindowBar.vue'
import { Button } from '@/components/ui/button'
import { useSettingsStore } from '@/stores/settings'
import { useI18n } from '@/lib/i18n'
import { asAppError, checkAppUpdate, isNative, revealData, runtimeInfo, exportMigration, importMigration, inspectMigration, openWebsite } from '@/platform/native'
import type { AppUpdateInfo, RuntimeInfo, SettingsPatch, Theme, Language } from '@/platform/contracts'
const settings = useSettingsStore()
const { t } = useI18n()
const migrationResult=ref('')
async function inspect(){try{const result=await inspectMigration();if(result)migrationResult.value=`${result.sourceVersion} · `+Object.entries(result.tables).map(([name,count])=>`${name}: ${count}`).join(' · ')}catch(error){toast.error(asAppError(error).message)}}

// Keep the common settings first and AI & Intelligence immediately below them.
const panelGroups = [
  {
    id: 'base',
    zh: '',
    en: '',
    items: [
      { id: 'general', label: 'general' as const, icon: SlidersHorizontal, tint: 'gray' },
      { id: 'language', zh: '语言', en: 'Language', icon: Languages, tint: 'blue' },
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
    id: 'others-group',
    zh: '其他',
    en: 'Others',
    items: [
      { id: 'sync', zh: '同步', en: 'Sync', icon: RefreshCw, tint: 'teal' },
      { id: 'media-library', zh: '媒体库', en: 'Media library', icon: Film, tint: 'red' },
      { id: 'series-versions', zh: '系列与版本', en: 'Series & versions', icon: Layers, tint: 'teal' },
      { id: 'account', zh: '账号', en: 'Account', icon: CircleUserRound, tint: 'blue' },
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
      { id: 'migration', label: 'dataMigration' as const, icon: Database, tint: 'purple' },
      { id: 'storage', label: 'storage' as const, icon: HardDrive, tint: 'gray' },
    ],
  },
] as const

type PanelItem = (typeof panelGroups)[number]['items'][number]
const panels: readonly PanelItem[] = panelGroups.flatMap(group => [...group.items])
type PanelId = PanelItem['id']
function isPanelId(value: unknown): value is PanelId { return typeof value === 'string' && panels.some(panel => panel.id === value) }
const initialPanel = new URL(window.location.href).searchParams.get('panel')
const selectedPanel = ref<PanelId>(isPanelId(initialPanel) ? initialPanel : 'general')
function panelLabel(panel: PanelItem) { return 'label' in panel ? t(panel.label) : en.value ? panel.en : panel.zh }
const playbackMode = computed(() => ['player','video','audio','subtitle'].includes(selectedPanel.value) ? selectedPanel.value as 'player'|'video'|'audio'|'subtitle' : undefined)
const accountOpen = ref(false), traktOpen = ref(false), syncError = ref(''), syncBusy = ref(false)
watch(selectedPanel, () => { accountOpen.value = false; traktOpen.value = false; syncError.value = '' })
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
const providerPanel=computed(()=>selectedPanel.value==='providers'||selectedPanel.value==='add-provider')
const activePanel=computed(()=>panels.find(panel=>panel.id===selectedPanel.value)!)
const en=computed(()=>settings.value.language==='en')
async function close() { if(isNative()) {try {await getCurrentWindow().close()} catch(e) {toast.error(asAppError(e).message)}} }
const info = ref<RuntimeInfo>()
async function save(patch: SettingsPatch) { try { await settings.save(patch); toast.success(t('saved')) } catch (e) { toast.error(asAppError(e).message) } }
async function migrate(kind: 'import' | 'export') { try { const result = kind === 'import' ? await importMigration() : await exportMigration(); if (result) { if(typeof result==='object')migrationResult.value=`${result.applied?'已导入':'已导入过，未重复写入'} · ${result.mediaCount||0} 个视频 · ${result.sourceCount} 个本地来源 · ${result.positionCount} 条进度`;if(typeof result==='object'&&result.preferences){for(const [key,value]of Object.entries(result.preferences)){if(localStorage.getItem(key)===null)localStorage.setItem(key,value)}window.dispatchEvent(new Event('boxplayer:series-preferences'));window.dispatchEvent(new Event('boxplayer:general-preferences'))}toast.success(t('migrationDone')) } } catch (e) { toast.error(asAppError(e).message) } }
async function reveal() { try { await revealData() } catch (e) { toast.error(asAppError(e).message) } }
async function openSupport(target: 'help' | 'feedback' | 'download' | 'releases') { try { await openWebsite(target) } catch (e) { toast.error(asAppError(e).message) } }
const updateChecking = ref(false)
const updateInfo = ref<AppUpdateInfo | null>(null)
const updateError = ref('')
async function runUpdateCheck() {
  if (updateChecking.value) return
  updateChecking.value = true
  updateError.value = ''
  try {
    updateInfo.value = await checkAppUpdate()
  } catch (e) {
    updateError.value = asAppError(e).message
  } finally {
    updateChecking.value = false
  }
}
let stopPanelListener: (() => void) | undefined
let disposed=false
onMounted(async () => {
  if(!isNative())return
  await Promise.all([
    runtimeInfo().then(value=>{if(!disposed)info.value=value}).catch(error=>toast.error(asAppError(error).message)),
    listen<unknown>('settings:panel', event=>{if(isPanelId(event.payload))selectedPanel.value=event.payload}).then(stop=>{if(disposed)stop();else stopPanelListener=stop}).catch(error=>toast.error(asAppError(error).message)),
  ])
})
onUnmounted(() => { disposed=true;stopPanelListener?.() })
</script>
<template>
  <AppFrame>
    <div class="settings-layout" :class="{'settings-collapsed':collapsed}">
      <aside class="settings-nav">
        <WindowBar :controls="false" class="settings-brand-header"><div class="settings-brand-title"><img src="/app-icon.png" alt="" width="25" height="25"/><strong v-if="!collapsed">BoxPlayer</strong><button class="settings-collapse" :aria-label="collapsed?t('expand'):t('collapse')" @click="collapsed=!collapsed"><component :is="collapsed?ChevronsRight:ChevronsLeft" :size="17"/></button></div></WindowBar>
        <button class="settings-back" :title="t('back')" @click="close"><ArrowLeft :size="17"/><span v-if="!collapsed">{{t('back')}}</span></button>
        <div v-if="!collapsed" class="settings-nav-caption">{{t('settings')}}</div>
        <nav :aria-label="t('preferences')">
          <div v-for="group in panelGroups" :key="group.id" class="settings-nav-group" :data-testid="'settings-group-' + group.id">
            <div v-if="group.zh && !collapsed" class="settings-nav-group-title">{{ en ? group.en : group.zh }}</div>
            <div v-else-if="group.zh && collapsed" class="settings-nav-group-divider" aria-hidden="true" />
            <button
              v-for="panel in group.items"
              :key="panel.id"
              class="settings-tab"
              :class="[{ active: selectedPanel === panel.id }, `tint-${panel.tint}`]"
              :title="panelLabel(panel)"
              :aria-label="panelLabel(panel)"
              :data-testid="'settings-nav-' + panel.id"
              :aria-current="selectedPanel === panel.id ? 'page' : undefined"
              @click="selectedPanel = panel.id"
            >
              <component :is="panel.icon" :size="18" class="settings-tab-icon" />
              <span v-if="!collapsed">{{ panelLabel(panel) }}</span>
            </button>
          </div>
        </nav>
        <div class="settings-brand"><span v-if="!collapsed">BoxPlayer <span v-if="info?.version">v{{info.version}}</span></span></div>
      </aside>
      <main class="settings-pane">
        <WindowBar :controls="true" class="settings-pane-title"><component :is="activePanel.icon" :size="21"/><h1>{{panelLabel(activePanel)}}</h1></WindowBar>
        <div class="settings-scroll" :class="{'provider-scroll':providerPanel}"><div class="settings-body" :class="{'provider-page':providerPanel}">
          <ContentLoading v-if="!settings.ready" :label="t('settingsLoading')" />
          <fieldset :disabled="settings.preview || !settings.ready || settings.saving" :class="{'provider-fieldset':providerPanel}">
            <ProviderManager v-if="providerPanel" :key="selectedPanel" :mode="selectedPanel==='add-provider'?'add':'manage'" page @navigate="selectedPanel=$event==='add'?'add-provider':'providers'"/>
            <template v-if="selectedPanel==='general'">
              <section class="settings-section"><h2>{{t('appearance')}}</h2><div class="settings-card">
                <label class="setting-row"><span>{{en?'Interface language':'界面语言'}}</span><span class="settings-select"><select :value="settings.value.language" data-testid="language" @change="save({ language: ($event.target as HTMLSelectElement).value as Language })"><option value="zh-CN">简体中文</option><option value="en">English</option></select><ChevronDown :size="14"/></span></label>
                <div class="setting-row"><span>{{t('theme')}}</span><div class="settings-segment" role="radiogroup" :aria-label="t('theme')"><button v-for="option in ([{value:'system',label:t('system'),icon:Monitor},{value:'light',label:t('light'),icon:Sun},{value:'dark',label:t('dark'),icon:Moon}] as const)" :key="option.value" type="button" role="radio" :aria-checked="settings.value.theme===option.value" :data-testid="'theme-'+option.value" @click="save({theme:option.value as Theme})"><component :is="option.icon" :size="15"/>{{option.label}}</button></div></div>
              </div></section>
              <section class="settings-section"><h2>{{en?'Accounts & library':'账号与媒体库'}}</h2><div class="settings-card">
                <label class="setting-row"><span>{{en?'Automatically check in to Aliyun web accounts':'自动签到阿里网页账号'}}</span><SwitchRoot class="settings-switch" :model-value="!!settings.value.autoSign" @update:model-value="save({autoSign:$event})"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
                <label class="setting-row"><span>{{en?'Library incremental scan':'媒体库增量扫描'}}</span><span class="settings-select"><select :value="settings.value.libraryScanMinutes||0" @change="save({libraryScanMinutes:Number(($event.target as HTMLSelectElement).value)})"><option :value="0">{{en?'Off':'关闭'}}</option><option :value="15">15 {{en?'minutes':'分钟'}}</option><option :value="60">1 {{en?'hour':'小时'}}</option><option :value="1440">{{en?'Daily':'每天'}}</option></select><ChevronDown :size="14"/></span></label>
              </div></section>
              <section class="settings-section"><h2>{{en?'Help & support':'帮助与支持'}}</h2><div class="settings-card">
                <div class="setting-row"><span>{{en?'Help center':'帮助中心'}}</span><Button variant="outline" :disabled="settings.preview" @click="openSupport('help')"><ExternalLink :size="14"/>{{en?'Open':'打开'}}</Button></div>
                <div class="setting-row"><span>{{en?'Feedback & support tickets':'反馈与工单支持'}}</span><Button variant="outline" :disabled="settings.preview" @click="openSupport('feedback')"><ExternalLink :size="14"/>{{en?'Open support page':'打开支持页面'}}</Button></div>
              </div></section>
            </template>
            <MacPlaybackPreferences v-if="playbackMode" :mode="playbackMode" />
            <LibraryPreferences v-if="selectedPanel==='media-library'||selectedPanel==='series-versions'" :key="selectedPanel" :mode="selectedPanel==='media-library'?'library':'series'" />
            <LanguagePreferences v-if="selectedPanel==='language'" />
            <DanmakuPreferences v-if="selectedPanel==='danmaku'" />
            <ShortcutsPreferences v-if="selectedPanel==='shortcuts'" />
            <section v-if="selectedPanel==='account'" class="settings-section"><h2>BoxPlayer</h2><div class="settings-card"><div class="setting-row"><span>{{en?'Sign in, manage accounts and membership':'登录、账号与会员管理'}}</span><Button data-testid="settings-open-account" @click="accountOpen=true">{{en?'Open account':'打开账号'}}</Button></div></div></section>
            <section v-if="selectedPanel==='sync'" class="settings-section"><h2>Trakt</h2><div class="settings-card"><div class="setting-row"><span>{{en?'Watch progress, watchlist and personal ratings':'观看进度、待看列表与个人评分'}}</span><Button data-testid="settings-open-trakt" @click="traktOpen=true">{{en?'Open Trakt sync':'打开 Trakt 同步'}}</Button></div></div><p v-if="syncError" role="alert">{{syncError}}</p><p v-if="syncBusy" role="status">{{en?'Importing matched playback progress…':'正在导入匹配的观看进度…'}}</p></section>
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
          <section v-if="selectedPanel==='storage'" class="settings-section"><h2>{{en?'Application':'应用信息'}}</h2><div class="settings-card"><div class="setting-row"><span>{{t('version')}}</span><span class="setting-value">{{info?.version??'—'}}</span></div><div class="setting-row"><span>{{en?'Software updates':'检查更新'}}</span><Button variant="outline" :disabled="settings.preview || updateChecking" data-testid="check-updates" @click="runUpdateCheck"><RefreshCw :size="15"/>{{updateChecking?(en?'Checking…':'检查中…'):(en?'Check for updates':'检查更新')}}</Button></div><div v-if="updateInfo" class="setting-row"><span>{{updateInfo.hasUpdate?(en?`Update available: v${updateInfo.latestVersion}`:`发现新版本 v${updateInfo.latestVersion}`):(en?`Up to date (v${updateInfo.currentVersion})`:`已是最新版本 (v${updateInfo.currentVersion})`)}}</span><Button v-if="updateInfo.hasUpdate" variant="outline" :disabled="settings.preview" data-testid="open-update-download" @click="openSupport('releases')"><ExternalLink :size="14"/>{{en?'Open download page':'前往下载'}}</Button></div></div><p v-if="updateError" class="settings-feedback" role="alert">{{updateError}}</p><h2 class="settings-subheading">{{t('storage')}}</h2><div class="settings-card"><div class="settings-card-note"><span>{{t('dataDirectory')}}</span><code class="data-path">{{info?.dataDirectory??'—'}}</code></div><div class="setting-row"><span>{{t('reveal')}}</span><Button variant="outline" :disabled="settings.preview" @click="reveal"><FolderOpen :size="16"/>{{t('reveal')}}</Button></div></div></section>
        </div></div>
      </main>
      <BoxPlayerAccount v-if="accountOpen" @close="accountOpen=false" />
      <TraktAccount v-if="traktOpen" :visible="traktOpen" @close="traktOpen=false" @progress="importTraktProgress" />
    </div>
  </AppFrame>
</template>
