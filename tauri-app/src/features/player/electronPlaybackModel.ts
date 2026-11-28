export const aspectRatios = [
  { label: '默认', value: 'no', ratio: -1 },
  { label: '4:3', value: '4:3', ratio: 4 / 3 },
  { label: '16:9', value: '16:9', ratio: 16 / 9 },
  { label: '16:10', value: '16:10', ratio: 16 / 10 },
  { label: '21:9', value: '21:9', ratio: 21 / 9 },
  { label: '5:4', value: '5:4', ratio: 5 / 4 },
]
export const playbackSpeeds = [0.25, ...Array.from({ length: 39 }, (_, index) => 0.5 + index * 0.25)]
export const equalizerFrequencies = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
export const videoFilters = { brightness: '亮度', contrast: '对比度', saturation: '饱和度', gamma: '伽马', hue: '色调' } as const
export type PlaybackTab = 'video' | 'audio' | 'subtitle' | 'danmaku'
export type VideoFilter = keyof typeof videoFilters
export interface DanmakuPresentation {
  delay: number
  fontSize: number
  borderSize: number
  speed: number
  opacity: number
  area: number
}
export const defaultDanmakuPresentation = (): DanmakuPresentation => ({ delay: 0, fontSize: 22, borderSize: 1, speed: 100, opacity: 90, area: 100 })
export interface SubtitleStyle {
  opacity: number
  conversion: number
  font: string
  bold: boolean
  italic: boolean
  color: string
  background: string
  border: string
  borderSize: number
  shadow: string
  shadowSize: number
}
export const defaultSubtitleStyle = (): SubtitleStyle => ({
  opacity: 100, conversion: 0, font: 'sans-serif', bold: false, italic: false,
  color: '#ffffff', background: '#00000000', border: '#000000', borderSize: 1, shadow: '#000000', shadowSize: 0,
})
export interface PlaybackTuning {
  aspect: string
  crop: string
  zoom: number
  rotation: number
  hardwareDecode: boolean
  deinterlace: boolean
  toneMapping: boolean
  filters: Record<VideoFilter, number>
  audioDelay: number
  equalizer: number[]
  subtitleDelay: number
  subtitlePosition: number
  secondarySubtitleDelay: number
  secondarySubtitlePosition: number
  subtitleScale: number
  pgsAspect: boolean
  customSubtitle: boolean
  subtitles: [SubtitleStyle, SubtitleStyle]
}
export const defaultTuning = (): PlaybackTuning => ({
  aspect: 'no', crop: 'no', zoom: 1, rotation: 0, hardwareDecode: true, deinterlace: false, toneMapping: true,
  filters: { brightness: 0, contrast: 0, saturation: 0, gamma: 0, hue: 0 },
  audioDelay: 0, equalizer: equalizerFrequencies.map(() => 0),
  subtitleDelay: 0, subtitlePosition: 100, secondarySubtitleDelay: 0, secondarySubtitlePosition: 0,
  subtitleScale: 100, pgsAspect: true, customSubtitle: false,
  subtitles: [defaultSubtitleStyle(), defaultSubtitleStyle()],
})
export interface PlaybackPanelRequest {
  kind: 'speed' | 'videoTrack' | 'crop' | 'rotation' | 'hardwareDecode' | 'deinterlace' | 'toneMapping' | 'equalizer' | 'subtitleScale' | 'subtitlePosition' | 'subtitleVisibility' | 'pgsAspect'
  value: string | number | boolean | number[] | [boolean, boolean]
}
