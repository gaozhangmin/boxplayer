import { describe, expect, it } from 'vitest'
import { buildHygieneDiffPlan } from '@/features/netdisk-agent/recipes/hygieneRecipe'
import type { NormalizedListingItem } from '@/features/netdisk-agent/tools/readTools'

const item = (fileId: string, extra: Partial<NormalizedListingItem> = {}): NormalizedListingItem => ({
  sourceId: 'local-source', providerId: 'local', driveId: 'local-source', fileId,
  parentId: '', name: fileId, isDir: false, size: 4, modified: null,
  handleId: `hdl_${fileId}`, contentHash: null, ...extra,
})
const input = { runId: 'run-hygiene', sourceId: 'local-source', providerId: 'local', folderId: '' }
const hash = 'a'.repeat(64)

describe('bounded hygiene digest planning', () => {
  it('binds duplicate trash to both scoped handles and fresh SHA-256, keeping L3 unchecked', () => {
    const keep = item('keep.txt', { modified: 2 })
    const duplicate = item('duplicate.txt', { modified: 1 })
    const empty = item('empty-check', { isDir: true, size: 0 })
    const report = buildHygieneDiffPlan({ ...input, items: [keep, duplicate, empty],
      childCountsByDirId: { 'empty-check': 0 },
      hashResults: [keep, duplicate].map(i => ({ handleId: i.handleId!, sha256: hash, unknownReason: null })),
    })
    expect(report.duplicateCheckComplete).toBe(true)
    expect(report.duplicateGroups).toHaveLength(1)
    expect(report.emptyDirs).toHaveLength(1)
    expect(report.actions).toHaveLength(2)
    expect(report.actions.every(a => a.permissionLevel === 'L3' && !a.selectedByUser)).toBe(true)
    expect(JSON.parse(report.actions[0]!.paramsJson)).toMatchObject({
      contentSha256: hash, keptHandleId: keep.handleId, reason: 'exact_hash_duplicate',
    })
    expect(report.actions[0]!.sourceHandleId).toBe(duplicate.handleId)
  })

  it('reports absent, failed and malformed digests as unknown instead of zero duplicates', () => {
    const files = [item('missing'), item('failed'), item('malformed')]
    const report = buildHygieneDiffPlan({ ...input, items: files, hashResults: [
      { handleId: files[1]!.handleId!, sha256: null, unknownReason: 'AGENT_HASH_LIMIT' },
      { handleId: files[2]!.handleId!, sha256: 'cached-provider-hash', unknownReason: null },
    ] })
    expect(report.duplicateCheckComplete).toBe(false)
    expect(report.unverifiedFiles).toHaveLength(3)
    expect(report.summary).toContain('重复检测未完成')
    expect(report.markdownReport).toContain('不能据此判定无重复')
    expect(report.actions).toEqual([])
  })

  it('does not trust identical listing hashes or apply local results to remote files', () => {
    const files = [item('a', { contentHash: hash }), item('b', { contentHash: hash })]
    for (const providerId of ['local', '115']) {
      const report = buildHygieneDiffPlan({ ...input, providerId, items: files.map(i => ({ ...i, providerId })) })
      expect(report.unverifiedFiles).toHaveLength(2)
      expect(report.actions).toEqual([])
    }
    const remote = buildHygieneDiffPlan({ ...input, providerId: '115', items: files,
      hashResults: files.map(i => ({ handleId: i.handleId!, sha256: hash, unknownReason: null })),
    })
    expect(remote.actions).toEqual([])
    expect(remote.duplicateCheckComplete).toBe(false)
  })

  it('accepts fresh Quark hashes with current scoped handles, keeping duplicate trash unchecked', () => {
    const files = [item('keep', { sourceId: 'quark-source', providerId: 'quark', modified: 2 }), item('dup', { sourceId: 'quark-source', providerId: 'quark', modified: 1 })]
    const report = buildHygieneDiffPlan({ ...input, sourceId: 'quark-source', providerId: 'quark', items: files,
      hashResults: files.map(i => ({ handleId: i.handleId!, sha256: hash, unknownReason: null })),
    })
    expect(report.duplicateCheckComplete).toBe(true)
    expect(report.duplicateGroups).toHaveLength(1)
    expect(report.actions).toHaveLength(1)
    expect(report.actions[0]).toMatchObject({ kind: 'trash', permissionLevel: 'L3', selectedByUser: false, sourceHandleId: files[1]!.handleId })
    expect(JSON.parse(report.actions[0]!.paramsJson)).toMatchObject({ contentSha256: hash, keptHandleId: files[0]!.handleId })
  })

  it('rejects wrong-source or unknown remote hashes even when listing hashes claim equality', () => {
    const files = [item('a', { providerId: 'quark', contentHash: hash }), item('b', { providerId: 'quark', sourceId: 'another-source', contentHash: hash })]
    const report = buildHygieneDiffPlan({ ...input, providerId: 'quark', items: files,
      hashResults: [{ handleId: files[0]!.handleId!, sha256: null, unknownReason: 'AGENT_HASH_UNAVAILABLE' }, { handleId: files[1]!.handleId!, sha256: hash, unknownReason: null }],
    })
    expect(report.unverifiedFiles).toHaveLength(2)
    expect(report.duplicateCheckComplete).toBe(false)
    expect(report.actions).toEqual([])
  })
})
