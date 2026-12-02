<script setup lang="ts">
import { Check, LockKeyhole } from 'lucide-vue-next'
import { appIconGroups } from './appIcons'
import type { AppIcon } from '@/platform/contracts'

defineProps<{ selected: AppIcon; english: boolean; saving: boolean; hasPro: boolean; dock?: boolean }>()
defineEmits<{ select: [icon: AppIcon] }>()
</script>

<template>
  <fieldset class="app-icon-picker" :disabled="saving">
    <legend>{{ english ? 'App icon' : '应用图标' }}</legend>
    <p v-if="dock">{{ english ? 'Choose an icon for the macOS Dock.' : '选择显示在 macOS 程序坞中的图标。' }}</p>
    <p v-else>{{ english ? 'Choose an icon for the BoxPlayer window.' : '选择 BoxPlayer 窗口的图标。' }}</p>
    <section v-for="group in appIconGroups" :key="group.id" class="app-icon-group">
      <h3 v-if="group.en">{{ english ? group.en : group.zh }}</h3>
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
          <Check v-if="selected === icon.id" class="app-icon-check" :size="14" aria-hidden="true" />
          <LockKeyhole v-else-if="icon.pro && !hasPro" class="app-icon-check app-icon-lock" :size="13" aria-hidden="true" />
        </button>
      </div>
    </section>
  </fieldset>
</template>

<style scoped>
.app-icon-picker {
  min-width: 0;
  margin: 0 16px;
  padding: 12px 0 16px;
  border: none;
}
.app-icon-picker legend {
  padding: 12px 0 0;
  font-weight: 600;
}
.app-icon-picker p {
  margin: 0 0 12px;
  color: var(--muted-text);
  font-size: 12px;
}
.app-icon-group + .app-icon-group { margin-top: 14px; }
.app-icon-group h3 { margin: 0 0 8px; font-size: 12px; font-weight: 600; }
.app-icon-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
  gap: 8px;
}
.app-icon-option {
  position: relative;
  display: grid;
  justify-items: center;
  align-content: start;
  gap: 4px;
  padding: 8px 4px 10px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: center;
  font-size: 12px;
}
.app-icon-option img {
  object-fit: contain;
}
.app-icon-option[aria-pressed="true"] {
  border-color: var(--primary);
  background: color-mix(in srgb, var(--primary) 9%, transparent);
}
.app-icon-option:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.app-icon-option:disabled {
  cursor: default;
}
.app-icon-check {
  position: absolute;
  bottom: 7px;
  right: 7px;
  color: var(--primary);
}
.app-icon-lock { color: var(--muted-text); }
</style>
