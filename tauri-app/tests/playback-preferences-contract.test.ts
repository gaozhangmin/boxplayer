import { expect, it } from 'vitest'
import { defaultPlaybackPreferences, defaultSettings, type Settings, type SettingsPatch } from '@/platform/contracts'

it('keeps original defaults and old settings payloads valid while providing isolated playback defaults', () => {
 const old: Settings = { schemaVersion:1, revision:0, theme:'dark', language:'zh-CN', sidebarCollapsed:false, closeToTray:false, launchAtLogin:false, startHidden:false, serverPlayback:defaultSettings().serverPlayback }
 expect(old.playbackPreferences).toBeUndefined()
 expect(old.metadataLanguage).toBeUndefined()
 expect(defaultSettings().metadataLanguage).toBe('zh-CN')
 expect(defaultPlaybackPreferences()).toEqual({ seekForwardSeconds:5, seekBackwardSeconds:5, resumeOffsetSeconds:0, skipIntroSeconds:0, skipOutroSeconds:0, diskCache:false, useSystemProxy:false, hardwareDecode:true, dolbyPassthrough:false, subtitleFont:'', subtitleSize:55, subtitleColor:'#FFFFFF', subtitlePosition:100, audioDelay:0, subtitleDelay:0, autoHideSeconds:2.5, playbackTitleMode:'Show', compactModeEnabled:true, audioLanguage:'', subtitleLanguage:'', communitySegments:true, introSkipMode:'button', recapSkipMode:'button', outroSkipMode:'button', resumeMode:'auto', plexTextSubtitles:false, aiSubtitleEnabled:false, aiSubtitleTargetLang:'', aiSubtitleMode:'bilingual', aiSubtitleTranslatedOnTop:true, playerEngine:'mpv', customPlayerPath:'' })
 const first=defaultSettings(), second=defaultSettings()
 first.playbackPreferences!.subtitleSize=72
 expect(second.playbackPreferences!.subtitleSize).toBe(55)
 const patch:SettingsPatch={playbackPreferences:{audioDelay:-0.5}}
 expect(patch).toEqual({playbackPreferences:{audioDelay:-0.5}})
 expect(old.closeToTray).toBe(false)
})

it('labels only the encoded output and never infers Atmos from the codec', async () => {
  const { dolbyOutput } = await import('@/features/player/dolbyOutput')
  expect(dolbyOutput('spdif-eac3')).toBe('Dolby Digital Plus')
  expect(dolbyOutput('spdif-truehd')).toBe('Dolby TrueHD')
  for (const format of ['eac3', 'truehd', 's16', 'floatp', null]) expect(dolbyOutput(format)).toBeNull()
})
