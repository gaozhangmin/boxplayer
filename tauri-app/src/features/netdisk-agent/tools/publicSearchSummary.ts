/** Keep complete source availability even when link examples are bounded. */
export function publicSearchGroups<T>(merged: Record<string, T[]>, preferredType?: string | null) {
  const groups = Object.entries(merged)
  const preferred = preferredType === 'cloud123' ? '123' : preferredType
  const sampleGroups = [...groups].sort(([left], [right]) => Number(right === preferred) - Number(left === preferred)).slice(0, 8)
  return {
    sourceCounts: groups.map(([driveType, links]) => ({ driveType, count: links.length })),
    sampleGroups,
    sampleTruncated: sampleGroups.length < groups.length,
  }
}
