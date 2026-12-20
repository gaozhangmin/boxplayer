import { generalPreferences } from './electron/seriesVersionPreferences'

export type BrowseLayout = 'grid' | 'list'

export interface SavedBrowseSort {
  sort: string
  descending: boolean
}

export interface ServerBrowseRouteScope {
  kind: string
  category?: string
  id?: string
  libraryId?: string
  facet?: string
  value?: string
  personId?: string
  seriesId?: string
}

const LAYOUT_PREFIX = 'boxplayer:browse-layout:'
const FILTER_PREFIX = 'boxplayer:browse-filter:'
const SORT_PREFIX = 'boxplayer:browse-sort:'

function readStorage(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  } catch { /* Ignore unavailable storage. */ }
}

export function normalizeBrowseLayout(value: unknown): BrowseLayout {
  return value === 'list' ? 'list' : 'grid'
}

export function defaultBrowseLayout(): BrowseLayout {
  return normalizeBrowseLayout(generalPreferences.defaultLayout)
}

export function libraryBrowseScope(route: string): string {
  return 'library:' + (route || 'library')
}

export function serverBrowseScope(accountId: string, route: ServerBrowseRouteScope): string {
  return JSON.stringify([
    'server',
    accountId,
    route.kind,
    route.category || '',
    route.id || route.libraryId || '',
    route.facet || '',
    route.value || '',
    route.personId || '',
    route.seriesId || '',
  ])
}

export function readScopeLayout(scope: string): BrowseLayout {
  if (!generalPreferences.rememberLayout) return defaultBrowseLayout()
  const saved = readStorage(LAYOUT_PREFIX + scope)
  return saved === 'grid' || saved === 'list' ? saved : defaultBrowseLayout()
}

export function writeScopeLayout(scope: string, layout: BrowseLayout): void {
  if (!generalPreferences.rememberLayout) return
  writeStorage(LAYOUT_PREFIX + scope, normalizeBrowseLayout(layout))
}

export function readScopeSort<T extends SavedBrowseSort>(scope: string): T | undefined
export function readScopeSort<T extends SavedBrowseSort>(scope: string, fallback: T): T
export function readScopeSort<T extends SavedBrowseSort>(scope: string, fallback?: T): T | undefined {
  if (!generalPreferences.rememberSort) return fallback
  const raw = readStorage(SORT_PREFIX + scope)
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw) as Partial<SavedBrowseSort> | null
    if (parsed && typeof parsed.sort === 'string' && parsed.sort && typeof parsed.descending === 'boolean') {
      return { sort: parsed.sort, descending: parsed.descending } as T
    }
  } catch { /* Ignore malformed saved sort. */ }
  return fallback
}

export function writeScopeSort(scope: string, value: SavedBrowseSort): void {
  if (!generalPreferences.rememberSort) return
  writeStorage(SORT_PREFIX + scope, JSON.stringify({ sort: value.sort, descending: Boolean(value.descending) }))
}

export function readScopeFilter<T extends Record<string, unknown>>(
  scope: string,
  normalize: (raw: Record<string, unknown>) => T,
): T {
  if (!generalPreferences.rememberFilter) return normalize({})
  const raw = readStorage(FILTER_PREFIX + scope)
  if (!raw) return normalize({})
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return normalize(parsed as Record<string, unknown>)
    }
  } catch { /* Ignore malformed saved filter. */ }
  return normalize({})
}

export function writeScopeFilter(scope: string, value: Record<string, unknown>): void {
  if (!generalPreferences.rememberFilter) return
  writeStorage(FILTER_PREFIX + scope, JSON.stringify(value))
}

export function isBrowsePreferenceStorageKey(key: string | null): boolean {
  return key === null
    || key === 'general.defaultLayout'
    || key === 'general.rememberLayout'
    || key === 'general.rememberFilter'
    || key === 'general.rememberSort'
    || key.startsWith(LAYOUT_PREFIX)
    || key.startsWith(FILTER_PREFIX)
    || key.startsWith(SORT_PREFIX)
}
