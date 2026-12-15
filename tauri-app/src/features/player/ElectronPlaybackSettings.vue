<script setup lang="ts">
import { dolbyOutput } from './dolbyOutput'
import SubtitleTrackSelect from './SubtitleTrackSelect.vue'
import { computed, ref } from 'vue'
import { Captions, Flag, Search, X } from 'lucide-vue-next'
import BpSwitch from '@/components/bp/BpSwitch.vue'
import type { PlayerSnapshot, PlayerTrack } from '@/platform/contracts'
import NumberRow from './PlaybackSubtitleNumberRow.vue'
import {
  aspectRatios, equalizerFrequencies, playbackSpeeds, videoFilters,
  type DanmakuPresentation, type PlaybackTab, type PlaybackTuning, type SubtitleStyle, type VideoFilter,
} from './electronPlaybackModel'

const passthrough = computed(() => dolbyOutput(props.snapshot.audioOutputFormat))
const props = defineProps<{
  snapshot: PlayerSnapshot
  tab: PlaybackTab
  tuning: PlaybackTuning
  bitmap: [boolean, boolean]
  danmaku: DanmakuPresentation
  danmakuEnabled: boolean
  serverTrackBusy?: boolean
  loopOne?: boolean
  nativeFont?: string
  nativeSize?: number
  nativeColor?: string
}>()
const emit = defineEmits<{
  close: []
  tab: [tab: PlaybackTab]
  tune: [name: keyof PlaybackTuning, value: string | number | boolean]
  filter: [name: VideoFilter, value: number]
  equalizer: [index: number, value: number]
  style: [index: 0 | 1, key: keyof SubtitleStyle, value: string | number | boolean]
  resetStyle: [index: 0 | 1]
  track: [kind: 'audio' | 'subtitle' | 'subtitleSecondary', id: number]
  serverTrack: [kind: 'audio' | 'subtitle', index: number]
  speed: [value: number]
  addAudio: []
  addSubtitle: []
  searchSubtitle: []
  matchDanmaku: []
  danmakuSetting: [key: keyof DanmakuPresentation, value: number]
  showDanmaku: [enabled: boolean]
  toggleLoop: []
  nativeSubtitleStyle: [key: 'font' | 'size' | 'color', value: string | number]
  resetNativeSubtitleStyle: []
  skip: []
}>()
const tabs = { video: '视频', audio: '音频', subtitle: '字幕', danmaku: '弹幕' } as const
const colors = { color: '字体颜色', background: '背景颜色', border: '描边颜色', shadow: '阴影颜色' } as const
const subtitleIndex = ref<0 | 1>(0)
const style = computed(() => props.tuning.subtitles[subtitleIndex.value])
const audio = computed(() => props.snapshot.tracks.filter(track => track.kind === 'audio'))
const video = computed(() => props.snapshot.tracks.filter(track => track.kind === 'video'))
const serverAudio = computed(() => props.snapshot.serverPlayback?.tracks?.filter(track => track.kind === 'Audio') ?? [])
const serverSubtitles = computed(() => props.snapshot.serverPlayback?.tracks?.filter(track => track.kind === 'Subtitle') ?? [])
function selectServerTrack(kind: 'audio' | 'subtitle', event: Event) {
  const input = event.target as HTMLSelectElement
  const index = Number(input.value)
  const current = props.snapshot.serverPlayback
  const previous = kind === 'audio' ? current?.audioStreamIndex : current?.subtitleStreamIndex
  input.value = String(previous ?? (kind === 'subtitle' ? -1 : ''))
  emit('serverTrack', kind, index)
}
const name = (track: PlayerTrack) => [track.title || track.language || ('轨道 ' + track.id), track.codec].filter(Boolean).join(' · ')
const value = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value
const numeric = (event: Event) => Number(value(event))
const danmakuRows = [
  { key: 'delay', label: '延迟显示', min: -100, max: 100, step: .1, unit: 's' },
  { key: 'fontSize', label: '字体大小', min: 12, max: 80, step: 1 },
  { key: 'borderSize', label: '描边大小', min: 0, max: 10, step: .1 },
  { key: 'speed', label: '弹幕速度', min: 50, max: 300, step: 10, unit: '%' },
  { key: 'opacity', label: '不透明度', min: 0, max: 100, step: 5, unit: '%' },
  { key: 'area', label: '显示区域', min: 10, max: 100, step: 5, unit: '%' },
] as const
</script>

<template>
  <aside class="electron-playback-panel" aria-label="播放设置">
    <header class="electron-playback-panel-header">
      <strong>{{ tab === 'subtitle' ? '字幕设置' : tab === 'danmaku' ? '弹幕设置' : '播放设置' }}</strong>
      <button type="button" aria-label="关闭设置" @click="emit('close')"><X :size="18" :stroke-width="1.75" /></button>
    </header>
    <nav class="electron-playback-tabs" aria-label="设置分类">
      <button v-for="(label, id) in tabs" :key="id" type="button" :aria-pressed="tab === id" @click="emit('tab', id)">{{ label }}</button>
    </nav>
    <div v-if="tab === 'video'" class="electron-playback-sections">
      <section>
        <h3>视频轨道</h3>
        <div v-for="track in video" :key="track.id" class="electron-playback-track">{{ name(track) }}</div>
        <p v-if="!video.length" class="electron-playback-empty">自动选择视频轨道</p>
      </section>
      <section>
        <label><span>宽高比</span><select :value="tuning.aspect" @change="emit('tune', 'aspect', value($event))"><option v-for="ratio in aspectRatios" :key="ratio.value" :value="ratio.value">{{ ratio.label }}</option></select></label>
        <label><span>裁剪</span><select :value="tuning.crop" @change="emit('tune', 'crop', value($event))"><option v-for="ratio in aspectRatios" :key="ratio.value" :value="ratio.value">{{ ratio.value === 'no' ? '无' : ratio.label }}</option></select></label>
        <h3>旋转</h3>
        <div class="electron-playback-choices"><button v-for="angle in [0, 90, 180, 270]" :key="angle" type="button" :aria-pressed="angle === tuning.rotation" @click="emit('tune', 'rotation', angle)">{{ angle }}°</button></div>
        <NumberRow label="画面缩放" :value="tuning.zoom * 100" :min="25" :max="400" :step="5" unit="%" @change="emit('tune', 'zoom', $event / 100)" />
      </section>
      <section>
        <h3>播放</h3>
        <label><span>速度</span><select :disabled="!!passthrough" :value="snapshot.speed" @change="emit('speed', numeric($event))"><option v-for="speed in playbackSpeeds" :key="speed" :value="speed">{{ speed }}×</option></select></label>
        <label><span>单片循环</span><BpSwitch :model-value="Boolean(loopOne)" aria-label="单片循环" @update:model-value="emit('toggleLoop')" /></label>
        <label v-if="snapshot.videoWidth && snapshot.videoHeight"><span>清晰度</span><output>{{ snapshot.videoWidth }} × {{ snapshot.videoHeight }}</output></label>
      </section>
      <section>
        <h3>视频处理</h3>
        <label><span>硬件解码</span><BpSwitch :model-value="tuning.hardwareDecode" aria-label="硬件解码" @update:model-value="emit('tune', 'hardwareDecode', $event)" /></label>
        <label><span>反交错</span><BpSwitch :model-value="tuning.deinterlace" aria-label="反交错" @update:model-value="emit('tune', 'deinterlace', $event)" /></label>
        <label><span>HDR 色调映射</span><BpSwitch :model-value="tuning.toneMapping" aria-label="HDR 色调映射" @update:model-value="emit('tune', 'toneMapping', $event)" /></label>
      </section>
      <section>
        <h3>均衡器</h3>
        <label v-for="(label, key) in videoFilters" :key="key"><span>{{ label }} {{ tuning.filters[key] }}</span><input type="range" min="-100" max="100" step="1" :value="tuning.filters[key]" @change="emit('filter', key, numeric($event))" /></label>
      </section>
      <section><h3>片头 / 片尾</h3><button class="electron-playback-action" type="button" @click="emit('skip')"><Flag :size="15" :stroke-width="1.75" />跳过片头片尾设置</button></section>
    </div>
    <div v-else-if="tab === 'audio'" class="electron-playback-sections">
      <section v-if="snapshot.audioOutputFormat">
        <h3>音频输出</h3>
        <span>{{ passthrough ? passthrough + ' · 原码直通' : 'PCM · ' + snapshot.audioOutputFormat }}</span>
      </section>
      <section>
        <h3>音频轨道</h3>
        <label v-if="serverAudio.length"><span>服务器音轨</span>
          <select :value="snapshot.serverPlayback?.audioStreamIndex ?? ''" :disabled="serverTrackBusy || snapshot.state === 'loading'" @change="selectServerTrack('audio', $event)">
            <option value="" disabled>自动</option>
            <option v-for="track in serverAudio" :key="track.index" :value="track.index">{{ track.label }}</option>
          </select>
        </label>
        <label><span>音轨</span><select :value="audio.find(track => track.selected)?.id ?? -1" @change="emit('track', 'audio', numeric($event))"><option :value="-1">关闭音频</option><option v-for="track in audio" :key="track.id" :value="track.id">{{ name(track) }}</option></select></label>
        <button class="electron-playback-action" type="button" @click="emit('addAudio')">加载外置音频…</button>
      </section>
      <section>
        <h3>音频延迟</h3>
        <label><span>{{ tuning.audioDelay.toFixed(1) }}s</span><input aria-label="音频延迟" type="range" min="-5" max="5" step=".1" :value="tuning.audioDelay" @change="emit('tune', 'audioDelay', numeric($event))" /></label>
      </section>
      <section>
        <h3>均衡器</h3>
        <div class="electron-playback-equalizer">
          <label v-for="(frequency, index) in equalizerFrequencies" :key="frequency">
            <input :disabled="!!passthrough" :aria-label="frequency + ' Hz 增益'" :aria-valuetext="tuning.equalizer[index] + ' dB'" type="range" min="-12" max="12" step="1" :value="tuning.equalizer[index]" @change="emit('equalizer', index, numeric($event))" />
            <span>{{ frequency >= 1000 ? frequency / 1000 + 'k' : frequency }}</span>
          </label>
        </div>
      </section>
    </div>
    <div v-else-if="tab === 'subtitle'" class="electron-playback-sections">
      <section>
        <h3>字幕轨道</h3>
        <label v-if="serverSubtitles.length"><span>服务器字幕</span>
          <select :value="snapshot.serverPlayback?.subtitleStreamIndex ?? -1" :disabled="serverTrackBusy || snapshot.state === 'loading'" @change="selectServerTrack('subtitle', $event)">
            <option :value="-1">关闭字幕</option>
            <option v-for="track in serverSubtitles" :key="track.index" :value="track.index">{{ track.label }}</option>
          </select>
        </label>
        <SubtitleTrackSelect :snapshot="snapshot" @track="(kind, id) => emit('track', kind, id)" />
        <div class="electron-playback-choices">
          <button class="electron-playback-action" type="button" @click="emit('addSubtitle')">加载字幕…</button>
          <button class="electron-playback-action" type="button" @click="emit('searchSubtitle')"><Captions :size="15" :stroke-width="1.75" />在线查找</button>
        </div>
      </section>
      <section>
        <h3>播放调整</h3>
        <NumberRow label="延迟显示[主]" :value="tuning.subtitleDelay" :min="-100" :max="100" :step=".1" :digits="1" unit="s" editable @change="emit('tune', 'subtitleDelay', $event)" />
        <NumberRow label="延迟显示[副]" :value="tuning.secondarySubtitleDelay" :min="-100" :max="100" :step=".1" :digits="1" unit="s" editable @change="emit('tune', 'secondarySubtitleDelay', $event)" />
        <NumberRow label="垂直偏移" :value="100 - tuning.subtitlePosition" :min="0" :max="100" :step="1" @change="emit('tune', 'subtitlePosition', 100 - $event)" />
        <NumberRow label="垂直偏移[副]" :value="tuning.secondarySubtitlePosition" :min="0" :max="100" :step="1" @change="emit('tune', 'secondarySubtitlePosition', $event)" />
        <NumberRow label="大小缩放[主]" :value="tuning.subtitleScale" :min="25" :max="300" :step="5" unit="%" @change="emit('tune', 'subtitleScale', $event)" />
        <NumberRow label="不透明度" :disabled="bitmap[0]" :value="tuning.subtitles[0].opacity" :min="0" :max="100" :step="5" unit="%" @change="emit('style', 0, 'opacity', $event)" />
        <label><span>简繁中文转换</span><select :disabled="bitmap[0]" :value="tuning.subtitles[0].conversion" @change="emit('style', 0, 'conversion', numeric($event))"><option value="0">禁用</option><option value="1">转为简体</option><option value="2">转为繁体</option></select></label>
        <label><span>PGS 字幕比例修正</span><BpSwitch :model-value="tuning.pgsAspect" aria-label="PGS 字幕比例修正" @update:model-value="emit('tune', 'pgsAspect', $event)" /></label>
      </section>
      <section>
        <h3>自定义样式</h3>
        <label><span>使用自定义样式</span><BpSwitch :model-value="tuning.customSubtitle" aria-label="使用自定义样式" @update:model-value="emit('tune', 'customSubtitle', $event)" /></label>
        <fieldset v-if="!tuning.customSubtitle" :disabled="bitmap[0]">
          <label><span>字体</span><input type="text" :value="nativeFont" placeholder="系统字体" maxlength="128" @change="emit('nativeSubtitleStyle', 'font', value($event))" /></label>
          <NumberRow label="字号" :value="nativeSize ?? 55" :min="8" :max="120" :step="1" @change="emit('nativeSubtitleStyle', 'size', $event)" />
          <label><span>字体颜色</span><input type="color" :value="nativeColor ?? '#ffffff'" @change="emit('nativeSubtitleStyle', 'color', value($event))" /></label>
          <button class="electron-playback-action" type="button" @click="emit('resetNativeSubtitleStyle')">恢复默认样式</button>
        </fieldset>
        <template v-if="tuning.customSubtitle">
          <div class="electron-playback-choices"><button v-for="index in ([0, 1] as const)" :key="index" type="button" :aria-pressed="subtitleIndex === index" @click="subtitleIndex = index">{{ index === 0 ? '主字幕' : '副字幕' }}</button></div>
          <fieldset :disabled="bitmap[subtitleIndex]">
            <label><span>字体</span><select :value="style.font" @change="emit('style', subtitleIndex, 'font', value($event))"><option value="sans-serif">系统字体</option><option value="serif">衬线</option><option value="monospace">等宽</option></select></label>
            <label><span>加粗</span><BpSwitch :model-value="style.bold" aria-label="加粗" @update:model-value="emit('style', subtitleIndex, 'bold', $event)" /></label>
            <label><span>斜体</span><BpSwitch :model-value="style.italic" aria-label="斜体" @update:model-value="emit('style', subtitleIndex, 'italic', $event)" /></label>
            <label v-for="(label, key) in colors" :key="key"><span>{{ label }}</span><input type="color" :value="style[key].slice(0, 7)" @change="emit('style', subtitleIndex, key, value($event))" /></label>
            <NumberRow label="描边大小" :value="style.borderSize" :min="0" :max="10" :step=".1" :digits="1" @change="emit('style', subtitleIndex, 'borderSize', $event)" />
            <NumberRow label="阴影大小" :value="style.shadowSize" :min="0" :max="10" :step=".1" :digits="1" @change="emit('style', subtitleIndex, 'shadowSize', $event)" />
          </fieldset>
          <p v-if="bitmap[subtitleIndex]" class="electron-playback-empty">位图字幕使用原始图像。</p>
          <button class="electron-playback-action" type="button" @click="emit('resetStyle', subtitleIndex)">恢复默认样式</button>
        </template>
      </section>
    </div>
    <div v-else class="electron-playback-sections">
      <section>
        <button class="electron-playback-action" type="button" @click="emit('matchDanmaku')"><Search :size="15" :stroke-width="1.75" />匹配当前视频弹幕</button>
        <label><span>显示弹幕</span><BpSwitch :model-value="danmakuEnabled" aria-label="显示弹幕" @update:model-value="emit('showDanmaku', $event)" /></label>
        <NumberRow v-for="row in danmakuRows" :key="row.key" :label="row.label" :value="danmaku[row.key]" :min="row.min" :max="row.max" :step="row.step" :unit="'unit' in row ? row.unit : ''" :digits="row.step < 1 ? 1 : 0" :editable="row.key === 'delay'" @change="emit('danmakuSetting', row.key, $event)" />
      </section>
    </div>
  </aside>
</template>
