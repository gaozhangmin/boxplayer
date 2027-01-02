<script setup lang="ts">
import { computed } from 'vue'
import type { PlayerSnapshot, PlaybackStats } from '@/platform/contracts'
import { useI18n } from '@/lib/i18n'
import { formatTime } from './formatTime'
const props = defineProps<{
  snapshot: PlayerSnapshot
  stats: PlaybackStats | null
  rows: { label: string; value: string | number | null }[]
}>()
const { t } = useI18n()
const clock = (seconds: number) => seconds >= 3600 ? formatTime(seconds).padStart(8, '0') : '00:' + formatTime(seconds)
const playback = computed(() => {
  const { position, duration, speed, state } = props.snapshot
  const percent = duration ? position * 100 / duration : 0
  const hw = props.stats?.hardwareDecoder
  return [state === 'playing' ? 'Playing' : 'Paused',
    `${clock(position)} / ${clock(duration)} (${percent.toFixed(1)}%)`,
    (speed || 1).toFixed(2) + 'x', hw === 'no' ? 'SW' : hw && 'HW(' + hw + ')'].filter(Boolean).join(' | ')
})
function rate(bits?: number | null) {
  if (!bits || bits < 0) return 'Unknown bitrate'
  if (bits < 1000) return bits + ' bps'
  return bits < 1e6 ? Math.round(bits / 1000) + ' kbps' : (bits / 1e6).toFixed(1) + ' Mbps'
}

const streams = computed(() => {
  const { tracks, videoWidth, videoHeight } = props.snapshot
  const { videoFps, videoBitrate } = props.stats ?? {}
  return (['video', 'audio', 'sub'] as const).flatMap(kind => {
    const available = tracks.filter(t => t.kind === kind && !t.albumart && t.id !== 0)
    if (!available.length) return []
    const track = available.find(t => t.selected)
    const title = track?.title?.trim()
    const language = track?.language?.trim()
    const subtitle = kind === 'sub'
    const details = kind === 'video'
      ? [(track?.width || videoWidth) + 'x' + (track?.height || videoHeight),
          videoFps && Number(videoFps.toFixed(3)) + ' fps', rate(videoBitrate), 'Unknown color']
      : ['Unknown channels', language, title?.toLowerCase() !== language?.toLowerCase() && title]
    return [{
      name: subtitle ? 'Subtitle' : kind,
      label: subtitle && !track ? '' : '[' + kind[0] + 'id=' + (track?.id ?? '?') + ']',
      text: subtitle ? title || language || 'Off' : track?.codec || 'Unknown codec',
      details: subtitle ? '' : details.filter(Boolean).join(' | '),
    }]
  })
})
</script>
<template>
  <section class="top-bar__info-panel">
    <strong>{{ t('playerInfoPanelTitle') }}</strong>
    <div>{{ snapshot.title }}</div>
    <h4>Playback</h4>{{ playback }}
    <div v-for="row in rows" :key="row.label"><span>{{ row.label }}</span>{{ row.value }}</div>
    <h4>General</h4>
    <div><span>Path</span>{{ snapshot.title }}</div>
    <div><span>Title</span>{{ snapshot.title }}</div>
    <div><span>Container</span>| | {{ formatTime(snapshot.duration) }}</div>
    <template v-for="stream in streams" :key="stream.name">
      <h4>{{ stream.name }}</h4>
      <div class="stream">
        <div v-if="stream.label">{{ stream.label }}</div>
        <div>{{ stream.text }}<div v-if="stream.details">{{ stream.details }}</div></div>
      </div>
    </template>
  </section>
</template>
<style scoped>
section {position:absolute; top:42px; left:8px; width:min(560px, calc(100vw - 50px)); max-height:calc(100vh - 90px); overflow:auto; overflow-wrap:anywhere; padding:14px 16px; border:1px solid #fff3; border-radius:14px; background:linear-gradient(140deg,#ffffff1c,transparent 35%),linear-gradient(#9bbdeb0a,transparent),#1215194d; box-shadow:0 16px 38px #0005,inset 0 1px #fff2; text-shadow:0 1px 4px #0009; backdrop-filter:blur(20px); color:#eee; font-size:12px; line-height:19px}
strong {font-size:14px; line-height:22px}
h4,span {text-transform:uppercase; font-weight:500; color:#aaa; font-size:11px}
h4 {margin:5px 0 0; letter-spacing:1px}
span {display:inline-block; min-width:82px}
.stream {display:flex; gap:10px; line-height:21px}
.stream div div {color:#bbb}
</style>
