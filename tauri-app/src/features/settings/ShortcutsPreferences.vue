<script setup lang="ts">
import { computed, ref } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import { useSettingsStore } from '@/stores/settings'
import {
  defaultPlayerShortcuts,
  playerShortcutSections,
  playerShortcuts,
  shortcutCombo,
  setPlayerShortcut,
  resetPlayerShortcuts,
  formatShortcut,
  type PlayerShortcutAction,
} from '@/features/player/shortcutPreferences'

const settings = useSettingsStore()
const en = computed(() => settings.value.language === 'en')
const editing = ref<PlayerShortcutAction>()
const error = ref('')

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
  if (editing.value) return en.value ? 'Press any key combination to bind, Esc to cancel' : '按下任意组合键完成绑定，按 Esc 取消'
  return en.value ? 'Click a shortcut to record a new key combination' : '点击右侧按键即可录制新的快捷键'
})

function record(event: KeyboardEvent, action: PlayerShortcutAction) {
  if (editing.value !== action) return
  event.preventDefault()
  event.stopPropagation()
  if (event.code === 'Escape') {
    editing.value = undefined
    error.value = ''
    return
  }
  if (event.isComposing) return
  const combo = shortcutCombo(event)
  if (!combo) return
  try {
    setPlayerShortcut(action, combo)
    editing.value = undefined
    error.value = ''
  } catch (failure) {
    error.value = String((failure as Error).message)
  }
}

function reset(action?: PlayerShortcutAction) {
  try {
    if (action) setPlayerShortcut(action, defaultPlayerShortcuts[action])
    else resetPlayerShortcuts()
    editing.value = undefined
    error.value = ''
  } catch (failure) {
    error.value = String((failure as Error).message)
  }
}
</script>

<template>
  <div class="shortcuts-preferences">
    <div class="shortcuts-banner">
      <button type="button" class="shortcuts-reset-all" data-testid="shortcuts-reset" data-glass-control="off" @click="reset()">
        <RotateCcw :size="14" />
        <span>{{ en ? 'Reset All' : '全部重置' }}</span>
      </button>
      <span class="shortcuts-hint" :class="{ error: !!error }" :role="error ? 'alert' : 'status'">{{ headerMessage }}</span>
    </div>

    <section v-for="section in playerShortcutSections" :key="section.id" class="settings-section" :data-testid="'shortcuts-section-' + section.id">
      <h2>{{ en ? section.en : section.zh }}</h2>
      <div class="settings-card">
        <div v-for="action in section.actions" :key="action" class="setting-row">
          <span>{{ labels[action][en ? 1 : 0] }}</span>
          <div class="shortcut-actions">
            <button
              v-if="playerShortcuts[action] !== defaultPlayerShortcuts[action]"
              type="button"
              class="shortcut-reset-one"
              data-glass-control="off"
              @click="reset(action)"
            >
              {{ en ? 'Reset' : '重置' }}
            </button>
            <button
              type="button"
              class="shortcut-keycap"
              data-glass-control="off"
              :data-testid="'shortcut-' + action"
              :aria-label="labels[action][en ? 1 : 0]"
              :aria-pressed="editing === action"
              @click="editing = action; error = ''"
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
.shortcuts-preferences { min-width: 0; }
.shortcuts-banner { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 11px 16px; margin-bottom: 24px; border: 1px solid var(--border); border-radius: 10px; background: var(--secondary); font-size: 12px; }
.shortcuts-reset-all { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--control-border, var(--border)); border-radius: 6px; background: var(--background); color: var(--foreground); font-size: 12px; white-space: nowrap; cursor: pointer; }
.shortcuts-reset-all:hover { opacity: .88; }
.shortcuts-hint { color: var(--muted-text); text-align: right; min-width: 0; }
.shortcuts-hint.error { color: #c33; font-weight: 500; }
.shortcut-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.shortcut-keycap { min-width: 68px; min-height: 30px; padding: 4px 12px; border: 1px solid var(--control-border, var(--border)); border-radius: 7px; background: var(--secondary); color: var(--foreground); font-size: 12px; font-weight: 500; cursor: pointer; }
.shortcut-keycap[aria-pressed=true] { outline: 2px solid var(--primary); color: var(--primary); background: color-mix(in srgb, var(--primary) 12%, transparent); }
.shortcut-reset-one { min-height: 28px; padding: 3px 9px; border: 1px solid var(--border); border-radius: 6px; background: transparent; color: var(--muted-text); font-size: 12px; cursor: pointer; }
.shortcut-reset-one:hover { color: var(--foreground); background: var(--secondary); }
</style>
