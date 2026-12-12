<script setup lang="ts">
import { computed } from 'vue'
import type { PlayerSnapshot, PlayerTrack } from '@/platform/contracts'
import SubtitleAiTranslate from './SubtitleAiTranslate.vue'

const props = defineProps<{ snapshot: PlayerSnapshot }>()
const emit = defineEmits<{ track: [kind: 'subtitle' | 'subtitleSecondary', id: number] }>()
const tracks = computed(() => props.snapshot.tracks.filter(track => track.kind === 'sub'))
const secondary = computed(() => props.snapshot.captions?.secondaryId ?? -1)
const primary = computed(() => tracks.value.find(track => track.selected && track.id !== secondary.value)?.id ?? -1)
const name = (track: PlayerTrack) => [track.title || track.language || ('轨道 ' + track.id), track.codec].filter(Boolean).join(' · ')
const selectedId = (event: Event) => Number((event.target as HTMLSelectElement).value)
</script>

<template>
  <div class="subtitle-track-select">
    <label>
      <span>主字幕</span>
      <select :value="primary" @change="emit('track', 'subtitle', selectedId($event))">
        <option :value="-1">关闭字幕</option>
        <option v-for="track in tracks" :key="track.id" :value="track.id">{{ name(track) }}</option>
      </select>
    </label>
    <label>
      <span>副字幕</span>
      <select :value="secondary" @change="emit('track', 'subtitleSecondary', selectedId($event))">
        <option :value="-1">关闭副字幕</option>
        <option v-for="track in tracks" :key="track.id" :value="track.id">{{ name(track) }}</option>
      </select>
    </label>
    <SubtitleAiTranslate :snapshot="snapshot" />
  </div>
</template>
