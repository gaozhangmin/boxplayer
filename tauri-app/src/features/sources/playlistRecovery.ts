/** Read-only recovery for a single captured localStorage DOMString, never for media files.
 * No native calls, URLs, automatic clipboard access, or writes to application storage.
 * Wrap the raw string in JSON before UTF-8 encoding: JSON.stringify escapes isolated UTF-16
 * surrogates rather than TextEncoder replacing them. The backup text contains no cleartext URLs. */
const format = 'boxplayer.saved-m3u-recovery'
const encoding = 'base64-utf8-json-string'
export type RecoveryStatus = 'current' | 'changed' | 'unavailable'
type ReadBackup = { kind: 'ready'; text: string } | { kind: 'changed' | 'unavailable' }
export interface PlaylistRecoveryTicket {
  status(): RecoveryStatus
  build(): ReadBackup
}

function backupText(raw: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify(raw))
  const chunks: string[] = []
  // A multiple of three keeps base64 groups intact at chunk boundaries and avoids
  // passing an entire multi-megabyte string through one spread argument list.
  const step = 3 * 4096
  for (let start = 0; start < bytes.length; start += step) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(start, start + step))))
  }
  return JSON.stringify({ format, version: 1, encoding, data: chunks.join('') })
}

export function recoveryForPlaylistValue(raw: string, reread: () => string | null): PlaylistRecoveryTicket {
  const status = (): RecoveryStatus => {
    try { return reread() === raw ? 'current' : 'changed' } catch { return 'unavailable' }
  }
  return {
    status,
    build() {
      const state = status()
      return state === 'current' ? { kind: 'ready', text: backupText(raw) } : { kind: state }
    },
  }
}

// A text editor may add a BOM, whitespace, or a final newline. Compare the payload
// (canonical base64 for the exact original UTF-16 string), not the envelope whitespace.
export function matchesPlaylistBackup(expectedText: string, selectedText: string): boolean {
  try {
    const expected = JSON.parse(expectedText)
    const file = JSON.parse(selectedText.replace(/^\uFEFF/, ''))
    return file?.format === format && file.version === 1 && file.encoding === encoding && file.data === expected.data
  } catch { return false }
}
