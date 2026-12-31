/**
 * Restore the original order of surviving tracks, matching duplicate keys FIFO
 * in the current queue. Newly added/unmatched tracks stay in their current order.
 * Keep the actual current-track objects so refreshed metadata is never replaced.
 * Each current index is visited a bounded number of times (no shift/splice loop).
 */
export function restoreQueueOrder<T>(
  original: readonly T[],
  current: readonly T[],
  keyOf: (track: T) => string
): T[] {
  const buckets = new Map<string, { indices: number[]; next: number }>()
  const consumed = new Uint8Array(current.length)
  const restored: T[] = []

  for (let i = 0; i < current.length; i++) {
    const key = keyOf(current[i])
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { indices: [], next: 0 }
      buckets.set(key, bucket)
    }
    bucket.indices.push(i)
  }
  for (const track of original) {
    const bucket = buckets.get(keyOf(track))
    if (!bucket || bucket.next >= bucket.indices.length) continue
    const index = bucket.indices[bucket.next++]
    consumed[index] = 1
    restored.push(current[index])
  }
  for (let i = 0; i < current.length; i++) {
    if (!consumed[i]) restored.push(current[i])
  }
  return restored
}
