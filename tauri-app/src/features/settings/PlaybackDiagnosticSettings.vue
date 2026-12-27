<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { asAppError, isNative, nativeCall } from '@/platform/native'
import type { PlaybackDiagnosticSettings as DiagnosticSettings } from '@/platform/usage'

defineProps<{ english: boolean }>()

const state = ref<DiagnosticSettings | null>(null)
const busy = ref(false)

async function refresh() {
  if (!isNative()) return
  try {
    state.value = await nativeCall<DiagnosticSettings>('playback_diagnostics_settings')
    return true
  } catch (error) {
    toast.error(asAppError(error).message)
  }
}

async function change(enabled: boolean) {
  busy.value = true
  try {
    state.value = await nativeCall<DiagnosticSettings>('playback_diagnostics_set_enabled', { enabled })
  } catch (error) {
    toast.error(asAppError(error).message)
  } finally {
    busy.value = false
  }
}

async function copy(english: boolean, selected?: string) {
  if (!(await refresh()) || !state.value?.enabled) return
  const id = selected ? state.value.recentFailures?.find(item => item.diagnosticId === selected)?.diagnosticId : state.value.lastId
  if (!id) return
  try {
    await navigator.clipboard.writeText(id)
    toast.success(english ? 'Diagnostic ID copied' : '已复制诊断编号')
  } catch (error) {
    toast.error(asAppError(error).message)
  }
}
function refreshOnFocus() {
  if (!busy.value) void refresh()
}

onMounted(() => {
  void refresh()
  window.addEventListener('focus', refreshOnFocus)
})
onUnmounted(() => window.removeEventListener('focus', refreshOnFocus))
</script>

<template>
  <section v-if="state" class="settings-section">
    <h2>{{ english ? 'Privacy' : '隐私' }}</h2>
    <div class="settings-card">
      <div class="setting-row">
        <label for="anonymous-data-reporting">
          {{ english ? 'Anonymous data reporting' : '匿名数据上报' }}
        </label>
        <SwitchRoot id="anonymous-data-reporting" data-testid="anonymous-reporting-switch" class="settings-switch" :model-value="state.enabled"
          :disabled="busy" @update:model-value="change">
          <SwitchThumb class="settings-switch-thumb" />
        </SwitchRoot>
      </div>
      <div class="settings-card-note">
        {{ english
          ? 'On by default. Sends anonymous playback diagnostics and usage telemetry to Sentry and PostHog. Media titles, playback URLs, and credentials stay on this device.'
          : '默认开启。开启后将向 Sentry 与 PostHog 上报匿名播放诊断和基础使用统计，不包含片名、播放地址或账号凭据。' }}
      </div>
      <details v-if="state.enabled && state.recentFailures?.length">
        <summary class="setting-row">{{ english ? 'Recent playback failures' : '最近的播放失败' }} ({{ state.recentFailures.length }}/10)</summary>
        <div class="settings-card-note">
          {{ english ? 'Kept on this device. Turning off reporting clears this list.' : '仅在本机保留最近 10 条失败记录，关闭上报后清空。' }}
        </div>
        <div v-for="entry in state.recentFailures" :key="entry.diagnosticId" class="setting-row">
          <span>{{ new Date(entry.occurredAtMs).toLocaleString(english ? 'en' : 'zh-CN') }}
            · {{ entry.httpStatus ? 'HTTP ' + entry.httpStatus : entry.mpvError ? 'mpv ' + entry.mpvError : entry.failureStep }}
            · {{ entry.diagnosticId.slice(0, 8) }}
          </span>
          <Button variant="outline" @click="copy(english, entry.diagnosticId)">{{ english ? 'Copy ID' : '复制编号' }}</Button>
        </div>
      </details>
      <div v-if="state.enabled && state.lastId" class="setting-row">
        <span>{{ english ? 'Most recent diagnostic ID' : '最近的诊断编号' }}</span>
        <Button variant="outline" @click="copy(english)">{{ english ? 'Copy' : '复制' }}</Button>
      </div>
    </div>
  </section>
</template>
