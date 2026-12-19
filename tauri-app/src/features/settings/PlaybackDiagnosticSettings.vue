<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { asAppError, isNative, nativeCall } from '@/platform/native'

import { usage } from '@/platform/usage'
const consent = ref('')
async function toggleUsage(enabled: boolean) {
  await usage(enabled ? 'enable' : 'disable')
  consent.value = await usage('status')
}
defineProps<{ english: boolean }>()

type DiagnosticSettings = { enabled: boolean; lastId: string | null }
const state = ref<DiagnosticSettings | null>(null)
const busy = ref(false)

async function refresh() {
  if (!isNative()) return
  try {
    consent.value = await usage('status')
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
      <template v-if="consent">
        <div class="setting-row">
          <label for="share-usage">{{ english ? 'Share usage analytics' : '共享使用分析' }}</label>
          <SwitchRoot id="share-usage" class="settings-switch" :model-value="consent === 'enabled'" @update:model-value="toggleUsage">
            <SwitchThumb class="settings-switch-thumb" />
          </SwitchRoot>
        </div>
        <div class="settings-card-note">{{ english ? 'Share daily activity, source types, playback quality and milestones, feature use, membership and purchase steps with PostHog using a random installation ID and a pseudonymous account ID when signed in.' : '通过 PostHog 共享每日活跃、资源类型、播放质量和时长里程碑、功能使用、会员状态和购买步骤，使用随机安装标识及登录后的假名账号标识。' }}</div>
      </template>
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
