export interface HomeManagementItem {
  id: string
  title: string
  sourceId: string
  sourceTitle?: string
  available: boolean
  child?: boolean
  optIn?: boolean
}

export interface HomeManagementNode {
  id: string
  title: string
  item?: HomeManagementItem
  children?: HomeManagementNode[]
  /** A category remains navigable even before metadata produces child groups. */
  expandable?: boolean
}

export interface HomeManagementGroup {
  id: string
  title: string
  nodes: HomeManagementNode[]
}

export interface UnifiedHomeSettings {
  order: string[]
  hidden: string[]
  titles: Record<string, string>
}

export const defaultHomeSettings = (): UnifiedHomeSettings => ({ order: [], hidden: [], titles: {} })

export const FIXED_HOME_MENU_IDS = ['recent', 'local:unwatched', 'local:daily', 'local:movies', 'local:genres', 'local:tv', 'local:unmatched', 'music', 'books']

export function withFixedHomeMenus(items: HomeManagementItem[]) {
  // A fixed entry and its content row can describe the same destination.
  // Keep one identity for the sidebar, management list and home layout.
  items = [...new Map(items.filter(item => item.id !== 'local:favorites').map(item => [item.id, item])).values()]
  const fixed = new Set(FIXED_HOME_MENU_IDS)
  return [
    ...FIXED_HOME_MENU_IDS.flatMap(id => items.filter(item => item.id === id).map(item => ({ ...item, available: true }))),
    ...items.filter(item => !fixed.has(item.id) && item.sourceId === 'local'),
    ...items.filter(item => !fixed.has(item.id) && item.sourceId !== 'local')
  ]
}

export function orderedHomeItems(items: HomeManagementItem[], settings: UnifiedHomeSettings) {
  const rank = new Map(settings.order.map((id, index) => [id, index]))
  return [...items].sort((a, b) => {
    const savedOrder = (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    return savedOrder || Number(b.id === 'sources') - Number(a.id === 'sources')
  })
}

export function isHomeItemEnabled(item: HomeManagementItem, settings: UnifiedHomeSettings) {
  // A category and a separately added child are independent home entries.
  // New children remain opt-in; hiding their parent must not disable them.
  return !settings.hidden.includes(item.id) && ((!item.optIn && !item.child) || settings.order.includes(item.id))
}

/** Independently placed collections use stable IDs, not only facet :group: IDs. */
export function visibleHomeItems(items: HomeManagementItem[], settings: UnifiedHomeSettings) {
  return orderedHomeItems(items, settings).filter(item => item.available && (!item.child || item.id.includes(':group:') || item.id.startsWith('custom-series:') || item.id.startsWith('catalog:series/')) && isHomeItemEnabled(item, settings))
}

// Home content, sidebar and management share the same persisted/default order.
export function visibleHomeSections(items: HomeManagementItem[], settings: UnifiedHomeSettings) {
  return visibleHomeItems(items, settings)
}

export function mergeHomeOrder(order: string[], items: HomeManagementItem[]) {
  return [...new Set([...order, ...orderedHomeItems(items, defaultHomeSettings()).filter(item => !item.optIn && !item.child).map(item => item.id)])]
}

export function moveHomeItem(settings: UnifiedHomeSettings, visibleIds: string[], id: string, destination: string): UnifiedHomeSettings {
  if (id === destination || !visibleIds.includes(id) || !visibleIds.includes(destination)) return settings
  const reordered = visibleIds.filter(value => value !== id)
  reordered.splice(visibleIds.indexOf(destination), 0, id)
  return { ...settings, order: [...reordered, ...settings.order.filter(value => !visibleIds.includes(value))] }
}

export function homeItemTitle(item: HomeManagementItem, settings: UnifiedHomeSettings) {
  return settings.titles[item.id] || item.title
}

export function homeMenuTitle(item: HomeManagementItem, settings: UnifiedHomeSettings) {
  const title = homeItemTitle(item, settings)
  return item.sourceTitle ? `${title} - ${item.sourceTitle}` : title
}

/** Visibility/order edits do not invalidate Home data. Fetch only a newly enabled remote favorites row. */
export function newlyVisibleServerFavoriteIDs(next: string[], previous: string[]): string[] {
  const existing = new Set(previous)
  return [...new Set(next)].filter(id => id.includes(':server-favorites:') && !existing.has(id))
}

/** Synthetic sections already have localized definitions outside raw media rows. */
export function undiscoveredHomeIDs(order: string[], rowIDs: string[]): string[] {
  const known = new Set(['sources', 'custom-series', 'resume', ...rowIDs])
  return [...new Set(order)].filter(id => !known.has(id) && !id.startsWith('source:'))
}

/** Only rows whose visibility or relative server-local order the user actually changed. */
export interface ServerHomeEdit {
  visibility: { id: string; enabled: boolean }[]
  order: string[][]
  remoteIds: string[]
}

export function serverHomeReorder(items: HomeManagementItem[], before: UnifiedHomeSettings, after: UnifiedHomeSettings): string[][] {
  const sources = new Set(items.filter(item => item.sourceId !== 'local').map(item => item.sourceId))
  return [...sources].flatMap(sourceId => {
    const choices = items.filter(item => item.sourceId === sourceId)
    const previous = visibleHomeItems(choices, before).map(item => item.id)
    const next = visibleHomeItems(choices, after).map(item => item.id)
    return previous.length === next.length && previous.some((id, index) => id !== next[index]) ? [next] : []
  })
}

/** Preserve unavailable saved keys and newly discovered rows outside the explicit edit. */
export function applyServerHomeEdit(current: string[], choices: HomeManagementItem[], edit: ServerHomeEdit): string[] {
  const keys = new Map(choices.map(item => [item.id, item.id.slice(item.sourceId.length + 1)]))
  let next = [...current]
  for (const { id, enabled } of edit.visibility) {
    const key = keys.get(id)
    if (key === undefined) continue
    if (enabled && !next.includes(key)) next.push(key)
    else if (!enabled) next = next.filter(value => value !== key)
  }
  for (const order of edit.order) {
    const selected = [...new Set(order.flatMap(id => {
      const key = keys.get(id)
      return key !== undefined && next.includes(key) ? [key] : []
    }))]
    const selectedKeys = new Set(selected)
    const currentSlots = [...new Set(next.filter(key => selectedKeys.has(key)))]
    const replacement = new Map(currentSlots.map((key, index) => [key, selected[index]!] as const))
    next = next.map(key => replacement.get(key) ?? key)
  }
  return next
}
