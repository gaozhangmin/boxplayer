import { describe, expect, it } from 'vitest'
import { branchPlanIds, messageBranchLeaves, resolveMessageBranch } from '@/features/netdisk-agent/state/messageBranch'

describe('conversation branch selection', () => {
  const nodes = [
    { id: 'root', parentId: null },
    { id: 'a', parentId: 'root' },
    { id: 'b', parentId: 'root' },
    { id: 'a2', parentId: 'a' },
  ]
  it('returns only ancestors of the chosen branch and identifies leaves', () => {
    expect(resolveMessageBranch(nodes, 'a2').map(node => node.id)).toEqual(['root', 'a', 'a2'])
    expect(resolveMessageBranch(nodes, 'b').map(node => node.id)).toEqual(['root', 'b'])
    expect(messageBranchLeaves(nodes).map(node => node.id)).toEqual(['b', 'a2'])
  })
  it('rejects missing parents and cyclic history', () => {
    expect(() => resolveMessageBranch([{ id: 'x', parentId: 'missing' }], 'x')).toThrow('父消息不存在')
    expect(() => resolveMessageBranch([{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }], 'x')).toThrow('循环')
    expect(() => resolveMessageBranch([{ id: 'x', parentId: null }, { id: 'x', parentId: null }], 'x')).toThrow('标识重复')
  })
  it('limits approval plans to references on the chosen path', () => {
    const messages = [
      { id: 'root', parentId: null, parts: [] },
      { id: 'a', parentId: 'root', parts: [{ type: 'plan-preview', planId: 'plan-a' }] },
      { id: 'b', parentId: 'root', parts: [{ type: 'plan-preview', planId: 'plan-b' }] },
    ]
    expect([...branchPlanIds(resolveMessageBranch(messages, 'a'))]).toEqual(['plan-a'])
  })
})
