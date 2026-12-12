<script setup lang="ts">
import { Disc3, Folder, Heart, House, ListMusic, Mic2, Music, Server } from 'lucide-vue-next'
import useMusicLibraryStore, { type MusicSubTab } from '../../store/musiclibrary'
import { t } from '../../i18n'

defineProps<{
  selectedScanUserIds: string[]
  scanAccountOptions: { value: string; label: string }[]
  lastScanText: string
}>()

const emit = defineEmits<{
  (e: 'select-tab', tab: MusicSubTab): void
  (e: 'update:selectedScanUserIds', value: string[]): void
  (e: 'start-scan'): void
  (e: 'stop-scan'): void
  (e: 'clear-library'): void
  (e: 'import-local-songs'): void
}>()

const musicStore = useMusicLibraryStore()
type I18nKey = Parameters<typeof t>[0]
const tabs = [
  { key: 'home' as const, labelKey: 'nav.home' as I18nKey, icon: House },
  { key: 'all' as const, labelKey: 'music.songs' as I18nKey, icon: ListMusic },
  { key: 'artists' as const, labelKey: 'music.artists' as I18nKey, icon: Mic2 },
  { key: 'albums' as const, labelKey: 'music.albums' as I18nKey, icon: Disc3 },
  { key: 'folders' as const, labelKey: 'music.folders' as I18nKey, icon: Folder },
  { key: 'server' as const, labelKey: 'music.serverMusic' as I18nKey, icon: Server },
  { key: 'fav' as const, labelKey: 'tree.favorites' as I18nKey, icon: Heart }
]
</script>

<template>
  <aside class="music-rail">
    <div class="music-rail-brand">
      <span class="music-rail-brand-icon"><Music :size="20" :stroke-width="1.75" /></span>
      <span>
        <strong :title="t('nav.music')">{{ t('nav.music') }}</strong>
        <small :title="t('music.libraryTracksCount',{count:musicStore.totalCount})">{{ t('music.libraryTracksCount',{count:musicStore.totalCount}) }}</small>
      </span>
    </div>

    <button v-for="tab in tabs" :key="tab.key" :title="t(tab.labelKey)" :class="['music-rail-tab', musicStore.subTab === tab.key ? 'active' : '']" @click="emit('select-tab', tab.key)">
      <component :is="tab.icon" :size="18" :stroke-width="1.75" />
      <span>{{ t(tab.labelKey) }}</span>
    </button>


  </aside>
</template>

<style scoped lang="less">
.music-rail {
  --music-rail-text: var(--bp-text-primary);
  --music-rail-muted: var(--bp-text-secondary);
  flex: 0 0 218px;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 16px 12px 14px;
  color: var(--music-rail-text);
  background: var(--bp-surface-sidebar);
  border-right: 1px solid var(--bp-border-subtle);
  border-radius: 0;
  overflow: hidden;
}
.music-rail::before {
  display: none;
}
.music-rail > * {
  position: relative;
  z-index: 1;
}
.music-rail-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
  padding: 10px 8px 14px;
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface-elevated);
}
.music-rail-brand-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: var(--bp-radius-sm);
  color: var(--bp-brand-on-primary);
  background: var(--bp-brand-primary);
}
.music-rail-brand strong,
.music-rail-brand small {
  display: block;
  max-width: 136px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.music-rail-brand strong {
  font-size: 18px;
  letter-spacing: 0;
}
.music-rail-brand small {
  margin-top: 3px;
  color: var(--music-rail-muted);
  font-size: 12px;
}
.music-rail-tab {
  height: 40px;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid transparent;
  border-radius: var(--bp-radius-sm);
  padding: 0 12px;
  color: var(--music-rail-text);
  background: transparent;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s, color .15s, border-color .15s;
}
.music-rail-tab span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.music-rail-tab:hover {
  color: var(--bp-text-primary);
  background: var(--bp-surface-hover);
}
.music-rail-tab.active {
  color: var(--bp-brand-primary);
  font-weight: 600;
  border-color: color-mix(in srgb, var(--bp-brand-primary) 30%, transparent);
  background: var(--bp-brand-tint);
}
.music-rail :deep(.arco-btn) {
  border-color: var(--bp-border-subtle);
  border-radius: var(--bp-radius-sm);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-primary);
  font-size: 13px;
}
.music-rail :deep(.arco-btn-primary) {
  border: 0;
  background: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary);
  font-weight: 600;
}

</style>

<style>
:root:not(.dark) .music-rail {
  --music-rail-text: var(--bp-text-primary);
  --music-rail-muted: var(--bp-text-secondary);
}

body:not([arco-theme='dark']) .music-rail-brand small {
  color: var(--music-rail-muted);
}

body:not([arco-theme='dark']) .music-rail-tab {
  color: var(--music-rail-text);
  background: transparent;
  box-shadow: none;
}

body:not([arco-theme='dark']) .music-rail-tab:hover,
body:not([arco-theme='dark']) .music-rail-tab.active {
  color: var(--music-rail-text);
  background: var(--color-fill-2);
  box-shadow: none;
}

body:not([arco-theme='dark']) .music-rail .arco-btn {
  border-color: var(--color-border-2);
  background: var(--color-bg-1);
  color: var(--music-rail-text);
}

body:not([arco-theme='dark']) .music-rail .arco-btn-primary {
  color: #fff;
  background: rgb(var(--primary-6));
}
</style>
