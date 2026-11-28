type SearchRow = Record<string, unknown>

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function checkCode(value: unknown): void {
  if (!object(value) || value.code === undefined || value.code === 0 || value.code === '0') return
  // Do not surface arbitrary upstream messages or response bodies (which may
  // contain request details). A numeric business code is sufficient evidence.
  const code = typeof value.code === 'number' && Number.isFinite(value.code) ? `（code=${value.code}）` : ''
  throw new Error(`TMDB 搜索业务失败${code}`)
}

function rows(value: unknown): SearchRow[] {
  if (!Array.isArray(value) || !value.every(object)) throw new Error('TMDB 搜索响应格式无效')
  return value
}

/** BoxPlayer's split search contract plus the existing paged/array formats. */
export function normalizeTmdbSearchResponse(result: unknown): SearchRow[] {
  checkCode(result)
  const payload = object(result) ? result.data ?? result : result
  checkCode(payload)
  if (Array.isArray(payload)) return rows(payload)
  if (!object(payload)) throw new Error('TMDB 搜索响应格式无效')
  if ('movies' in payload || 'tv' in payload) {
    return [
      ...rows(payload.movies).map(row => ({ ...row, media_type: 'movie' })),
      ...rows(payload.tv).map(row => ({ ...row, media_type: 'tv' })),
    ]
  }
  return rows(payload.results)
}
