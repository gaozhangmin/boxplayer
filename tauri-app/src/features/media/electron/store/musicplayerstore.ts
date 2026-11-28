import {musicPlaybackSource, selectedMusicTrackIndex} from '@/features/music/playbackSource'
import {t} from '../i18n'
import { defineStore } from 'pinia'
import { IPageMusic, IPageMusicTrack } from './appstore'

export interface MusicPlayerState {
  lyricPresentation?:'standard'|'flowing'
  nextQueued?: {index:number;key:string;title:string;artist:string;coverUrl:string}
  queueCount?: number
  lyricOffset?: number
  lyricTimingError?: string
  fadeInMs?: number
  fadeOutMs?: number
  trackKey?: string
  showLyrics?: boolean
  showFxPanel?: boolean
  autoHideControls?: boolean
  immersive?: boolean
  title: string
  artist: string
  album: string
  coverUrl: string
  isPlaying: boolean
  isLoading: boolean
  currentTime: number
  duration: number
  progressPercent: number
  hasTrack: boolean
  volume: number
  mode: 'list' | 'loop-list' | 'loop-one' | 'shuffle'
}

export type MusicPlayerCommand = 'lyric-presentation' | 'play-queued' | 'lyric-offset' | 'reset-lyric-offset' | 'fade-in' | 'fade-out' | 'mute' | 'toggle' | 'prev' | 'next' | 'seek' | 'volume' | 'mode' | 'queue' | 'visual' | 'lyrics' | 'immersive' | 'auto-hide'

export default defineStore('musicplayer', {
  state: () => ({
    panelVisible: false,
    commandSeq: 0,
    commandValue: 0,
    commandTrackKey: '',
    command: '' as MusicPlayerCommand | '',
    loadSeq: 0,
    pendingLoad: null as IPageMusic | null,
    nextSeq: 0,
    pendingNext: [] as IPageMusicTrack[],
    state: {
      title: '',
      artist: '',
      album: '',
      coverUrl: '',
      isPlaying: false,
      isLoading: false,
      currentTime: 0,
      duration: 0,
      progressPercent: 0,
      hasTrack: false,
      volume: 1,
      mode: 'loop-list'
    } as MusicPlayerState
  }),
  actions: {
    updateState(state: MusicPlayerState) {
      this.state = state
    },
    sendCommand(command: MusicPlayerCommand, value = 0, trackKey = '') {
      this.command = command
      this.commandValue = value
      this.commandTrackKey = trackKey
      this.commandSeq += 1
    },
    playQueuedTrack(index:number,key:string){this.sendCommand('play-queued',index,key)},
    loadMusic(pageMusic: IPageMusic) {
      if (!pageMusic.playlist?.length ||
          pageMusic.playlist.some(track => !musicPlaybackSource(track)) ||
          selectedMusicTrackIndex(pageMusic, pageMusic.playlist) < 0) {
        throw new Error(t('music.ownSourcesOnly'))
      }
      this.pendingLoad = pageMusic
      this.loadSeq += 1
    },
    /** Insert tracks right after the current one in the active queue ("Play Next"). */
    queueNext(tracks: IPageMusicTrack[]) {
      if (tracks.some(track=>!musicPlaybackSource(track))) throw new Error(t('music.ownSourcesOnly'))
      this.pendingNext = tracks.slice()
      this.nextSeq += 1
    },
    togglePanel() {
      this.panelVisible = !this.panelVisible
    },
    showPanel() {
      this.panelVisible = true
    },
    hidePanel() {
      this.panelVisible = false
    }
  }
})
