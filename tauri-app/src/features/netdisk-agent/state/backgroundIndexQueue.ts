export interface IndexRoot { key: string; sourceId: string; path: string; identity: string }
type Job = { root: IndexRoot; path: string }
type Scan = (job: Job, signal: AbortSignal, validate: () => void) => Promise<string[]>

/** One directory at a time; only descend into children returned by that directory. */
export function createBackgroundIndexQueue(scan: Scan, delayMs = 2000, intervalMs = 60 * 60 * 1000) {
  let roots: IndexRoot[] = [], jobs: Job[] = [], timer: ReturnType<typeof setTimeout> | undefined
  let active: { sourceId: string; abort: AbortController; done: Promise<void> } | undefined
  let stopped = false, generation = 0, lastRoot: string | undefined
  const paused = new Set<string>(), visited = new Set<string>()
  const nextCycle = new Map<string, number>()
  const schedule = (delay: number) => { if (!stopped && !timer) timer = setTimeout(() => { timer = undefined; void step() }, delay) }
  function rebuild() {
    visited.clear()
    nextCycle.clear()
    lastRoot = undefined
    jobs = roots.filter(root => !paused.has(root.sourceId)).map(root => ({ root, path: root.path }))
  }
  async function step() {
    if (stopped || active) return
    // Each favorite starts its next cycle independently of other trees.
    for (const root of roots) {
      if (paused.has(root.sourceId) || !nextCycle.has(root.key) || nextCycle.get(root.key)! > Date.now()) continue
      nextCycle.delete(root.key)
      for (const key of visited) if (JSON.parse(key)[0] === root.key) visited.delete(key)
      jobs.push({ root, path: root.path })
    }
    // Rotate among favorites so one wide tree cannot delay all other roots.
    const alternative = jobs.findIndex(item => item.root.key !== lastRoot)
    const job = jobs.splice(alternative < 0 ? 0 : alternative, 1)[0]
    if (!job) {
      const due = [...nextCycle.values()]
      if (due.length) schedule(Math.max(0, Math.min(...due) - Date.now()))
      return
    }
    lastRoot = job.root.key
    const visit = JSON.stringify([job.root.key, job.path])
    if (visited.has(visit)) { schedule(0); return }
    visited.add(visit)
    const epoch = generation, abort = new AbortController()
    const validate = () => {
      if (stopped || abort.signal.aborted || epoch !== generation || paused.has(job.root.sourceId) || !roots.some(root => root.key === job.root.key && root.identity === job.root.identity && root.path === job.root.path)) throw new DOMException('索引范围已变化', 'AbortError')
    }
    const done = (async () => {
      try {
        validate()
        const children = await scan(job, abort.signal, validate)
        validate()
        for (const path of children) {
          if (path && !visited.has(JSON.stringify([job.root.key, path])) && !jobs.some(item => item.root.key === job.root.key && item.path === path)) jobs.push({ root: job.root, path })
        }
      } catch { /* Keep the previous snapshot; retry on the next cycle. */ }
    })()
    active = { sourceId: job.root.sourceId, abort, done }
    try { await done } finally {
      if (active?.done === done) active = undefined
      if (!stopped) {
        if (epoch === generation && !paused.has(job.root.sourceId) && !jobs.some(item => item.root.key === job.root.key)) nextCycle.set(job.root.key, Date.now() + intervalMs)
        schedule(delayMs)
      }
    }
  }
  return {
    setRoots(next: IndexRoot[]) {
      const changed = JSON.stringify(roots) !== JSON.stringify(next)
      if (!changed) return
      roots = next.map(root => ({ ...root }))
      generation++; active?.abort.abort(); if (timer) clearTimeout(timer); timer = undefined
      rebuild(); schedule(delayMs)
    },
    async pauseSource(sourceId: string) {
      paused.add(sourceId); jobs = jobs.filter(job => job.root.sourceId !== sourceId)
      if (active?.sourceId === sourceId) { generation++; const pending = active; pending.abort.abort(); await pending.done }
    },
    stop() { stopped = true; generation++; active?.abort.abort(); if (timer) clearTimeout(timer); timer = undefined; jobs = [] },
  }
}
