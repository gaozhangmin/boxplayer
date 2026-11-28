<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@/features/media/electron/i18n'
import './timing-upstream.css'

defineProps<{ offset: number; title: string; enabled: boolean; active: boolean; error?: string;presentation?:'standard'|'flowing' }>()
const emit = defineEmits<{ toggle: []; adjust: [delta: number]; reset: []; open: [];presentation:[mode:'standard'|'flowing'] }>()
const open = ref(false)
let hovered = false
function reveal() { open.value = true; emit('open') }
function enter() { hovered = true; reveal() }
function leave(event: MouseEvent) {
  hovered = false
  open.value = (event.currentTarget as HTMLElement).contains(document.activeElement)
}
function blur(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) open.value = hovered
}
function dismiss(event: KeyboardEvent) {
  hovered = false
  open.value = false
  ;(event.target as HTMLElement).blur()
}
</script>

<template>
  <div class="mineradio-lyric-timing lyric-timing-control" :class="{ open, 'has-offset': offset !== 0 }" @mouseenter="enter" @mouseleave="leave" @focusin="reveal" @focusout="blur" @contextmenu.prevent.stop="reveal" @keydown.esc.stop="dismiss">
    <button class="ctrl-btn lyrics-toggle-btn" type="button" :class="{ active }" :aria-label="t('music.lyrics')" :aria-pressed="active" :aria-expanded="open" @click="emit('toggle')"><span class="lyrics-word-icon">词</span></button>
    <div v-if="open" class="lyric-timing-popover" role="group" :aria-label="t('music.lyricCalibration')" @mouseenter="reveal">
      <div class="lyric-presentation-menu" role="radiogroup" :aria-label="t('music.lyricMode')">
        <button type="button" role="radio" :aria-checked="presentation!=='flowing'" :disabled="!enabled" @click="emit('presentation','standard')">{{t('music.standardLyrics')}}</button>
        <button type="button" role="radio" :aria-checked="presentation==='flowing'" :disabled="!enabled" @click="emit('presentation','flowing')">{{t('music.flowingLyrics')}}</button>
      </div>
      <div class="lyric-timing-head"><span>{{ t('music.lyricCalibration') }}</span><strong>{{ offset > 0 ? '+' : '' }}{{ offset.toFixed(1) }}s</strong></div>
      <div class="lyric-timing-song" :title="title">{{ title || t('music.notPlaying') }}</div>
      <div class="lyric-timing-actions">
        <button type="button" :disabled="!enabled" :aria-label="t('music.lyricSlower')" :title="t('music.lyricSlower')" @click="emit('adjust', -0.1)">-0.1</button>
        <button type="button" :disabled="!enabled" :aria-label="t('music.resetLyricSync')" :title="t('music.resetLyricSync')" @click="emit('reset')">0</button>
        <button type="button" :disabled="!enabled" :aria-label="t('music.lyricFaster')" :title="t('music.lyricFaster')" @click="emit('adjust', 0.1)">+0.1</button>
      </div>
      <div v-if="error" class="timing-error" role="status">{{ error }}</div>
    </div>
  </div>
</template>

<style scoped>
.mineradio-lyric-timing{position:relative;display:flex;align-items:center;justify-content:center}
.mineradio-lyric-timing.open::before{content:'';position:absolute;inset:auto -34px 18px;height:132px}
.mineradio-lyric-timing .ctrl-btn{position:relative;z-index:2;width:34px;height:34px;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer;display:grid;place-items:center}
.mineradio-lyric-timing .active{color:#8ed0c7;background:#ffffff10}
.mineradio-lyric-timing.has-offset .lyrics-toggle-btn{color:#fff6c8;box-shadow:inset 0 0 2px 1px #ffffff52,inset 0 0 12px #ffdc802e,0 0 18px #ffdc801f}
.lyrics-word-icon{font-size:15px;font-weight:800}
.mineradio-lyric-timing.open .lyric-timing-popover{opacity:1;pointer-events:auto;transform:translateX(-50%) translateY(0);box-sizing:border-box;color:#eee}
.timing-error{font-size:11px;color:#ffb8ad;white-space:normal}
.lyric-presentation-menu{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid #ffffff18}.lyric-presentation-menu button{padding:8px 9px;border:1px solid #ffffff1a;border-radius:8px;background:#0004;color:#bbb;font:inherit;font-size:12px;cursor:pointer}.lyric-presentation-menu button[aria-checked=true]{background:#ffffff18;color:#fff;border-color:#ffffff45;box-shadow:inset 0 0 8px #ffffff14}.lyric-presentation-menu button:disabled{opacity:.4;cursor:default}
@container music-player (max-width:560px){.mineradio-lyric-timing .lyric-timing-popover{left:auto;right:-80px;transform:translateY(0)}}
</style>
