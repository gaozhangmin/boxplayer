/** Resolve one persisted conversation path without mixing sibling branches. */
export function resolveMessageBranch<T extends { id: string; parentId: string | null }>(messages: T[], leafId: string): T[] {
  const byId = new Map(messages.map(message => [message.id, message]))
  if (byId.size !== messages.length) throw new Error('会话消息标识重复')
  const visited = new Set<string>()
  const path: T[] = []
  let current: string | null = leafId
  while (current !== null) {
    if (visited.has(current)) throw new Error('会话消息存在循环')
    visited.add(current)
    const message = byId.get(current)
    if (!message) throw new Error('会话分支的父消息不存在')
    path.push(message)
    current = message.parentId
  }
  return path.reverse()
}

export function messageBranchLeaves<T extends { id: string; parentId: string | null }>(messages: T[]): T[] {
  if (new Set(messages.map(message => message.id)).size !== messages.length) throw new Error('会话消息标识重复')
  const parents = new Set(messages.flatMap(message => message.parentId === null ? [] : [message.parentId]))
  return messages.filter(message => !parents.has(message.id))
}

/** Only expose an approval plan referenced by the currently selected message path. */
export function branchPlanIds(messages: Array<{ parts: Array<{ type: string; planId?: string }> }>): Set<string> {
  const ids = new Set<string>()
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === 'plan-preview' && typeof part.planId === 'string' && part.planId) ids.add(part.planId)
    }
  }
  return ids
}
