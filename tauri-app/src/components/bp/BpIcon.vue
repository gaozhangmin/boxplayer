<script setup lang="ts">
import { computed } from 'vue'
import type { Component } from 'vue'
import * as LucideIcons from 'lucide-vue-next'
import { iconFontComponent } from '@/features/files/electron/iconFontComponents'

export type BpIconSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number

const SEMANTIC_MAP: Record<string, string> = {
  play: 'Play',
  pause: 'Pause',
  search: 'Search',
  scrape: 'Sparkles',
  sparkles: 'Sparkles',
  refresh: 'RefreshCw',
  settings: 'Settings',
  drive: 'Cloud',
  cloud: 'Cloud',
  folder: 'Folder',
  'folder-open': 'FolderOpen',
  localFolder: 'HardDrive',
  'hard-drive': 'HardDrive',
  server: 'Server',
  favorite: 'Heart',
  heart: 'Heart',
  star: 'Star',
  download: 'Download',
  delete: 'Trash2',
  trash: 'Trash2',
  remove: 'MinusCircle',
  edit: 'Pencil',
  back: 'ChevronLeft',
  close: 'X',
  filter: 'ListFilter',
  sort: 'ArrowUpDown',
  viewGrid: 'LayoutGrid',
  viewList: 'List',
  more: 'Ellipsis',
  check: 'Check',
  add: 'Plus',
  plus: 'Plus',
  chevronRight: 'ChevronRight',
  chevronDown: 'ChevronDown',
  chevronLeft: 'ChevronLeft',
  alert: 'AlertCircle',
  info: 'Info',
  eye: 'Eye',
  eyeOff: 'EyeOff',
}

const SIZE_MAP: Record<Exclude<BpIconSize, number>, number> = {
  xs: 14,
  sm: 16,
  md: 20,
  lg: 24,
  xl: 48,
}

const props = withDefaults(
  defineProps<{
    name: string
    size?: BpIconSize
    strokeWidth?: number
    filled?: boolean
    decorative?: boolean
    label?: string
  }>(),
  {
    size: 'md',
    strokeWidth: 1.75,
    filled: false,
    decorative: true,
    label: undefined,
  },
)

const resolvedSize = computed(() => (typeof props.size === 'number' ? props.size : SIZE_MAP[props.size] ?? 20))

const resolvedIcon = computed<Component>(() => {
  const mappedName = SEMANTIC_MAP[props.name]
  const icons = LucideIcons as unknown as Record<string, Component>
  if (mappedName && icons[mappedName]) {
    return icons[mappedName]
  }
  if (Object.prototype.hasOwnProperty.call(icons, props.name) && icons[props.name]) {
    return icons[props.name]
  }
  return iconFontComponent(props.name)
})
</script>

<template>
  <component
    :is="resolvedIcon"
    class="bp-icon"
    :size="resolvedSize"
    :width="resolvedSize"
    :height="resolvedSize"
    :stroke-width="strokeWidth"
    :fill="filled ? 'currentColor' : 'none'"
    :aria-hidden="label ? undefined : decorative"
    :aria-label="label"
  />
</template>

<style scoped>
.bp-icon {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
}
</style>
