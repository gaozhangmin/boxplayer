<script setup lang="ts">
import { Check, ChevronDown, LockKeyhole } from 'lucide-vue-next'
import { appIconGroups } from './appIcons'
import type { AppIcon } from '@/platform/contracts'

defineProps<{ selected: AppIcon; english: boolean; saving: boolean; hasPro: boolean; dock?: boolean }>()
defineEmits<{ select: [icon: AppIcon] }>()

// Keep the catalog and persisted identifiers stable; only reorder this picker.
const groups = [...appIconGroups].filter(group => group.id !== 'default')
  .sort((a, b) => Number(b.id === 'pro') - Number(a.id === 'pro'))
</script>

<template>
  <fieldset class="app-icon-picker" :disabled="saving">
    <legend>{{ english ? 'App icon' : '应用图标' }}</legend>
    <div class="app-icon-intro">
      <p v-if="dock">{{ english ? 'Choose an icon for the macOS Dock.' : '选择显示在 macOS 程序坞中的图标。' }}</p>
      <p v-else>{{ english ? 'Choose an icon for the BoxPlayer window.' : '选择 BoxPlayer 窗口的图标。' }}</p>
      <button type="button" class="app-icon-default" data-testid="app-icon-default"
        :aria-pressed="selected === 'default'" :disabled="saving"
        @click="selected !== 'default' && $emit('select', 'default')">
        <span>{{ selected === 'default' ? (english ? 'Default' : '默认') : (english ? 'Restore default' : '恢复默认') }}</span>
        <span class="app-icon-status"><Check v-if="selected === 'default'" :size="14" aria-hidden="true" /></span>
      </button>
    </div>
    <details v-for="group in groups" :key="group.id" class="app-icon-group" open>
      <summary><span>{{ english ? group.en : group.zh }}</span><ChevronDown :size="15" aria-hidden="true" /></summary>
      <div class="app-icon-grid">
        <button
          v-for="icon in group.icons"
          :key="icon.id"
          type="button"
          class="app-icon-option"
          :aria-pressed="selected === icon.id"
          :disabled="(icon.pro && !hasPro) || saving"
          :data-testid="`app-icon-${icon.id}`"
          @click="selected !== icon.id && $emit('select', icon.id)"
        >
          <img :src="icon.src" alt="" width="58" height="58" />
          <span>{{ english ? icon.en : icon.zh }}</span>
          <span class="app-icon-status">
            <Check v-if="selected === icon.id" :size="14" aria-hidden="true" />
            <LockKeyhole v-else-if="icon.pro && !hasPro" class="app-icon-lock" :size="13" aria-hidden="true" />
          </span>
        </button>
      </div>
    </details>
  </fieldset>
</template>

<style scoped>
.app-icon-picker { min-width:0; margin:0 16px; padding:12px 0 16px; border:none; }
.app-icon-picker legend { padding:12px 0 0; font-weight:600; }
.app-icon-intro { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin-bottom:12px; }
.app-icon-intro p { margin:0; color:var(--muted-text); font-size:12px; }
.app-icon-default { flex-shrink:0; display:grid; justify-items:center; gap:3px; padding:0 4px; border:0; background:transparent; color:var(--muted-text); font:inherit; font-size:12px; cursor:pointer; }
.app-icon-group + .app-icon-group { border-top:1px solid var(--border); }
.app-icon-group summary { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 0; font-size:12px; font-weight:600; cursor:pointer; list-style:none; }
.app-icon-group summary::-webkit-details-marker { display:none; }
.app-icon-group summary svg { flex-shrink:0; color:var(--muted-text); transform:rotate(-90deg); }
.app-icon-group[open] summary svg { transform:rotate(0); }
.app-icon-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(88px,1fr)); gap:8px; padding-bottom:10px; }
.app-icon-option { display:grid; justify-items:center; align-content:start; gap:6px; padding:8px 4px; border:0; border-radius:10px; background:transparent; color:inherit; cursor:pointer; text-align:center; font-size:12px; }
.app-icon-option img { object-fit:contain; }
.app-icon-option:hover:not(:disabled) { background:var(--secondary); }
.app-icon-option:focus-visible,.app-icon-default:focus-visible,.app-icon-group summary:focus-visible { outline:2px solid var(--primary); outline-offset:2px; border-radius:8px; }
.app-icon-option:disabled,.app-icon-default:disabled { cursor:default; }
.app-icon-status { display:flex; align-items:center; justify-content:center; height:16px; color:var(--primary); }
.app-icon-lock { color:var(--muted-text); }
</style>
