type SourceState = { epoch: number; tail: Promise<void> }
const sources = new Map<string, SourceState>()

function stateFor(sourceId: string): SourceState {
  let state = sources.get(sourceId)
  if (!state) { state = { epoch: 0, tail: Promise.resolve() }; sources.set(sourceId, state) }
  return state
}

/** Capture before any asynchronous directory read starts. */
export function beginSourceIndexRead(sourceId: string) {
  const state = stateFor(sourceId), epoch = state.epoch
  return async (write: () => Promise<unknown>): Promise<void> => {
    const pending = state.tail.then(async () => { if (state.epoch === epoch) await write() })
    state.tail = pending.catch(() => {})
    await pending
  }
}

/** Invalidate older reads and order clearing after any already-started commit. */
export async function clearSourceIndexBarrier<T>(sourceId: string, clear: () => Promise<T>): Promise<T> {
  const state = stateFor(sourceId)
  state.epoch++
  const pending = state.tail.then(clear)
  state.tail = pending.then(() => {}, () => {})
  return pending
}
