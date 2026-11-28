// Keep BoxPlayer's existing per-track keys and +/-8s range for saved-user compatibility.
export function readLyricOffset(storage: Pick<Storage, 'getItem'>, key: string): number {
  const raw = storage.getItem(key)
  if (raw === null) return 0
  const value: unknown = JSON.parse(raw)
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 8) throw Error('Invalid lyric calibration')
  return value
}

export function writeLyricOffset(storage: Pick<Storage, 'getItem' | 'setItem'>, key: string, delta: number | 'reset'): number {
  const current = readLyricOffset(storage, key)
  const next = delta === 'reset' ? 0 : Math.max(-8, Math.min(8, Math.round((current + delta) * 10) / 10))
  // Publish to reactive UI only after the write succeeds; never overwrite unreadable data.
  storage.setItem(key, JSON.stringify(next))
  return next
}
