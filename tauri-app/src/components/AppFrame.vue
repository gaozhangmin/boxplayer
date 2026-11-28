<script setup lang="ts">
import { Toaster } from 'vue-sonner'
import {useErrorNotice} from '@/lib/useErrorNotice'
import { useSettingsStore } from '@/stores/settings'
import { useI18n } from '@/lib/i18n'
const settings = useSettingsStore()
const { t } = useI18n()
useErrorNotice(()=>settings.error||'',{title:'应用设置未完成'})
</script>
<template>
  <div class="app-frame">
    <div v-if="settings.preview" class="preview-banner" role="status">{{ t('preview') }}</div>
    <slot />
  </div>
  <Teleport to="body"><Toaster rich-colors position="bottom-right" :theme="settings.value.theme" /></Teleport>
</template>
