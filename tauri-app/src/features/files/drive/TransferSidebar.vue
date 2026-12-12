<script setup lang="ts">
import IconFont from '@/features/files/electron/IconFont.vue'
import {ChevronLeft} from 'lucide-vue-next'
import {useAppStore} from './taskWorkspacePort'
import {t} from '@/features/files/electron/i18n'
withDefaults(defineProps<{collapsed?:boolean;backVisible?:boolean}>(),{backVisible:true})
const emit=defineEmits<{back:[]}>()
const appStore=useAppStore()
const queues = [
  { id: 'DowningRight', icon: 'icondownload', label: 'transfer.downloading' },
  { id: 'DownedRight', icon: 'icondesktop', label: 'transfer.downloaded' },
  { id: 'UploadingRight', icon: 'iconcloud-upload', label: 'transfer.uploading' },
  { id: 'UploadedRight', icon: 'iconcloud_success', label: 'transfer.uploaded' },
] as const
function navigateQueues(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const button = event.target
  if (!(button instanceof HTMLButtonElement) || !button.classList.contains('transfer-tab')) return
  const buttons = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('.transfer-tab'))
  const i = buttons.indexOf(button)
  const next = event.key === 'ArrowDown' ? (i + 1) % buttons.length : event.key === 'ArrowUp' ? (i + buttons.length - 1) % buttons.length : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1
  if (i < 0 || next < 0) return
  event.preventDefault()
  event.stopPropagation()
  buttons[next].focus()
  appStore.toggleTabMenu('down', queues[next].id)
}
</script>
<template>
 <nav class="source-drive-manager transfer-workspace transfer-sidebar" @keydown="navigateQueues" :class="{collapsed}" :aria-label="t('transfer.title')">
  <button v-if="backVisible" type="button" class="transfer-back" :aria-label="t('unified.back')" @click="emit('back')"><ChevronLeft :size="18"/><span v-if="!collapsed">{{t('unified.back')}}</span></button>
  <div v-if="!collapsed" class="headdesc">{{t('transfer.title')}}</div>
      <a-menu :style="{ width: '100%' }" class="xbyleftmenu single-boundary-sidebar-menu" :selected-keys="[appStore.GetAppTabMenu]" @update:selected-keys="appStore.toggleTabMenu('down', $event[0])">
        <a-menu-item v-for="queue in queues" :key="queue.id">
          <template #icon><IconFont :name="queue.icon" /></template>
          <button type="button" class="transfer-tab" :aria-label="t(queue.label)" :aria-current="appStore.GetAppTabMenu === queue.id ? 'page' : undefined" @click.stop="appStore.toggleTabMenu('down', queue.id)">{{ t(queue.label) }}</button>
        </a-menu-item>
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
