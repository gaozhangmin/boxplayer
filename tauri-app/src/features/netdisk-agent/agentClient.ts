import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { isNative, nativeCall } from '@/platform/native'
import type {
  AgentActiveSummary,
  AgentHandoffEvent,
  AgentHandoffSeed,
  AgentMessageRecord,
  AgentPreferredMode,
  AgentRecipeRecord,
  AgentRelayJob,
  AgentResourceHandle,
  AgentRunEventPayload,
  AgentRunRecord,
  AgentRunStatus,
  AgentScheduleDueEvent,
  AgentScheduleRecord,
  AgentSessionDetail,
  AgentSessionRecord,
  AgentSubagentKind,
  CreatePlanInput,
  CreateRelayJobInput,
  DirectoryDirtyPayload,
  HandleIssueItem,
  IndexEntryInput,
  IndexSearchQuery,
  IndexSearchResult,
  McpApprovalRequestedEvent,
  McpServerStatus,
  PlanCreateReceipt,
  PlanExecutionReport,
  PlanPreviewActionInput,
  PlanPreviewReceipt,
  SourceIndexStats,
  UpsertRecipeInput,
  UpsertScheduleInput,
} from './types'

function assertNative(action: string): void {
  if (!isNative()) {
    throw new Error(`网盘助手控制面仅在桌面端运行（${action}）`)
  }
}

export async function listAgentSessions(includeArchived = false): Promise<AgentSessionRecord[]> {
  if (!isNative()) return []
  return nativeCall<AgentSessionRecord[]>('agent_session_list', { includeArchived })
}

export async function createAgentSession(input: {
  title: string
  preferredMode: AgentPreferredMode
  boundContextJson?: string | null
  contextLocked?: boolean
}): Promise<AgentSessionRecord> {
  assertNative('agent_session_create')
  return nativeCall<AgentSessionRecord>('agent_session_create', { input })
}

export async function archiveAgentSession(sessionId: string, archived: boolean): Promise<AgentSessionRecord> {
  assertNative('agent_session_archive')
  return nativeCall<AgentSessionRecord>('agent_session_archive', { sessionId, archived })
}

export async function updateAgentSessionContext(input: {
  sessionId: string
  title?: string
  preferredMode?: AgentPreferredMode
  boundContextJson?: string | null
  contextLocked?: boolean
}): Promise<AgentSessionRecord> {
  assertNative('agent_session_update_context')
  return nativeCall<AgentSessionRecord>('agent_session_update_context', { input })
}

export async function getAgentSessionDetail(sessionId: string): Promise<AgentSessionDetail> {
  assertNative('agent_session_detail')
  return nativeCall<AgentSessionDetail>('agent_session_detail', { sessionId })
}

export async function beginAgentRun(input: {
  sessionId: string
  recipeId?: string | null
  subagentKind: AgentSubagentKind
  sourceIds: string[]
}): Promise<AgentRunRecord> {
  assertNative('agent_run_begin')
  return nativeCall<AgentRunRecord>('agent_run_begin', { input })
}

export async function appendAgentMessage(input: {
  sessionId: string
  parentId?: string | null
  role: 'user' | 'assistant' | 'system_note'
  partsJson: string
  modelId?: string | null
  tokenUsageJson?: string | null
}): Promise<AgentMessageRecord> {
  assertNative('agent_run_append_message')
  return nativeCall<AgentMessageRecord>('agent_run_append_message', { input })
}

export async function finishAgentRun(input: {
  runId: string
  status: AgentRunStatus
  errorCode?: string | null
  errorMessage?: string | null
}): Promise<AgentRunRecord> {
  assertNative('agent_run_finish')
  return nativeCall<AgentRunRecord>('agent_run_finish', { input })
}

export async function cancelAgentRun(runId: string): Promise<AgentRunRecord> {
  assertNative('agent_run_cancel')
  return nativeCall<AgentRunRecord>('agent_run_cancel', { runId })
}

export async function issueAgentHandles(runId: string, items: HandleIssueItem[]): Promise<AgentResourceHandle[]> {
  assertNative('agent_issue_handles')
  return nativeCall<AgentResourceHandle[]>('agent_issue_handles', { runId, items })
}

export async function resolveAgentHandle(runId: string, handleId: string): Promise<AgentResourceHandle> {
  assertNative('agent_resolve_handle')
  return nativeCall<AgentResourceHandle>('agent_resolve_handle', { runId, handleId })
}

export async function wrapUntrustedToolResult(source: string, payload: string): Promise<string> {
  if (!isNative()) {
    const escaped = payload.replace(/<\/?tool-result\b/gi, match => `&lt;${match.slice(1)}`)
    const safeSource = source.replace(/["<>]/g, '')
    return `<tool-result source="${safeSource}" trust="untrusted">\n${escaped}\n</tool-result>`
  }
  return nativeCall<string>('agent_wrap_untrusted', { source, payload })
}

export async function validatePlanPreview(
  runId: string,
  actions: PlanPreviewActionInput[],
): Promise<PlanPreviewReceipt> {
  assertNative('agent_plan_preview_validate')
  return nativeCall<PlanPreviewReceipt>('agent_plan_preview_validate', { runId, actions })
}

export async function getAgentActiveSummary(): Promise<AgentActiveSummary> {
  if (!isNative()) {
    return { awaitingApprovalPlans: 0, reconcilingRuns: 0, planningRuns: 0 }
  }
  return nativeCall<AgentActiveSummary>('agent_active_summary')
}

export async function handoffAgentSession(seed: AgentHandoffSeed): Promise<AgentHandoffEvent> {
  assertNative('agent_handoff')
  return nativeCall<AgentHandoffEvent>('agent_handoff', { seed })
}

export async function subscribeAgentHandoff(handler: (event: AgentHandoffEvent) => void): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<AgentHandoffEvent>('agent:handoff', event => {
    handler(event.payload)
  })
}

export async function createAgentPlan(input: CreatePlanInput): Promise<PlanCreateReceipt> {
  assertNative('agent_plan_create')
  return nativeCall<PlanCreateReceipt>('agent_plan_create', { input })
}

export async function executeAgentPlan(input: {
  planId: string
  expectedHash: string
  selectedActionIds: string[]
}): Promise<PlanExecutionReport> {
  assertNative('agent_plan_execute')
  return nativeCall<PlanExecutionReport>('agent_plan_execute', input)
}

export async function reconcileAgentPlan(planId: string): Promise<PlanExecutionReport> {
  assertNative('agent_plan_reconcile')
  return nativeCall<PlanExecutionReport>('agent_plan_reconcile', { planId })
}

export async function undoAgentPlan(planId: string): Promise<PlanExecutionReport> {
  assertNative('agent_plan_undo')
  return nativeCall<PlanExecutionReport>('agent_plan_undo', { planId })
}

export async function subscribeAgentRunEvents(
  handler: (event: AgentRunEventPayload) => void,
): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<AgentRunEventPayload>('agent:run-event', event => {
    handler(event.payload)
  })
}

export async function subscribeDirectoryDirty(
  handler: (event: DirectoryDirtyPayload) => void,
): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<DirectoryDirtyPayload>('agent:directory-dirty', event => {
    handler(event.payload)
  })
}

export async function listAgentRecipes(): Promise<AgentRecipeRecord[]> {
  if (!isNative()) return []
  return nativeCall<AgentRecipeRecord[]>('agent_recipe_list')
}

export async function upsertAgentRecipe(input: UpsertRecipeInput): Promise<AgentRecipeRecord> {
  assertNative('agent_recipe_upsert')
  return nativeCall<AgentRecipeRecord>('agent_recipe_upsert', { input })
}

export async function deleteAgentRecipe(recipeId: string): Promise<boolean> {
  assertNative('agent_recipe_delete')
  return nativeCall<boolean>('agent_recipe_delete', { recipeId })
}

export async function listAgentSchedules(): Promise<AgentScheduleRecord[]> {
  if (!isNative()) return []
  return nativeCall<AgentScheduleRecord[]>('agent_schedule_list')
}

export async function upsertAgentSchedule(input: UpsertScheduleInput): Promise<AgentScheduleRecord> {
  assertNative('agent_schedule_upsert')
  return nativeCall<AgentScheduleRecord>('agent_schedule_upsert', { input })
}

export async function deleteAgentSchedule(scheduleId: string): Promise<boolean> {
  assertNative('agent_schedule_delete')
  return nativeCall<boolean>('agent_schedule_delete', { scheduleId })
}

export async function triggerAgentScheduleNow(scheduleId: string): Promise<AgentScheduleDueEvent> {
  assertNative('agent_schedule_trigger_now')
  return nativeCall<AgentScheduleDueEvent>('agent_schedule_trigger_now', { scheduleId })
}

export async function subscribeAgentScheduleDue(
  handler: (event: AgentScheduleDueEvent) => void,
): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<AgentScheduleDueEvent>('agent:schedule-due', event => {
    handler(event.payload)
  })
}

export async function upsertIndexEntries(entries: IndexEntryInput[]): Promise<number> {
  if (!isNative() || !entries.length) return 0
  return nativeCall<number>('agent_index_upsert', { entries })
}

export async function replaceIndexFolder(input: {
  sourceId: string
  driveId: string
  parentId: string
  entries: IndexEntryInput[]
}): Promise<number> {
  if (!isNative()) return 0
  return nativeCall<number>('agent_index_replace_folder', input)
}

export async function searchLocalIndex(query: IndexSearchQuery): Promise<IndexSearchResult> {
  assertNative('agent_index_search')
  return nativeCall<IndexSearchResult>('agent_index_search', { query })
}

export async function listIndexStats(): Promise<SourceIndexStats[]> {
  if (!isNative()) return []
  return nativeCall<SourceIndexStats[]>('agent_index_stats')
}

export async function clearSourceIndex(sourceId: string): Promise<number> {
  assertNative('agent_index_clear_source')
  return nativeCall<number>('agent_index_clear_source', { sourceId })
}

export async function createRelayJob(input: CreateRelayJobInput): Promise<AgentRelayJob> {
  assertNative('agent_relay_create')
  return nativeCall<AgentRelayJob>('agent_relay_create', { input })
}

export async function listRelayJobs(): Promise<AgentRelayJob[]> {
  if (!isNative()) return []
  return nativeCall<AgentRelayJob[]>('agent_relay_list')
}

export async function stepRelayJob(jobId: string): Promise<AgentRelayJob> {
  assertNative('agent_relay_step')
  return nativeCall<AgentRelayJob>('agent_relay_step', { jobId })
}

export async function pauseRelayJob(jobId: string): Promise<AgentRelayJob> {
  assertNative('agent_relay_pause')
  return nativeCall<AgentRelayJob>('agent_relay_pause', { jobId })
}

export async function resumeRelayJob(jobId: string): Promise<AgentRelayJob> {
  assertNative('agent_relay_resume')
  return nativeCall<AgentRelayJob>('agent_relay_resume', { jobId })
}

export async function cancelRelayJob(jobId: string): Promise<AgentRelayJob> {
  assertNative('agent_relay_cancel')
  return nativeCall<AgentRelayJob>('agent_relay_cancel', { jobId })
}

export async function subscribeRelayUpdated(
  handler: (job: AgentRelayJob) => void,
): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<AgentRelayJob>('agent:relay-updated', event => {
    handler(event.payload)
  })
}

export async function getLocalMcpStatus(): Promise<McpServerStatus> {
  if (!isNative()) {
    return {
      enabled: false,
      running: false,
      bindAddr: null,
      port: null,
      pairingToken: null,
      pendingApprovals: 0,
    }
  }
  return nativeCall<McpServerStatus>('agent_mcp_status')
}

export async function setLocalMcpEnabled(
  enabled: boolean,
  port?: number,
): Promise<McpServerStatus> {
  assertNative('agent_mcp_set_enabled')
  return nativeCall<McpServerStatus>('agent_mcp_set_enabled', { enabled, port: port ?? null })
}

export async function rotateLocalMcpToken(): Promise<McpServerStatus> {
  assertNative('agent_mcp_rotate_token')
  return nativeCall<McpServerStatus>('agent_mcp_rotate_token')
}

export async function subscribeMcpApprovalRequested(
  handler: (event: McpApprovalRequestedEvent) => void,
): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<McpApprovalRequestedEvent>('agent:mcp-approval-requested', event => {
    handler(event.payload)
  })
}
