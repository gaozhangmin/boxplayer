<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { asAppError, isNative, nativeCall } from '@/platform/native'

defineProps<{ english: boolean }>()

type DiagnosticSettings = { enabled: boolean; lastId: string | null }
const state = ref<DiagnosticSettings | null>(null)
const busy = ref(false)

async function refresh() {
  if (!isNative()) return
  try {
    state.value = await nativeCall<DiagnosticSettings>('playback_diagnostics_settings')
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

async function copy(english: boolean) {
  await refresh()
  const id = state.value?.lastId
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
        <label for="auto-playback-diagnostics">
          {{ english ? 'Send playback diagnostics automatically' : '自动发送播放诊断' }}
        </label>
        <SwitchRoot id="auto-playback-diagnostics" class="settings-switch" :model-value="state.enabled"
          :disabled="busy" @update:model-value="change">
          <SwitchThumb class="settings-switch-thumb" />
        </SwitchRoot>
      </div>
      <div class="settings-card-note">
        {{ english ? 'Shares playback error codes, the player engine, and retry results for up to 30 days.'
          : '失败时发送错误码、播放内核和重试结果，最多保留 30 天。' }}
      </div>
      <div v-if="state.enabled && state.lastId" class="setting-row">
        <span>{{ english ? 'Most recent diagnostic ID' : '最近的诊断编号' }}</span>
        <Button variant="outline" @click="copy(english)">{{ english ? 'Copy' : '复制' }}</Button>
      </div>
    </div>
  </section>
</template>
