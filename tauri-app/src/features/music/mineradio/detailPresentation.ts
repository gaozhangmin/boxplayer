import type { IPageMusicTrack } from '@/features/media/electron/store/appstore'
import { t } from '@/features/media/electron/i18n'
import { musicPlaybackSource } from '../playbackSource'
import { musicTrackKey } from '@/features/media/electron/utils/musicPlayerStorage'

export function musicSourceLabel(track: Partial<IPageMusicTrack> | null | undefined, localSourceIds: readonly string[] = []): string {
  const source = track ? musicPlaybackSource(track, localSourceIds) : undefined
  return t(source ? `music.detail.source.${source}` : 'music.unknown')
}

export function collectionSourceLabels(tracks: IPageMusicTrack[], localSourceIds: readonly string[] = []): string[] {
  return [...new Set(tracks.map(track => musicSourceLabel(track, localSourceIds)))]
}

type CatalogTrack = IPageMusicTrack & { disc_number?: number; track_number?: number; cover_url?: string }
export function ownedDetailCollection(library: CatalogTrack[], current: IPageMusicTrack, kind: 'album' | 'artist'): IPageMusicTrack[] {
  if (!musicPlaybackSource(current)) return []
  const matches = library.filter(track => musicPlaybackSource(track) && (kind === 'artist'
    ? !!current.artist && track.artist === current.artist
    : !!current.album && track.album === current.album && (track.artist || '') === (current.artist || '')))
  const key = musicTrackKey(current)
  const index = matches.findIndex(track => musicTrackKey(track) === key)
  if (index >= 0) matches[index] = { ...matches[index], ...current }
  else matches.push(current)
  if (kind === 'album') matches.sort((a,b) => (a.disc_number || 0) - (b.disc_number || 0) || (a.track_number || Number.MAX_SAFE_INTEGER) - (b.track_number || Number.MAX_SAFE_INTEGER))
  return matches.map(track => ({ ...track, thumbnail: track.cover_url || track.thumbnail }))
}
