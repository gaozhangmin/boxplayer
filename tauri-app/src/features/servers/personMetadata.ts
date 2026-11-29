import { nativeCall } from '@/platform/native'
import type { ServerItem } from './workspace'

export type PersonMetadata = Pick<ServerItem, 'birthday' | 'birthPlace' | 'deathDate'> & { overview?: string }
export type PersonProfile = PersonMetadata & Pick<ServerItem, 'id' | 'name' | 'tmdbId' | 'favorite' | 'imagePath' | 'backdropPath'>
interface Credit { id: number; name?: string; original_name?: string }
interface PersonResult {
  code: number
  data?: { id: number; birthday?: string; place_of_birth?: string; deathday?: string; biography?: string }
}
function catalog<T>(kind: string, id: number, language?: string) {
  return nativeCall<T>('catalog_metadata', { kind, tmdbId: String(id), query: '', language })
}
const normalizeName = (name?: string) => (name || '').normalize('NFKC').trim().toLowerCase()

type CreditWork = { kind: string; tmdbId: number }

export function personCreditWorks(items: ServerItem[]): CreditWork[] {
  return items.flatMap(({ kind, tmdbId }) =>
    tmdbId && ['movie', 'series', 'show'].includes(kind) ? [{ kind, tmdbId }] : []
  ).slice(0, 3)
}

async function identifyFromCredits(name: string, works: CreditWork[]) {
  let lastError: unknown
  for (const work of works) {
    let credits: { cast?: Credit[]; crew?: Credit[] }
    try {
      credits = await catalog(work.kind === 'movie' ? 'person-movie-credits' : 'person-tv-credits',
        work.tmdbId, /[a-z]/i.test(name) ? 'en-US' : undefined)
    } catch (error) {
      lastError = error
      continue
    }
    const ids = new Set([...(credits.cast || []), ...(credits.crew || [])]
      .filter(c => Number.isSafeInteger(c.id) && c.id > 0 && [c.name, c.original_name].some(n => normalizeName(n) === name))
      .map(c => c.id))
    if (ids.size === 1) return [...ids][0]
  }
  if (lastError) throw lastError
}

export async function loadPersonMetadata(person: PersonProfile, works: CreditWork[] = []): Promise<PersonMetadata> {
  if (person.birthday && person.birthPlace && person.deathDate && person.overview?.trim()) return {}
  const name = normalizeName(person.name)
  const id = person.tmdbId || (name && await identifyFromCredits(name, works))
  if (!id) return {}
  const result = await catalog<PersonResult>('person', id)
  if (result.code === 404) return {}
  if (result.code !== 0 || result.data?.id !== id) throw new Error('演员资料无效')
  const data = result.data
  let overview = data.biography?.trim()
  if (!overview && !person.overview?.trim()) {
    const english = await catalog<PersonResult>('person', id, 'en-US').catch(() => undefined)
    if (english?.code === 0 && english.data?.id === id) overview = english.data.biography?.trim()
  }
  return { birthday: data.birthday, birthPlace: data.place_of_birth, deathDate: data.deathday, overview }
}
