export interface ExternalRatings {
  imdb?: number
  trakt?: number
  rottenTomatoesCritic?: number
  rottenTomatoesAudience?: number
}

const RATINGS_ENDPOINT = 'https://api.boxplayer.cc/api/ratings'
const FAILURE_COOLDOWN_MS = 60_000

const ratingsCache = new Map<string, ExternalRatings>()
const failureCooldown = new Map<string, number>()

function validTenScale(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 10) return undefined
  return Math.round(value * 10) / 10
}

function validPercent(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 100) return undefined
  return Math.round(value)
}

export function parseExternalRatingsPayload(payload: unknown): ExternalRatings {
  if (!payload || typeof payload !== 'object') return {}
  const record = payload as Record<string, unknown>
  return {
    imdb: validTenScale(record.imdb),
    trakt: validTenScale(record.trakt),
    rottenTomatoesCritic: validPercent(record.rottenTomatoesCritic),
    rottenTomatoesAudience: validPercent(record.rottenTomatoesAudience),
  }
}

export async function fetchExternalRatings(
  params: { imdbId?: string; tmdbId?: number; isMovie: boolean },
  signal?: AbortSignal,
): Promise<ExternalRatings> {
  const imdbId = params.imdbId?.trim() || undefined
  const tmdbId = Number.isSafeInteger(params.tmdbId) && (params.tmdbId ?? 0) > 0 ? params.tmdbId : undefined
  if (!imdbId && !tmdbId) return {}

  const type = params.isMovie ? 'movie' : 'show'
  const cacheKey = `${type}:${imdbId ?? `tmdb-${tmdbId}`}`
  const cached = ratingsCache.get(cacheKey)
  if (cached) return cached

  const lastFailure = failureCooldown.get(cacheKey)
  if (lastFailure && Date.now() - lastFailure < FAILURE_COOLDOWN_MS) return {}

  if (typeof fetch !== 'function') return {}

  try {
    const query = new URLSearchParams({ type })
    if (imdbId) query.set('imdbId', imdbId)
    if (tmdbId) query.set('tmdbId', String(tmdbId))
    const response = await fetch(`${RATINGS_ENDPOINT}?${query.toString()}`, {
      signal,
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) {
      failureCooldown.set(cacheKey, Date.now())
      return {}
    }
    const parsed = parseExternalRatingsPayload(await response.json())
    ratingsCache.set(cacheKey, parsed)
    return parsed
  } catch {
    if (!signal?.aborted) failureCooldown.set(cacheKey, Date.now())
    return {}
  }
}

export function clearExternalRatingsCache() {
  ratingsCache.clear()
  failureCooldown.clear()
}
