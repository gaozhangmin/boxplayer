<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { Clock, Flag, Minus, Plus, X } from 'lucide-vue-next'

const props = defineProps<{ position: number; duration: number }>()
const emit = defineEmits<{ close: [] }>()
const introEnabled = defineModel<boolean>('introEnabled', { required: true })
const outroEnabled = defineModel<boolean>('outroEnabled', { required: true })
const introSeconds = defineModel<number>('introSeconds', { required: true })
const outroSeconds = defineModel<number>('outroSeconds', { required: true })
const dialog = shallowRef<HTMLDialogElement | null>(null)
const autoSkip = computed({
  get: () => introEnabled.value || outroEnabled.value,
  set: (enabled: boolean) => { introEnabled.value = enabled; outroEnabled.value = enabled }
})
const rows = computed(() => [
  { key: 'intro', title: '自定义跳过片头', detail: '从当前位置设置，或以 1 秒为步长调整', enabled: introEnabled.value, seconds: introSeconds.value },
  { key: 'outro', title: '自定义跳过片尾', detail: '设置在结束前多久开始跳过', enabled: outroEnabled.value, seconds: outroSeconds.value }
])
const toggle = (key: string) => {
  if (key === 'intro') introEnabled.value = !introEnabled.value
  else outroEnabled.value = !outroEnabled.value
}
const setDuration = (key: string, seconds: number) => {
  const value = Math.max(0, Math.round(seconds))
  if (key === 'intro') introSeconds.value = value
  else outroSeconds.value = value
}
const mark = (key: string) => {
  setDuration(key, key === 'intro' ? props.position : props.duration - props.position)
  if (key === 'intro') introEnabled.value = true
  else outroEnabled.value = true
}
const formatDuration = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
onMounted(() => dialog.value?.showModal())
</script>

<template>
  <dialog ref="dialog" class="skip-dialog" aria-labelledby="mpv-skip-title" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div class="skip-panel" @click.stop>
      <header class="electron-playback-panel-header">
        <h2 id="mpv-skip-title"><Flag :size="17" />跳过片头片尾</h2>
        <button aria-label="关闭" type="button" autofocus @click="emit('close')"><X :size="18" /></button>
      </header>
      <div class="skip-content">
        <section class="skip-row skip-master">
          <div><h3>自动跳过片头片尾</h3><p>同时开启或关闭下方两项设置</p></div>
          <button class="skip-switch" :class="{ enabled: autoSkip }" role="switch" :aria-checked="autoSkip" aria-label="自动跳过片头片尾" type="button" @click="autoSkip = !autoSkip"><span /></button>
        </section>
        <section v-for="row in rows" :key="row.key" class="skip-marker">
          <div class="skip-row">
            <div><h3>{{ row.title }}</h3><p>{{ row.detail }}</p></div>
            <button class="skip-switch" :class="{ enabled: row.enabled }" role="switch" :aria-checked="row.enabled" :aria-label="row.title" type="button" @click="toggle(row.key)"><span /></button>
          </div>
          <div class="skip-actions">
            <button class="electron-playback-action skip-mark" type="button" :disabled="duration <= 0" @click="mark(row.key)"><Clock :size="16" />使用当前位置</button>
            <div class="skip-duration" role="group" :aria-label="row.title + '时长'">
              <button :aria-label="row.title + '减少一秒'" :disabled="row.seconds <= 0" type="button" @click="setDuration(row.key, row.seconds - 1)"><Minus :size="18" /></button>
              <output :aria-label="row.title + '时长'">{{ formatDuration(row.seconds) }}</output>
              <button :aria-label="row.title + '增加一秒'" type="button" @click="setDuration(row.key, row.seconds + 1)"><Plus :size="18" /></button>
            </div>
          </div>
        </section>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.skip-dialog { position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; margin: 0; padding: 16px; box-sizing: border-box; border: 0; background: transparent; color: inherit; font: inherit; }
.skip-dialog[open] { display: grid; place-items: center; }
.skip-dialog::backdrop { background: rgb(0 0 0 / 48%); }
.skip-panel { width: min(460px, 100%); max-height: 100%; overflow-y: auto; border: 1px solid var(--playback-panel-border); border-radius: 12px; background: var(--playback-panel-bg); box-shadow: 0 12px 34px rgb(0 0 0 / 35%); }
header { border-bottom: 1px solid var(--playback-panel-border); }
h2 { display: flex; align-items: center; gap: 8px; margin: 0; font: inherit; font-weight: 650; }
button:disabled { opacity: .35; cursor: default; }
.skip-content { padding: 0 16px; }
.skip-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
h3 { margin: 0; font-size: 14px; font-weight: 650; }
p { margin: 4px 0 0; color: var(--playback-muted); font-size: 12px; }
.skip-master, .skip-marker { padding: 14px 0; }
.skip-marker { border-top: 1px solid var(--playback-panel-border); }
.skip-switch { display: flex; flex: 0 0 40px; align-items: center; height: 24px; padding: 3px; border: 0; border-radius: 12px; background: rgb(255 255 255 / 22%); cursor: pointer; }
.skip-switch.enabled { background: var(--playback-accent); }
.skip-switch span { width: 18px; height: 18px; border-radius: 50%; background: white; transition: transform .15s; }
.skip-switch.enabled span { transform: translateX(16px); }
.skip-actions { display: flex; gap: 8px; margin-top: 10px; font-size: 13px; }
.skip-mark { flex: 1; min-height: 34px; }
.skip-duration { display: flex; align-items: center; border: 1px solid var(--playback-panel-border); border-radius: 7px; background: var(--playback-control-bg); }
.skip-duration button { display: grid; place-items: center; width: 32px; height: 34px; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; }
.skip-duration button:hover:not(:disabled) { background: var(--playback-control-bg); }
.skip-duration output { min-width: 48px; text-align: center; font-weight: 650; font-variant-numeric: tabular-nums; }
@media (max-width: 360px) { .skip-dialog { padding: 10px; } .skip-actions { flex-wrap: wrap; } .skip-mark { flex-basis: 100%; } }
</style>
