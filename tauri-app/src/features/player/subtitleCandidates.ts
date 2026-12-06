export interface SubtitleCandidate { fileId: string; title: string }
export interface SubtitleSibling { id: string; name: string; isDirectory: boolean }

export async function listSubtitleFolder<T extends SubtitleSibling>(
 listPage: (cursor?: string) => Promise<{entries: T[]; nextCursor?: string}>,
): Promise<T[]> {
 const rows: T[] = []
 const seen = new Set<string>()
 let cursor: string | undefined
 do {
  const page = await listPage(cursor)
  rows.push(...page.entries)
  cursor = page.nextCursor
  if (cursor) {
   if (seen.has(cursor) || seen.size >= 32) break
   seen.add(cursor)
  }
 } while (cursor)
 return rows
}

export function isSubtitleSibling(row: SubtitleSibling): boolean {
 return !row.isDirectory && /\.(srt|ass|ssa|vtt|sub)$/i.test(row.name)
}

export function matchingSubtitles(name: string, siblings: SubtitleSibling[]): SubtitleCandidate[] {
 const stem = name.replace(/\.[^.]+$/, '').toLowerCase()
 const matches = siblings.filter(row => {
  if (!stem || !isSubtitleSibling(row)) return false
  const candidate = row.name.replace(/\.[^.]+$/, '').toLowerCase()
  return candidate === stem || candidate.startsWith(stem + '.')
 })
 return matches.slice(0, 32).map(row => ({fileId: row.id, title: row.name}))
}

export function networkSidecarParent(provider: string, fileId: string): string | undefined {
 if (provider === 'webdav') {
  try {
   const url = new URL(fileId)
   if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname.endsWith('/')) return
   url.pathname = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1)
   return url.href
  } catch { return }
 }
 const native = ['smb', 'nfs', 'ftp'].includes(provider)
 if (!native && provider !== 'alist') return
 if (native ? !fileId.startsWith('network:/') : !fileId.startsWith('/')) return
 const path = native ? fileId.slice('network:'.length) : fileId
 if (path.endsWith('/') || path.split('/').some(segment => segment === '.' || segment === '..') || /[\\\u0000-\u001f]/.test(path)) return
 const parent = path.slice(0, path.lastIndexOf('/')) || '/'
 return native ? 'network:' + parent : parent
}
