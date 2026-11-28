type ScopeState = { revision: number; readers: number; tail: Promise<void> }
const scopes = new Map<string, ScopeState>()

/** Serialize commits and discard results of reads superseded in this window. */
export function beginIndexSnapshot(scope: string) {
  let state = scopes.get(scope)
  if (!state) { state = { revision: 0, readers: 0, tail: Promise.resolve() }; scopes.set(scope, state) }
  const owner = state, revision = ++owner.revision
  owner.readers++
  let released = false
  return {
    async commit(write: () => Promise<unknown>): Promise<void> {
      const pending = owner.tail.then(async () => { if (owner.revision === revision) await write() })
      owner.tail = pending.catch(() => {})
      await pending
    },
    release() {
      if (released) return
      released = true
      owner.readers--
      if (!owner.readers && scopes.get(scope) === owner) scopes.delete(scope)
    },
  }
}
