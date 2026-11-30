import { invoke, isTauri } from '@tauri-apps/api/core'

const URI_REGEX = /(?:https?|file|content|smb|nfs|ftp):\/\/\S+/gi
const SECRET_REGEX = /(?:bearer\s+|(?:token|cookie|password|secret|authorization)[=:]\s*)\S+/gi

let scanSequence = 0

export function nextScrapeScanId(): string {
  scanSequence += 1
  return `s${scanSequence}`
}

export function safeScrapeValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  const clean = String(value)
    .replace(URI_REGEX, '[redacted]')
    .replace(SECRET_REGEX, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
  return clean.length > 100 ? clean.slice(0, 100) : clean
}

export function safeScrapeName(pathOrName: unknown): string {
  if (!pathOrName) return ''
  let normalized = String(pathOrName).trim()
  while (normalized.length > 1 && (normalized.endsWith('/') || normalized.endsWith('\\'))) {
    normalized = normalized.slice(0, -1)
  }
  const idx = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  const base = idx >= 0 && idx + 1 < normalized.length ? normalized.slice(idx + 1) : normalized
  return safeScrapeValue(base)
}

export function scrapeArtworkKind(url: unknown): string {
  if (!url) return 'none'
  const text = String(url).trim()
  if (!text) return 'none'
  if (text.startsWith('mscache://') || text.startsWith('file://') || text.startsWith('/')) return 'local'
  if (text.includes('/image/')) return 'tmdb'
  if (text.startsWith('http://') || text.startsWith('https://')) return 'remote'
  return 'other'
}

export function scrapeErrorKind(error: unknown): string {
  if (!error) return 'none'
  if (typeof error === 'object') {
    const err = error as Record<string, any>
    const code = typeof err.code === 'string' && err.code ? safeScrapeValue(err.code) : ''
    const name = typeof err.name === 'string' && err.name ? err.name : 'Error'
    const status = typeof err.status === 'number' ? err.status : undefined
    const parts: string[] = []
    if (code) parts.push(`code=${code}`)
    if (status) parts.push(`http=${status}`)
    if (typeof err.retryable === 'boolean') parts.push(`retryable=${err.retryable}`)
    return parts.length ? `${name}(${parts.join(',')})` : name
  }
  return 'Error'
}

export function logScrapeEvent(
  event: string,
  fields: Record<string, string | number | boolean | undefined | null> = {},
  options: { level?: 'info' | 'warn' } = {}
): void {
  const parts = [event]
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    parts.push(`${key}=${value}`)
  }
  const payload = parts.join(' ')
  const line = `[VideoScrape] ${payload}`
  if (options.level === 'warn') console.warn(line)
  else console.info(line)
  try {
    if (isTauri()) {
      void invoke('catalog_scrape_log', {
        level: options.level || 'info',
        message: payload
      }).catch(() => {})
    }
  } catch {}
}
