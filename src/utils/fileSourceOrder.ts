export type FileSourceOverrides = Record<string, { name?: string; cover?: string; order?: number; hiddenOnHome?: boolean }>

export function reorderFileSourceIds(ids: string[], dragged: string, target: string): string[] {
  const from = ids.indexOf(dragged)
  const to = ids.indexOf(target)
  if (from < 0 || to < 0 || from === to) return [...ids]
  const reordered = [...ids]
  reordered.splice(from, 1)
  reordered.splice(to, 0, dragged)
  return reordered
}

export function applyFileSourceOrder(overrides: FileSourceOverrides, ids: string[]): FileSourceOverrides {
  const next = { ...overrides }
  ids.forEach((id, order) => { next[id] = { ...overrides[id], order } })
  return next
}

export function isFavoriteFileSourceKey(key: string): boolean {
  return key.startsWith('folder:') || key.startsWith('server-folder:') || key.startsWith('server-category:')
}

export function compareFileSourceCards(
  a: { key: string; title: string },
  b: { key: string; title: string },
  overrides: FileSourceOverrides,
  descending = false
): number {
  const orderDiff = (overrides[a.key]?.order ?? 9999) - (overrides[b.key]?.order ?? 9999)
  if (orderDiff !== 0) return orderDiff
  const favoriteDiff = Number(isFavoriteFileSourceKey(b.key)) - Number(isFavoriteFileSourceKey(a.key))
  if (favoriteDiff !== 0) return favoriteDiff
  return a.title.localeCompare(b.title) * (descending ? -1 : 1)
}
