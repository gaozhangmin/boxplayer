import { expect, it } from 'vitest'
import { publicSearchGroups } from '@/features/netdisk-agent/tools/publicSearchSummary'
it('retains availability of a ninth source and includes the current source in bounded examples', () => {
  const merged = Object.fromEntries([...Array.from({ length: 8 }, (_, i) => ['source-' + i, ['link-' + i]]), ['guangya', ['cloud-link']]])
  const result = publicSearchGroups(merged, 'guangya')
  expect(result.sourceCounts).toHaveLength(9)
  expect(result.sourceCounts.find(row => row.driveType === 'guangya')?.count).toBe(1)
  expect(result.sampleGroups[0]).toEqual(['guangya', ['cloud-link']])
  expect(result.sampleGroups).toHaveLength(8)
  expect(result.sampleTruncated).toBe(true)
})
it('maps the 123 native provider name and does not invent missing sources', () => {
  const result = publicSearchGroups({ quark: ['q'], '123': ['c'] }, 'cloud123')
  expect(result.sampleGroups[0]?.[0]).toBe('123')
  expect(result.sampleTruncated).toBe(false)
  expect(publicSearchGroups({}, 'guangya').sourceCounts).toEqual([])
})
