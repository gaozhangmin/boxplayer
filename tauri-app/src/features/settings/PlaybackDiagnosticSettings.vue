<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { toast } from 'vue-sonner'
import { asAppError, isNative, nativeCall } from '@/platform/native'
import type { PlaybackDiagnosticSettings as DiagnosticSettings } from '@/platform/usage'

defineProps<{ english: boolean }>()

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
          ? 'On by default. Sends anonymous playback and network diagnostics and basic usage statistics. Reports exclude media titles, full playback URLs, and account credentials.'
          : '默认开启。匿名上报播放和网络诊断信息及基本使用统计，不包含片名、完整播放地址或账号凭据。' }}
      </div>
    </div>
  </section>
</template>
