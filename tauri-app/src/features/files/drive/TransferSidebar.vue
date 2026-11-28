<script setup lang="ts">
import IconFont from '@/features/files/electron/IconFont.vue'
import {ChevronLeft} from 'lucide-vue-next'
import {useAppStore} from './taskWorkspacePort'
import {t} from '@/features/files/electron/i18n'
withDefaults(defineProps<{collapsed?:boolean;backVisible?:boolean}>(),{backVisible:true})
const emit=defineEmits<{back:[]}>()
const appStore=useAppStore()
</script>
<template>
 <nav class="source-drive-manager transfer-workspace transfer-sidebar" :class="{collapsed}" :aria-label="t('transfer.title')">
  <button v-if="backVisible" type="button" class="transfer-back" :aria-label="t('unified.back')" @click="emit('back')"><ChevronLeft :size="18"/><span v-if="!collapsed">{{t('unified.back')}}</span></button>
  <div v-if="!collapsed" class="headdesc">{{t('transfer.title')}}</div>
      <a-menu :style="{ width: '100%' }" class="xbyleftmenu single-boundary-sidebar-menu" :selected-keys="[appStore.GetAppTabMenu]" @update:selected-keys="appStore.toggleTabMenu('down', $event[0])">
        <a-menu-item key="DowningRight">
          <template #icon><IconFont name="icondownload" /></template>
          <button type="button" class="transfer-tab" :aria-label="t('transfer.downloading')" @click="appStore.toggleTabMenu('down', 'DowningRight')">{{ t('transfer.downloading') }}</button>
        </a-menu-item>
        <a-menu-item key="DownedRight">
          <template #icon><IconFont name="icondesktop" /></template>
          <button type="button" class="transfer-tab" :aria-label="t('transfer.downloaded')" @click="appStore.toggleTabMenu('down', 'DownedRight')">{{ t('transfer.downloaded') }}</button>
        </a-menu-item>
        <a-menu-item key="UploadingRight">
          <template #icon><IconFont name="iconcloud-upload" /></template>
          <button type="button" class="transfer-tab" :aria-label="t('transfer.uploading')" @click="appStore.toggleTabMenu('down', 'UploadingRight')">{{ t('transfer.uploading') }}</button>
        </a-menu-item>
        <a-menu-item key="UploadedRight">
          <template #icon><IconFont name="iconcloud_success" /></template>
          <button type="button" class="transfer-tab" :aria-label="t('transfer.uploaded')" @click="appStore.toggleTabMenu('down', 'UploadedRight')">{{ t('transfer.uploaded') }}</button>
        </a-menu-item>
<!--        <a-menu-item key="SyncRight">-->
<!--          <template #icon><IconFont name="iconcloud-sync" /></template>-->
<!--          文件夹同步 x-->
<!--        </a-menu-item>-->
<!--        <a-menu-item key="M3U8Right">-->
<!--          <template #icon><IconFont name="iconluxiang" /></template>-->
<!--          M3U8视频 x-->
<!--        </a-menu-item>-->
      </a-menu>
 </nav>
</template>
<style scoped>
.transfer-sidebar{flex:1;min-height:0;overflow:auto;background:transparent}
.transfer-back{display:flex;align-items:center;gap:8px;border:0;background:transparent;color:var(--foreground);font:inherit;padding:10px 12px;cursor:pointer;width:100%;text-align:left;border-radius:8px}
.transfer-back:hover{background:var(--muted)}
.transfer-sidebar :deep(.arco-menu){background:transparent!important}
.transfer-sidebar :deep(.arco-menu-item){border-radius:8px;color:var(--foreground);background:transparent!important}
.transfer-sidebar :deep(.arco-menu-selected){background:var(--muted)!important;color:var(--primary)!important}
.transfer-sidebar :deep(.arco-menu-icon){color:var(--primary)}
.transfer-sidebar :deep(.arco-menu-item)::before,.transfer-sidebar :deep(.arco-menu-item)::after{display:none!important}
.transfer-tab{border:0;padding:0;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left;flex:1;min-width:0;width:100%}
.collapsed .transfer-tab{position:absolute;inset:0;width:100%;height:100%;font-size:0;overflow:hidden}
.collapsed :deep(.arco-menu-item){position:relative;padding-inline:8px;justify-content:center}
.collapsed :deep(.arco-menu-icon){width:20px!important;padding-left:0!important;margin-right:0!important}
.transfer-tab:focus-visible{outline:2px solid var(--primary);outline-offset:3px}
</style>
