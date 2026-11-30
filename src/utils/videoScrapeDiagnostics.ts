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
  if (text.startsWith('file://') || text.startsWith('/')) return 'local'
  if (text.includes('/image/')) return 'tmdb'
  if (text.startsWith('http://') || text.startsWith('https://')) return 'remote'
  return 'other'
}

export function scrapeErrorKind(error: unknown): string {
  if (!error) return 'none'
  if (typeof error === 'object') {
    const err = error as Record<string, any>
    const name = typeof err.name === 'string' && err.name ? err.name : 'Error'
    const msg = typeof err.message === 'string' ? err.message : ''
    const statusMatch = msg.match(/\b(?:TMDB fetch failed:|HTTP)\s*(\d{3})\b/i)
    const status = typeof err.status === 'number' ? err.status : statusMatch ? Number(statusMatch[1]) : undefined
    const details: string[] = []
    if (status) details.push(`http=${status}`)
    if (typeof err.outcome === 'string' && err.outcome) details.push(`outcome=${safeScrapeValue(err.outcome)}`)
    if (typeof err.retryable === 'boolean') details.push(`retryable=${err.retryable}`)
    if (msg.includes('timed out')) details.push('timeout=true')
    return details.length ? `${name}(${details.join(',')})` : name
  }
  return 'Error'
}

export function logScrapeEvent(
  event: string,
  fields: Record<string, string | number | boolean | undefined | null> = {},
  options: { level?: 'info' | 'warn'; persist?: boolean } = {}
): void {
  const parts = ['[VideoScrape]', event]
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    parts.push(`${key}=${value}`)
  }
  const line = parts.join(' ')
  if (options.level === 'warn') console.warn(line)
  else console.info(line)
  if (options.persist) {
    void import('./debuglog')
      .then(({ default: DebugLog }) => {
        if (options.level === 'warn') DebugLog.mSaveWarning(line)
        else DebugLog.mSaveLog('info', line, undefined)
      })
      .catch(() => {})
  }
}
