<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { CircleAlert, RotateCcw } from 'lucide-vue-next'
import { useSettingsStore } from '@/stores/settings'
import {
  defaultPlayerShortcuts,
  playerShortcutSections,
  playerShortcuts,
  shortcutCombo,
  setPlayerShortcut,
  resetPlayerShortcuts,
  pendingShortcutReset,
  undoPlayerShortcutReset,
  ShortcutUndoConflict,
  formatShortcut,
  type PlayerShortcutAction,
} from '@/features/player/shortcutPreferences'

const settings = useSettingsStore()
const en = computed(() => settings.value.language === 'en')
const editing = ref<PlayerShortcutAction>()
const error = ref('')
const feedback = ref('')
const panel = ref<HTMLElement>()
const resetAll = ref<HTMLButtonElement>()

const labels: Record<PlayerShortcutAction, [string, string]> = {
  pause: ['播放 / 暂停', 'Play / Pause'],
  stop: ['停止', 'Stop'],
  nextVideo: ['下一个视频', 'Next Video'],
  previousVideo: ['上一个视频', 'Previous Video'],
  seekForward: ['快进', 'Fast Forward'],
  seekBackward: ['快退', 'Rewind'],
  nextChapter: ['后一章', 'Next Chapter'],
  previousChapter: ['前一章', 'Previous Chapter'],
  info: ['媒体信息', 'Media Information'],
  advancedOptions: ['高级选项', 'Advanced Options'],
  fullscreen: ['全屏', 'Full Screen'],
  pictureInPicture: ['画中画', 'Picture in Picture'],
  alwaysOnTop: ['窗口置顶', 'Always on Top'],
  speedUp: ['加速', 'Speed Up'],
  speedDown: ['减速', 'Speed Down'],
  normalSpeed: ['正常速度', 'Normal Speed'],
  volumeUp: ['音量 +', 'Volume +'],
  volumeDown: ['音量 -', 'Volume -'],
  mute: ['静音', 'Mute'],
  cycleAudioTrack: ['循环切换音轨', 'Cycle Audio Track'],
  cycleSubtitle: ['循环切换字幕', 'Cycle Subtitles'],
  toggleSubtitle: ['开关字幕', 'Toggle Subtitles'],
}

const headerMessage = computed(() => {
  if (error.value) return error.value
  if (editing.value) return en.value ? 'Press a key combination. Esc cancels; Tab moves on.' : '按下要绑定的快捷键。Esc 取消，Tab 移至下一项。'
  if (feedback.value) return feedback.value
  return en.value ? 'Select a shortcut to change it.' : '选择右侧的按键即可更改快捷键。'
})

function shortcutName(action: PlayerShortcutAction) {
  const combo = formatShortcut(playerShortcuts[action]) || '—'
  const value = combo === '—' ? (en.value ? 'Not assigned' : '未绑定') : combo
  return labels[action][en.value ? 1 : 0] + (en.value ? ': ' : '：') + value
}
function startRecording(action: PlayerShortcutAction) {
  editing.value = action; error.value = ''; feedback.value = ''
}
function record(event: KeyboardEvent, action: PlayerShortcutAction) {
  if (editing.value !== action || event.isComposing || event.keyCode === 229 || event.key === 'Process') return
  if (event.key === 'Tab' || event.code === 'Tab') {
    editing.value = undefined; error.value = ''; feedback.value = ''
    // In WebKit's limited Tab mode, a recorder can otherwise lose focus to window chrome.
    // Transfer only this editing keystroke, never system shortcuts or navigation past the edge.
    const source = event.currentTarget
    if (!(source instanceof HTMLButtonElement) || source !== document.activeElement ||
        event.ctrlKey || event.metaKey || event.altKey || !panel.value) return
    const controls = [...panel.value.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([tabindex="-1"])')]
      .filter(control => !control.closest('[hidden],[inert],[aria-hidden="true"]'))
    const index = controls.indexOf(source)
    const neighbor = index < 0 ? undefined : controls[index + (event.shiftKey ? -1 : 1)]
    if (neighbor) {
      neighbor.focus()
      if (document.activeElement === neighbor) event.preventDefault()
    }
    return
  }
  if (event.key === 'Escape' || event.code === 'Escape') {
    event.preventDefault(); event.stopPropagation()
    editing.value = undefined; error.value = ''
    feedback.value = en.value ? 'Recording canceled.' : '已取消录制。'
    return
  }
  const combo = shortcutCombo(event)
  if (!combo) return
  event.preventDefault(); event.stopPropagation()
  if (event.repeat) return
  try {
    setPlayerShortcut(action, combo)
    editing.value = undefined; error.value = ''
    feedback.value = en.value ? 'Shortcut saved.' : '快捷键已保存。'
  } catch (failure) { showError(failure, 'record') }
}

function showError(failure: unknown, operation: 'record' | 'reset' | 'undo') {
  if (failure instanceof ShortcutUndoConflict) {
    const label = labels[failure.action][en.value ? 1 : 0]
    error.value = en.value
      ? `Cannot undo: “${label}” or its previous keys have changed. No shortcuts were overwritten.`
      : `未撤销：“${label}”或它原本的按键已被更改，没有覆盖任何新设置。`
  } else {
    const message = failure instanceof Error ? failure.message : String(failure)
    if (message === '此快捷键已被其他操作使用') {
      error.value = en.value ? 'Those keys are already assigned to another action.' : message
    } else if (message.includes('快捷键') && /无效|冲突/.test(message)) {
      error.value = en.value ? 'The saved shortcut settings are invalid. No assignments were overwritten.' : message
    } else {
      const label = { record: ['保存', 'save'], reset: ['重置', 'reset'], undo: ['撤销', 'undo'] }[operation]
      error.value = en.value
        ? `Could not ${label[1]} while shortcut storage is unavailable. No changes were made. Try again.`
        : `暂时无法${label[0]}，原快捷键未改变。请在存储恢复后重试。`
    }
  }
}
function ownsKeyboardFocus(event: MouseEvent) { return event.detail === 0 && event.currentTarget === document.activeElement }
async function returnToOrigin(keyboard: boolean, action?: PlayerShortcutAction, offerUndo = false) {
  if (!keyboard) return
  await nextTick()
  if (!panel.value?.isConnected || document.activeElement !== document.body) return
  const target = action ? panel.value.querySelector<HTMLButtonElement>(`[data-testid="shortcut-${offerUndo ? 'undo-' : ''}${action}"]`) : resetAll.value
  target?.focus({ preventScroll: true })
}
async function reset(event: MouseEvent, action?: PlayerShortcutAction) {
  const keyboard = ownsKeyboardFocus(event)
  try {
    const change = resetPlayerShortcuts(action)
    editing.value = undefined; error.value = ''
    feedback.value = change === 'repaired'
      ? (en.value ? 'Invalid saved shortcuts were reset. They cannot be restored safely.' : '无法使用的旧配置已重置，不能安全恢复。')
      : change === 'unchanged' ? (en.value ? 'Already using the defaults.' : '已经是默认快捷键。')
      : (en.value ? 'Default shortcuts restored.' : '已恢复默认快捷键。')
    await returnToOrigin(keyboard, action, !!action)
  } catch (failure) { showError(failure, 'reset') }
}
async function undo(event: MouseEvent) {
  const keyboard = ownsKeyboardFocus(event)
  try {
    const receipt = undoPlayerShortcutReset()
    if (!receipt) return
    error.value = ''; editing.value = undefined
    feedback.value = en.value ? 'Your previous shortcuts were restored.' : '已恢复重置前的快捷键。'
    await returnToOrigin(keyboard, receipt.origin)
  } catch (failure) { showError(failure, 'undo') }
}
</script>

<template>
  <div ref="panel" class="shortcuts-preferences">
    <div class="shortcuts-banner">
      <button ref="resetAll" type="button" class="shortcuts-reset-all" data-testid="shortcuts-reset" data-glass-control="off" @click="reset($event)">
        <RotateCcw :size="14" />
        <span>{{ en ? 'Reset All' : '全部重置' }}</span>
      </button>
      <button v-if="pendingShortcutReset && !pendingShortcutReset.origin" type="button" class="shortcuts-undo" data-testid="shortcuts-undo" @click="undo">{{ en ? 'Undo reset' : '撤销重置' }}</button>
      <span id="shortcut-recorder-help" class="shortcuts-hint" :class="{ error: !!error }" :role="error ? 'alert' : 'status'"><CircleAlert v-if="error" :size="14" aria-hidden="true" />{{ headerMessage }}</span>
    </div>

    <section v-for="section in playerShortcutSections" :key="section.id" class="settings-section" :data-testid="'shortcuts-section-' + section.id">
      <h2>{{ en ? section.en : section.zh }}</h2>
      <div class="settings-card">
        <div v-for="action in section.actions" :key="action" class="setting-row">
          <span>{{ labels[action][en ? 1 : 0] }}</span>
          <div class="shortcut-actions">
            <button
              v-if="pendingShortcutReset?.origin === action"
              type="button" class="shortcuts-undo"
              :data-testid="'shortcut-undo-' + action"
              :aria-label="(en ? 'Undo reset: ' : '撤销重置：') + labels[action][en ? 1 : 0]"
              @click="undo"
            >{{ en ? 'Undo reset' : '撤销重置' }}</button>
            <button
              v-if="playerShortcuts[action] !== defaultPlayerShortcuts[action]"
              type="button"
              class="shortcut-reset-one"
              data-glass-control="off"
              :aria-label="(en ? 'Reset: ' : '重置：') + labels[action][en ? 1 : 0]"
              @click="reset($event, action)"
            >
              {{ en ? 'Reset' : '重置' }}
            </button>
            <button
              type="button"
              class="shortcut-keycap"
              data-glass-control="off"
              :data-testid="'shortcut-' + action"
              :aria-label="shortcutName(action)"
              :aria-describedby="editing === action ? 'shortcut-recorder-help' : undefined"
              :aria-pressed="editing === action"
              @click="startRecording(action)"
              @keydown="record($event, action)"
              @blur="editing = undefined"
            >
              {{ editing === action ? (en ? 'Press keys…' : '按下快捷键…') : formatShortcut(playerShortcuts[action]) }}
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.shortcuts-preferences { min-width: 0; --shortcut-secondary-ink: color-mix(in srgb, var(--foreground) 48%, var(--muted-text)); }
.shortcuts-banner { display: flex; align-items: center; justify-content: flex-start; gap: 14px; padding: 11px 16px; margin-bottom: 24px; border: 1px solid var(--border); border-radius: 10px; background: var(--secondary); font-size: 12px; }
.shortcuts-reset-all { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--control-border, var(--border)); border-radius: 6px; background: var(--background); color: var(--foreground); font-size: 12px; white-space: nowrap; cursor: pointer; }
.shortcuts-undo { border:0; background:transparent; color:color-mix(in srgb, var(--primary) 85%, var(--foreground)); padding:6px 4px; min-height:30px; font:inherit; cursor:pointer; white-space:nowrap; }
.shortcuts-undo:focus-visible { outline:2px solid var(--primary); outline-offset:2px; border-radius:4px; }
.shortcuts-hint { flex:1; }
@media(max-width:850px){ .shortcuts-banner{flex-wrap:wrap}.shortcuts-banner .shortcuts-hint{flex-basis:100%;text-align:left} }
.shortcuts-reset-all:hover { opacity: .88; }
.shortcuts-hint { color: var(--shortcut-secondary-ink); text-align: right; min-width: 0; overflow-wrap: anywhere; }
.shortcuts-hint.error { color: var(--foreground); font-weight: 600; }
.shortcuts-hint.error svg { display: inline-block; vertical-align: text-bottom; margin-inline-end: 5px; }
.shortcut-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.shortcut-keycap { min-width: 68px; min-height: 30px; padding: 4px 12px; border: 1px solid var(--control-border, var(--border)); border-radius: 7px; background: var(--secondary); color: var(--foreground); font-size: 12px; font-weight: 500; cursor: pointer; }
.shortcut-keycap[aria-pressed=true] { outline: 2px solid var(--primary); color: var(--primary); background: color-mix(in srgb, var(--primary) 12%, transparent); }
.shortcut-reset-one { min-height: 28px; padding: 3px 9px; border: 1px solid var(--border); border-radius: 6px; background: transparent; color: var(--shortcut-secondary-ink); font-size: 12px; cursor: pointer; }
.shortcut-reset-one:hover { color: var(--foreground); background: var(--secondary); }
</style>
