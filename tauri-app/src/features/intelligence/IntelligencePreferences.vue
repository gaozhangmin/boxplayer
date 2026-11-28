<script setup lang="ts">
import SettingAPI from '@/features/media/electron/setting/SettingAPI.vue'
import LocalMcpSettingsCard from '@/features/netdisk-agent/components/LocalMcpSettingsCard.vue'
</script>

<template><div class="intelligence-preferences"><SettingAPI /><LocalMcpSettingsCard /></div></template>

<style scoped>
/* Host the original preference rows with the same card/row spacing as
   Electron's settings-reference.css; keep this compatibility shell local. */
.intelligence-preferences { color:var(--foreground); }
.intelligence-preferences :deep(.settingcard) { margin-bottom:28px; }
.intelligence-preferences :deep(.settinghead) { margin:18px 0 9px; font-size:14px; font-weight:600; line-height:20px; }
.intelligence-preferences :deep(.settingrow) { display:flex; align-items:center; flex-wrap:wrap; gap:10px 12px; width:100%; min-height:54px; margin:0; padding:13px 16px; border:1px solid var(--border); border-radius:10px; background:var(--background); color:var(--foreground); font-size:13px; line-height:20px; }
.intelligence-preferences :deep(.settingrow:has(+ .settingrow)) { border-bottom-left-radius:0; border-bottom-right-radius:0; }
.intelligence-preferences :deep(.settingrow + .settingrow) { border-top:0; border-top-left-radius:0; border-top-right-radius:0; }
.intelligence-preferences :deep(.ai-reedy-label) { flex:0 0 96px; min-width:0; }
.intelligence-preferences :deep(.ai-hint) { flex:1 1 230px; min-width:0; color:var(--muted-text); line-height:1.6; }
.intelligence-preferences :deep(.ai-footnote) { padding:8px 16px 0; color:var(--muted-text); line-height:1.6; }
.intelligence-preferences :deep(.arco-switch) { flex:none; width:30px; min-width:30px; height:18px; line-height:18px; background:var(--muted); }
.intelligence-preferences :deep(.arco-switch-checked) { background:var(--primary); }
.intelligence-preferences :deep(.arco-switch-handle) { width:14px; height:14px; top:2px; left:2px; }
.intelligence-preferences :deep(.arco-switch-checked .arco-switch-handle) { left:calc(100% - 16px); }
.intelligence-preferences :deep(.arco-input-wrapper),.intelligence-preferences :deep(.arco-select-view) { border:1px solid var(--control-border); border-radius:6px; background:var(--background); color:var(--foreground); min-height:32px; max-width:100%; }
.intelligence-preferences :deep(.arco-select-view-value),.intelligence-preferences :deep(.arco-input) { font-size:13px; color:var(--foreground); }
@media(max-width:650px) {
 .intelligence-preferences :deep(.settingrow) { padding:12px; }
 .intelligence-preferences :deep(.ai-hint) { flex-basis:100%; }
}
</style>
