import type { CastMember, Credits, MediaLibraryItem } from '@/features/files/electron/mediaTypes'
import { tmdbImageUrl } from '@/features/files/adapters/tmdb'
import type { PersonProfile } from '@/features/servers/personMetadata'
import type { ServerItem } from '@/features/servers/workspace'
import { cachedArtwork } from './artworkCache'
import type { VideoItem } from './catalog'
import { videoGroups } from './presentation'

export function catalogPerson(member: CastMember): PersonProfile {
  const tmdbId = Number(member.id)
  return {
    id: String(member.id || member.name), name: member.name,
    tmdbId: Number.isSafeInteger(tmdbId) && tmdbId > 0 ? tmdbId : undefined,
    imagePath: cachedArtwork(tmdbImageUrl(member.profile_path)),
  }
}

function credited(metadata: MediaLibraryItem & { cast?: CastMember[] }, person: PersonProfile) {
  const matches = (member: CastMember) => person.tmdbId
    ? Number(member.id) === person.tmdbId
    : member.name === person.name
  const inCredits = (credits?: Credits) => credits?.cast?.some(matches) || credits?.crew?.some(matches)
  return inCredits(metadata.credits) || metadata.cast?.some(matches) || metadata.seasons?.some(season =>
    inCredits(season.credits) || season.episodes?.some(episode => episode.crew?.some(matches)))
}

export function catalogPersonWorks(items: VideoItem[], person: PersonProfile): ServerItem[] {
  const members = items.filter(item => item.originalMetadata && credited(item.originalMetadata, person))
  return videoGroups(members).map(({ item }) => ({
    id: item.id, tmdbId: item.tmdbId, name: (item.type === 'tv' && item.seriesName) || item.name, kind: item.type === 'tv' ? 'series' : item.type,
    imagePath: cachedArtwork(item.poster), rating: item.rating, year: item.year, watched: !!item.watched,
    genres: item.genres, studios: [], overview: item.overview || '', isDirectory: item.type === 'tv', size: item.size, playable: true,
  }))
}
