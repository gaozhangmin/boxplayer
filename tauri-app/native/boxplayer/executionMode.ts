import type { Database } from 'bun:sqlite'
import type { TrackedSeasonState, WorkflowRepository, WorkflowRunReservationResult } from './upstream/repository'

export type ScoutExecutionMode = 'download' | 'track' | 'reserve'
type StoredMode = ScoutExecutionMode | 'legacy'
interface ExecutionPolicy { version: 1; mode: StoredMode; initialRunId: string; executionRunId: string | null }
const EVENT = 'boxplayer_execution_mode'
const PREFIX = 'boxplayer_execution_mode:'
type Scope = Pick<TrackedSeasonState, 'accountId' | 'connectedStorageId' | 'title' | 'season'>
export function executionModeKey(state: Scope, seasonNumber = state.season.seasonNumber): string {
  return PREFIX + JSON.stringify([state.accountId, state.connectedStorageId ?? '', state.title.type, state.title.id, seasonNumber])
}
export function validateExecutionMode(mode: unknown, mediaType: string): asserts mode is ScoutExecutionMode | undefined {
  if (mode !== undefined && mode !== 'download' && mode !== 'track' && mode !== 'reserve') throw new Error('无效的 MediaScout 执行模式')
  if (mode === 'reserve' && mediaType !== 'movie') throw new Error('预定模式仅适用于电影')
}
function parsePolicy(raw: string): ExecutionPolicy {
  let value: ExecutionPolicy
  try { value = JSON.parse(raw) as ExecutionPolicy } catch { throw new Error('MediaScout 执行模式记录损坏，已停止巡检') }
  if (!value || value.version !== 1 || !['download', 'track', 'reserve', 'legacy'].includes(value.mode) || typeof value.initialRunId !== 'string' || !value.initialRunId || (value.executionRunId !== null && (typeof value.executionRunId !== 'string' || !value.executionRunId))) throw new Error('MediaScout 执行模式记录损坏，已停止巡检')
  return value
}
export async function readExecutionPolicy(repository: WorkflowRepository, state: Scope): Promise<ExecutionPolicy | null> {
  const raw = await repository.getSetting(executionModeKey(state))
  return raw === null ? null : parsePolicy(raw)
}

/** Stamp only the creation reservation. The native SQLite adapter commits its policy
 * in that SAME transaction: no queued work can exist without its intended mode. */
export function withCreationMode<T extends WorkflowRepository>(repository: T, mode: ScoutExecutionMode | undefined, seasonNumbers: number[] = []): T {
  return new Proxy(repository, {
    get(target, property) {
      if (property === 'reserveWorkflowRun') return (input: Parameters<WorkflowRepository['reserveWorkflowRun']>[0]) => target.reserveWorkflowRun({
        ...input,
        workflowRun: { ...input.workflowRun, auditEvents: [...input.workflowRun.auditEvents, {
          type: EVENT, message: 'Host acquisition execution policy',
          data: { version: 1, mode: mode ?? 'legacy', seasonNumbers }
        }] }
      })
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

/** Called inside the adapter's synchronous reservation transaction, before commit.
 * Rejected/duplicate reservations never write policy. Upstream remains unchanged. */
export function persistReservedExecutionMode(db: Database, result: unknown): void {
  const reservation = result as WorkflowRunReservationResult | undefined
  if (!reservation || reservation.status !== 'reserved') return
  const snapshot = reservation.snapshot
  const event = snapshot.workflowRun.auditEvents.find(item => item.type === EVENT)
  const write = (key: string, policy: ExecutionPolicy) => db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(policy))
  if (event) {
    const data = event.data as { version: number; mode: StoredMode; seasonNumbers: number[] }
    const policy: ExecutionPolicy = { version: 1, mode: data.mode, initialRunId: snapshot.workflowRun.id, executionRunId: snapshot.workflowRun.status === 'reserved' ? null : snapshot.workflowRun.id }
    parsePolicy(JSON.stringify(policy))
    const seasons = data.seasonNumbers.length ? data.seasonNumbers : [snapshot.season.seasonNumber]
    for (const number of seasons) write(executionModeKey(snapshot, number), policy)
  } else if (snapshot.title.type === 'movie' && snapshot.workflowRun.kind === 'movie_init') {
    const key = executionModeKey(snapshot)
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | null
    if (!row) return
    const policy = parsePolicy(row.value)
    // The first post-release patrol consumes a reservation once. Persist this even
    // if the process dies during acquisition; queued retry/recovery still works.
    if (policy.executionRunId === null) write(key, { ...policy, executionRunId: snapshot.workflowRun.id })
  }
}

/** Filter ONLY ordinary patrol discovery. History, dedup, queued retry, recovery
 * and explicit replacement continue to use the full, unmodified repository. */
export function withPatrolExecutionModes<T extends WorkflowRepository>(repository: T): T {
  return new Proxy(repository, {
    get(target, property) {
      if (property === 'listAllTrackedSeasonStates') return async () => {
        const states = await target.listAllTrackedSeasonStates()
        const permitted = await Promise.all(states.map(async state => {
          const policy = await readExecutionPolicy(target, state)
          return !policy || policy.mode === 'legacy' || policy.mode === 'track' || (state.title.type === 'movie' && policy.executionRunId === null)
        }))
        return states.filter((_state, index) => permitted[index])
      }
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}
