<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Cast, Copy, FolderOpen, Info, Minus, Play, Square, X } from 'lucide-vue-next'
import BpTooltip from '@/components/bp/BpTooltip.vue'
import { useI18n } from '@/lib/i18n'
import { isNative } from '@/platform/native'
import PlayerDetails from './PlayerDetails.vue'
import type { PlayerSnapshot, PlaybackStats } from '@/platform/contracts'

const props = defineProps<{
  isMacOs: boolean
  url: string
  isUrlModified: boolean
  isFileLoaded: boolean
  isInfoOpen: boolean
  isFullscreen: boolean
  isLoading: boolean
  playbackTitleMode: string
  compactModeEnabled: boolean
  snapshot: PlayerSnapshot | null
  stats: PlaybackStats | null
  statsRows: {label: string; value: string | number | null}[]
}>()
const emit = defineEmits<{
  'update:url': [value: string]
  'open-file-picker': []
  'load-file': []
  'toggle-info': []
  'cast-popover-toggle': [open: boolean]
  'window-error': [error: unknown]
}>()
const { t } = useI18n()
const address = ref<HTMLInputElement>()
const focused = ref(false)
const locked = computed(() => props.isFileLoaded && props.playbackTitleMode !== 'Editable')
const value = computed(() => {
  if (focused.value) return props.url
  const title = props.snapshot?.title.trim()
  const path = props.url.trim()
  if (title && props.isFileLoaded && /^(?!file:)[a-z][\w+.-]*:\/\//i.test(path)) {
    const ext = path.split(/[?#]/)[0].match(/\.[a-z0-9]{1,8}$/i)?.[0]
    return ext && !/\.[a-z0-9]{1,8}$/i.test(title) ? title + ext : title
  }
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~')
})
const casting = ref(false)
const menu = ref<{x: number; y: number; start: number; end: number}>()
const maximized = ref(false)
const windowButtons = computed(() => !props.isMacOs && props.compactModeEnabled && !props.isFullscreen)
let off: (() => void) | undefined
let disposed = false
function toggleCast(next: boolean) {
  if (casting.value === next) return
  casting.value = next
  emit('cast-popover-toggle', next)
}
function outside(event: Event) {
  const node = event.target
  if (!(node instanceof Element)) return
  if (!node.closest('.cast-popover')) toggleCast(false)
  if (!node.closest('.address-actions')) menu.value = undefined
}
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (menu.value || casting.value) {
    event.stopPropagation()
    event.preventDefault()
    menu.value = undefined
    toggleCast(false)
  }
}
onMounted(async () => {
  document.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', escape, true)
  if (!isNative() || props.isMacOs) return
  try {
    const win = getCurrentWindow()
    const read = async () => { maximized.value = await win.isMaximized() }
    await read()
    if (disposed) return
    off = await win.onResized(() => { void read().catch(() => {}) })
    if (disposed) off()
  } catch { /* Some window managers do not expose maximize state. */ }
})
onUnmounted(() => {
  disposed = true
  off?.()
  document.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('keydown', escape, true)
})
async function operate(action: 'close' | 'toggleMaximize' | 'minimize') {
  if (!isNative()) return
  try {
    const win = getCurrentWindow()
    await win[action]()
    if (action === 'toggleMaximize') maximized.value = await win.isMaximized()
  } catch (error) { emit('window-error', error) }
}
function openMenu(e: MouseEvent) {
  const input = address.value!
  menu.value = { x: Math.max(0, Math.min(e.clientX, innerWidth - 180)),
    y: Math.max(0, Math.min(e.clientY, innerHeight - 190)),
    start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 }
}
const commands = computed(() => locked.value
  ? ['playerCopy', 'playerSelectAll'] as const
  : ['playerCopy', 'playerCut', 'playerPaste', 'playerDelete', 'playerSelectAll'] as const)
async function edit(command: typeof commands.value[number]) {
  const el = address.value
  if (!el || !menu.value) return
  const { start, end } = menu.value
  menu.value = undefined
  if (command === 'playerSelectAll') {
    el.focus()
    el.select()
    return
  }
  const original = el.value
  try {
    if (command === 'playerCopy' || command === 'playerCut') {
      const selection = original.slice(start, end)
      if (!selection && command === 'playerCut') return
      if (!original) return
      try {
        await navigator.clipboard.writeText(selection || original)
      } catch (error) {
        el.setSelectionRange(selection ? start : 0, selection ? end : original.length)
        if (!document.execCommand?.('copy')) throw error
      }
    }
    if (command === 'playerCopy' || locked.value) return
    const text = command === 'playerPaste' ? await navigator.clipboard.readText() : ''
    if (command === 'playerPaste' && !text) return
    if (disposed || locked.value || el.value !== original) return
    el.focus()
    el.setRangeText(text, start, end, 'end')
    emit('update:url', el.value)
  } catch (error) { emit('window-error', error) }
}
</script>

<template>
  <div class="top-bar" :class="{compact: compactModeEnabled, traffic: compactModeEnabled && isMacOs && !isFullscreen}">
    <form class="top-bar__row" @submit.prevent="!isLoading && emit('load-file')">
      <div class="top-bar__content">
        <BpTooltip v-if="isFileLoaded || !compactModeEnabled" :title="t('playerInfo') + ' (I)'" placement="bottom" :delay="250">
          <button type="button" class="top-bar__info" :disabled="!isFileLoaded" :aria-label="t('playerInfo')" :aria-pressed="isInfoOpen" @click="emit('toggle-info')">
            <Info :size="20" :stroke-width="1.75"/>
          </button>
        </BpTooltip>
        <input ref="address" class="top-bar__input" :readonly="locked" :value="value"
          :class="{concealed: isFileLoaded && playbackTitleMode === 'Hidden', loading: isLoading}"
          :placeholder="t('playerUrlPlaceholder')" spellcheck="false" autocomplete="off"
          @input="emit('update:url', ($event.target as HTMLInputElement).value)"
          @mousedown="($event.button === 2 || $event.ctrlKey || locked) && $event.preventDefault()"
          @touchstart="locked && $event.preventDefault()" @focus="focused = true" @blur="focused = false" @contextmenu.prevent="openMenu">
        <div class="cast-popover">
          <BpTooltip :title="t('playerCast')" placement="bottom" :delay="250">
            <button class="top-bar__action cast-popover__trigger" type="button" :aria-label="t('playerCast')" :aria-expanded="casting" @click="toggleCast(!casting)">
              <Cast :size="20" :stroke-width="1.75"/>
            </button>
          </BpTooltip>
          <section v-if="casting" class="cast-popover__panel" role="dialog" :aria-label="t('playerCast')">
            <header><div><strong>{{ t('playerCast') }}</strong><p>{{ t('playerCastSubtitle') }}</p></div>
              <button type="button" disabled>{{ t('playerCastScan') }}</button></header>
            <div class="cast-warning">投屏尚未接入（M7），不会搜索或连接设备。<button type="button" disabled>{{ t('retry') }}</button></div>
            <div class="cast-popover__empty">{{ t('playerCastNoReceivers') }}</div>
            <p v-if="!isFileLoaded" class="cast-popover__hint">{{ t('playerCastOpenFirst') }}</p>
          </section>
        </div>
        <BpTooltip :title="t(isUrlModified ? 'playerPlayUrl' : 'playerOpenFile')" placement="bottom" :delay="250">
          <button type="button" class="top-bar__action" :disabled="isUrlModified && isLoading" :aria-label="t(isUrlModified ? 'playerPlayUrl' : 'playerOpenFile')"
            @click="isUrlModified ? emit('load-file') : emit('open-file-picker')">
            <component :is="isUrlModified ? Play : FolderOpen" :size="20" :stroke-width="1.75"/>
          </button>
        </BpTooltip>
        <div v-if="windowButtons" class="top-bar__window-controls">
          <button type="button" class="top-bar__window-control top-bar__window-control--minimize" :aria-label="t('playerMinimize')" @click="operate('minimize')"><Minus :size="14" :stroke-width="1.75"/></button>
          <button type="button" class="top-bar__window-control top-bar__window-control--maximize" :aria-label="t(maximized ? 'playerRestoreWin' : 'playerMaximizeWin')" @click="operate('toggleMaximize')"><component :is="maximized ? Copy : Square" :size="12" :stroke-width="1.75"/></button>
          <button type="button" class="top-bar__window-control top-bar__window-control--close" :aria-label="t('playerClose')" @click="operate('close')"><X :size="14" :stroke-width="1.75"/></button>
        </div>
      </div>
    </form>
    <div v-if="menu" role="menu" class="address-actions" :style="{left: menu.x+'px', top: menu.y+'px'}" @mousedown.prevent>
      <button v-for="command in commands" :key="command" type="button" role="menuitem"
        :disabled="menu.start === menu.end && (command === 'playerCut' || command === 'playerDelete')"
        @click="edit(command)">{{ t(command) }}</button>
    </div>
    <PlayerDetails v-if="snapshot && isInfoOpen" :snapshot="snapshot" :stats="stats" :rows="statsRows"/>
  </div>
</template>
