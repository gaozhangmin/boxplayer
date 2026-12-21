<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { t } from '@/features/files/electron/i18n'
import { generalPreferences } from './seriesVersionPreferences'
defineProps<{ watched: boolean; corner?: boolean; disabled?: boolean }>()
defineEmits<{ toggle: [] }>()
</script>
<template>
  <span v-if="corner && !watched && generalPreferences.watchIndicators" class="watched-corner" aria-hidden="true" />
  <button v-else-if="!corner" type="button" class="watched-toggle" :class="{ 'is-watched': watched }" :disabled="disabled" :aria-pressed="watched" :aria-label="t(watched ? 'mediaServer.markUnwatched' : 'mediaServer.markWatched')" @click.stop="$emit('toggle')" @keydown.stop><Check :size="14" />{{ t(watched ? 'unified.watched' : 'mediaServer.markWatched') }}</button>
</template>
<style scoped>
.watched-corner{position:absolute;right:0;top:0;width:var(--bp-unwatched-corner);height:var(--bp-unwatched-corner);background:var(--bp-media-unwatched);clip-path:polygon(0 0,100% 0,100% 100%);pointer-events:none;z-index:2}.watched-toggle{display:inline-flex;align-items:center;align-self:flex-start;gap:6px;width:auto;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-pill);padding:4px 10px;background:var(--bp-surface-subtle);color:var(--bp-text-primary);font-size:var(--bp-type-supporting-size);font-weight:var(--bp-weight-medium);cursor:pointer;transition:background-color .14s ease,border-color .14s ease}.watched-toggle:hover{background:var(--bp-surface-hover)}.watched-toggle.is-watched{border-color:var(--bp-brand-primary);background:var(--bp-brand-primary);color:var(--bp-brand-on-primary)}.watched-toggle.is-watched:hover{background:var(--bp-brand-primary-hover);border-color:var(--bp-brand-primary-hover)}.watched-toggle:disabled{opacity:var(--bp-disabled-opacity);cursor:wait}
</style>
