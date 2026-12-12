import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { asAppError, isNative } from '@/platform/native'
import { useMembershipStore } from '@/stores/membership'
import {
  archiveAgentSession,
  cancelRelayJob,
  clearSourceIndex as clearSourceIndexIpc,
  createAgentSession,
  deleteAgentRecipe,
  deleteAgentSchedule,
  executeAgentPlan,
  getAgentActiveSummary,
  getAgentSessionDetail,
  handoffAgentSession,
  listAgentRecipes,
  listAgentSchedules,
  listAgentSessions,
  listIndexStats,
  listRelayJobs,
  pauseRelayJob,
  reconcileAgentPlan,
  resumeRelayJob,
  subscribeAgentHandoff,
  subscribeAgentRunEvents,
  subscribeAgentScheduleDue,
  subscribeDirectoryDirty,
  subscribeMcpApprovalRequested,
  subscribeRelayUpdated,
  triggerAgentScheduleNow,
  undoAgentPlan,
  updateAgentSessionContext,
  upsertAgentRecipe,
  upsertAgentSchedule,
} from '../agentClient'
import { triggerPostExecuteMediaRescan } from '../recipes/mediaRepairRecipe'
import { scoutRpc } from '../runtime/mediaScoutTools'
import { listAvailableByokModels, resolveActiveAgentModel } from '../runtime/modelResolver'
import { startAgentRunSession, type AgentDirectAction, type PlannerRunController } from '../runtime/runPlanner'
import { queueConditionalBatchDownload } from '../tools/transferBridge'
import type {
  ActiveModelDescriptor,
  AgentActionReceiptRecord,
  AgentActiveSummary,
  AgentContextSnapshot,
  AgentHandoffSeed,
  AgentMessagePart,
  AgentMessageRecord,
  AgentPlanActionRecord,
  AgentPlanPreviewItem,
  AgentPlanRecord,
  AgentPreferredMode,
  AgentQuickChip,
  AgentRecipeRecord,
  AgentRelayJob,
  AgentResourceHandle,
  AgentScheduleDueEvent,
  AgentScheduleRecord,
  AgentSessionDetail,
  AgentSessionRecord,
  AgentWorkspaceRightTab,
  BatchDownloadCandidate,
  ByokProviderOption,
  DirectoryDirtyPayload,
  IncrementalUploadResult,
  McpApprovalRequestedEvent,
  OrganizeRecipeKind,
  PlanExecutionReport,
  QueuedDownloadBatch,
  SourceIndexStats,
  UpsertRecipeInput,
  UpsertScheduleInput,
} from '../types'
import { useAgentContextBridge } from './useAgentContextBridge'
import { branchPlanIds, messageBranchLeaves, resolveMessageBranch } from './messageBranch'
import { pauseBackgroundIndexSource } from './backgroundIndex'
import { clearSourceIndexBarrier } from '../tools/indexSourceBarrier'

const WIDTH_STORAGE_KEY = 'boxplayer.netdiskAgent.drawerWidth'
const DEFAULT_DRAWER_WIDTH = 380
const MIN_DRAWER_WIDTH = 320
const MAX_DRAWER_WIDTH = 520

function clampDrawerWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_DRAWER_WIDTH
  return Math.min(MAX_DRAWER_WIDTH, Math.max(MIN_DRAWER_WIDTH, Math.round(width)))
}

function readSavedDrawerWidth(): number {
  try {
    const raw = localStorage.getItem(WIDTH_STORAGE_KEY)
    if (!raw) return DEFAULT_DRAWER_WIDTH
    return clampDrawerWidth(Number(raw))
  } catch {
    return DEFAULT_DRAWER_WIDTH
  }
}

export interface ParsedAgentMessage {
  id: string
  sessionId: string
  parentId: string | null
  role: string
  parts: AgentMessagePart[]
  modelId: string | null
  createdAt: number
  streaming?: boolean
}

export function parseMessageParts(partsJson: string): AgentMessagePart[] {
  try {
    const parsed = JSON.parse(partsJson)
    if (Array.isArray(parsed)) return parsed as AgentMessagePart[]
  } catch {
    // Fall back to wrapping raw string when a legacy note is plain text.
  }
  return partsJson ? [{ type: 'text', text: partsJson }] : []
}

export const useAgentStore = defineStore('netdisk-agent', () => {
  const contextBridge = useAgentContextBridge()
  const membership = useMembershipStore()

  const initialized = ref(false)
  const sessions = ref<AgentSessionRecord[]>([])
  const activeSessionId = ref('')
  const activeDetail = ref<AgentSessionDetail | null>(null)
  const drawerOpen = ref(false)
  const drawerWidth = ref(readSavedDrawerWidth())
  const workspaceRightTab = ref<AgentWorkspaceRightTab>('staging')
  const workspaceRightOpen = ref(true)
  const draftsBySession = ref<Record<string, string>>({})
  const streamingBySession = ref<Record<string, { runId: string; parts: AgentMessagePart[] } | null>>({})
  const activeRunControllers = new Map<string, PlannerRunController>()
  const startingBySession = ref<Record<string, boolean>>({})
  const cancelledStarts = new Set<string>()
  const cancelledRunIds = new Set<string>()
  const handledHandoffSessions = new Set<string>()
  const issuedHandlesBySession = ref<Record<string, AgentResourceHandle[]>>({})
  const latestPreviewBySession = ref<
    Record<string, { summary: string; items: AgentPlanPreviewItem[]; createdAt: string } | null>
  >({})

  const activeModel = ref<ActiveModelDescriptor | null>(null)
  const availableByokModels = ref<ByokProviderOption[]>([])
  const sessionProviderOverrideBySession = ref<Record<string, string | null>>({})
  const recipes = ref<AgentRecipeRecord[]>([])
  const schedules = ref<AgentScheduleRecord[]>([])
  const recipeManagerOpen = ref(false)
  const pendingScheduleAlerts = ref<AgentScheduleDueEvent[]>([])
  const mcpApprovalAlerts = ref<McpApprovalRequestedEvent[]>([])
  const indexStats = ref<SourceIndexStats[]>([])
  const relayJobs = ref<AgentRelayJob[]>([])
  const lastRescanNotice = ref<string | null>(null)
  const lastUploadResult = ref<IncrementalUploadResult | null>(null)
  const activeSummary = ref<AgentActiveSummary>({
    awaitingApprovalPlans: 0,
    reconcilingRuns: 0,
    planningRuns: 0,
  })
  const scoutUnreadNotifications = ref(0)
  const scoutActiveRunCount = ref(0)
  const scoutRevision = ref(0)
  const directoryDirtyRevision = ref(0)
  const lastDirtyScope = ref<DirectoryDirtyPayload | null>(null)
  const downloadBatches = ref<QueuedDownloadBatch[]>([])
  const selectedActionIdsByPlan = ref<Record<string, string[]>>({})
  const executionBusy = ref(false)
  const executionError = ref<string | null>(null)
  const lastPlanReport = ref<PlanExecutionReport | null>(null)
  const loadingDetail = ref(false)
  const openWorkspaceSignal = ref<{ seq: number; tab?: AgentWorkspaceRightTab; sessionId?: string }>({ seq: 0 })

  let handoffUnlisten: UnlistenFn | null = null
  let configUnlisten: UnlistenFn | null = null
  let boxplayerUnlisten: UnlistenFn | null = null
  let runEventUnlisten: UnlistenFn | null = null
  let dirtyUnlisten: UnlistenFn | null = null
  let scheduleDueUnlisten: UnlistenFn | null = null
  let relayUpdatedUnlisten: UnlistenFn | null = null
  let mcpApprovalUnlisten: UnlistenFn | null = null
  let summaryTimer: ReturnType<typeof setInterval> | null = null

  watch(
    () => membership.membership?.isPro,
    () => {
      if (initialized.value) void refreshModelStatus()
    },
  )

  const activeSession = computed<AgentSessionRecord | null>(
    () => sessions.value.find(item => item.id === activeSessionId.value) || null,
  )

  const isRunning = computed(() => {
    const id = activeSessionId.value
    if (!id) return false
    return Boolean(streamingBySession.value[id]) || Boolean(startingBySession.value[id]) || activeRunControllers.has(id)
  })

  const totalBadgeCount = computed(
    () =>
      activeSummary.value.awaitingApprovalPlans +
      activeSummary.value.reconcilingRuns +
      activeSummary.value.planningRuns +
      scoutActiveRunCount.value +
      scoutUnreadNotifications.value +
      pendingScheduleAlerts.value.length +
      mcpApprovalAlerts.value.length,
  )

  const activeProviderOverrideId = computed<string | null>(
    () => sessionProviderOverrideBySession.value[activeSessionId.value || 'default'] ?? null,
  )

  function setSessionProviderOverride(providerId: string | null, sessionId = activeSessionId.value || 'default'): void {
    const normalized = providerId?.trim() || null
    sessionProviderOverrideBySession.value = {
      ...sessionProviderOverrideBySession.value,
      [sessionId]: normalized,
    }
  }

  const activeDraft = computed({
    get: () => draftsBySession.value[activeSessionId.value || 'default'] || '',
    set: (value: string) => {
      draftsBySession.value = {
        ...draftsBySession.value,
        [activeSessionId.value || 'default']: value,
      }
    },
  })

  const selectedBranchBySession = ref<Record<string, string | null>>({})
  const allSessionMessages = computed<ParsedAgentMessage[]>(() => (activeDetail.value?.session.id === activeSessionId.value ? activeDetail.value.messages : []).map((msg: AgentMessageRecord) => ({
    id: msg.id, sessionId: msg.sessionId, parentId: msg.parentId, role: msg.role,
    parts: parseMessageParts(msg.partsJson), modelId: msg.modelId, createdAt: msg.createdAt,
  })))
  const branchLeaves = computed(() => messageBranchLeaves(allSessionMessages.value))
  const selectedBranchId = computed(() => selectedBranchBySession.value[activeSessionId.value] || null)
  function selectMessageBranch(id: string | null): void {
    if (isRunning.value || !activeSessionId.value) return
    if (id && !allSessionMessages.value.some(message => message.id === id)) return
    selectedBranchBySession.value = { ...selectedBranchBySession.value, [activeSessionId.value]: id }
  }
  const activeMessages = computed<ParsedAgentMessage[]>(() => {
    const sessionId = activeSessionId.value
    const all = allSessionMessages.value
    const selected = selectedBranchId.value && all.some(message => message.id === selectedBranchId.value) ? selectedBranchId.value : null
    const leaf = selected || (branchLeaves.value.length > 1 ? all[all.length - 1]?.id : null)
    const base = leaf ? resolveMessageBranch(all, leaf) : [...all]
    const stream = sessionId ? streamingBySession.value[sessionId] : null
    if (stream && !cancelledRunIds.has(stream.runId)) {
      base.push({
        id: `stream_${stream.runId}`,
        sessionId,
        parentId: base[base.length - 1]?.id || null,
        role: 'assistant',
        parts: stream.parts,
        modelId: activeModel.value?.modelId || null,
        createdAt: Date.now(),
        streaming: true,
      })
    }
    return base
  })

  const activeHandles = computed(() => issuedHandlesBySession.value[activeSessionId.value] || [])
  const activePreview = computed(() => {
    if (!selectedBranchId.value && branchLeaves.value.length <= 1) return latestPreviewBySession.value[activeSessionId.value] || null
    for (const message of [...activeMessages.value].reverse()) {
      const preview = message.parts.find(part => part.type === 'plan-preview')
      if (preview?.type === 'plan-preview') return { summary: preview.summary, items: preview.items, createdAt: String(message.createdAt) }
    }
    return null
  })

  const activePlan = computed<AgentPlanRecord | null>(() => {
    if (activeDetail.value?.session.id !== activeSessionId.value) return null
    const plans = activeDetail.value?.plans || []
    if (!selectedBranchId.value && branchLeaves.value.length <= 1) return plans[0] || null
    const ids = branchPlanIds(activeMessages.value)
    return plans.find(plan => ids.has(plan.id)) || null
  })
  const activePlanActions = computed<AgentPlanActionRecord[]>(() => {
    const plan = activePlan.value
    if (!plan) return []
    return (activeDetail.value?.actions || []).filter(a => a.planId === plan.id)
  })
  const activePlanReceipts = computed<AgentActionReceiptRecord[]>(() => {
    const plan = activePlan.value
    if (!plan) return []
    const ids = new Set(activePlanActions.value.map(a => a.id))
    return (activeDetail.value?.receipts || []).filter(r => ids.has(r.actionId))
  })
  const activePlanRun = computed(() => {
    const plan = activePlan.value
    if (!plan) return null
    return (activeDetail.value?.runs || []).find(r => r.id === plan.runId) || null
  })
  const activeSelectedActionIds = computed<string[]>(() => {
    const plan = activePlan.value
    if (!plan) return []
    return (
      selectedActionIdsByPlan.value[plan.id] ??
      activePlanActions.value.filter(a => a.selectedByUser).map(a => a.id)
    )
  })
  const pendingStagingCount = computed(
    () => activePlanActions.value.filter(a => a.selectedByUser).length,
  )

  function setDrawerWidth(nextWidth: number): void {
    const clamped = clampDrawerWidth(nextWidth)
    drawerWidth.value = clamped
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(clamped))
    } catch {}
  }

  async function refreshModelStatus(forceReload = false): Promise<ActiveModelDescriptor> {
    const [resolved, options] = await Promise.all([
      resolveActiveAgentModel(forceReload),
      listAvailableByokModels().catch(() => [] as ByokProviderOption[]),
    ])
    activeModel.value = resolved
    availableByokModels.value = options
    return resolved
  }

  async function refreshRecipesAndSchedules(): Promise<void> {
    if (!isNative()) return
    const [rcps, schs] = await Promise.all([
      listAgentRecipes().catch(() => [] as AgentRecipeRecord[]),
      listAgentSchedules().catch(() => [] as AgentScheduleRecord[]),
    ])
    recipes.value = Array.isArray(rcps) ? rcps : []
    schedules.value = Array.isArray(schs) ? schs : []
  }

  async function saveRecipe(input: UpsertRecipeInput): Promise<AgentRecipeRecord> {
    const saved = await upsertAgentRecipe(input)
    await refreshRecipesAndSchedules()
    return saved
  }

  async function removeRecipe(recipeId: string): Promise<boolean> {
    const removed = await deleteAgentRecipe(recipeId)
    await refreshRecipesAndSchedules()
    return removed
  }

  async function saveSchedule(input: UpsertScheduleInput): Promise<AgentScheduleRecord> {
    const saved = await upsertAgentSchedule(input)
    await refreshRecipesAndSchedules()
    return saved
  }

  async function removeSchedule(scheduleId: string): Promise<boolean> {
    const removed = await deleteAgentSchedule(scheduleId)
    await refreshRecipesAndSchedules()
    return removed
  }

  async function triggerScheduleNow(scheduleId: string): Promise<AgentScheduleDueEvent> {
    const event = await triggerAgentScheduleNow(scheduleId)
    return event
  }

  async function refreshIndexStats(): Promise<void> {
    if (!isNative()) return
    const rows = await listIndexStats().catch(() => [])
    indexStats.value = Array.isArray(rows) ? rows : []
  }

  async function clearSourceIndex(sourceId: string): Promise<number> {
    await pauseBackgroundIndexSource(sourceId)
    const removed = await clearSourceIndexBarrier(sourceId, () => clearSourceIndexIpc(sourceId))
    await refreshIndexStats()
    return removed
  }

  async function refreshRelayJobs(): Promise<void> {
    if (!isNative()) return
    const rows = await listRelayJobs().catch(() => [])
    relayJobs.value = Array.isArray(rows) ? rows : []
  }

  async function pauseRelay(jobId: string): Promise<AgentRelayJob> {
    const next = await pauseRelayJob(jobId)
    relayJobs.value = relayJobs.value.map(j => (j.id === next.id ? next : j))
    return next
  }

  async function resumeRelay(jobId: string): Promise<AgentRelayJob> {
    const next = await resumeRelayJob(jobId)
    relayJobs.value = relayJobs.value.map(j => (j.id === next.id ? next : j))
    return next
  }

  async function cancelRelay(jobId: string): Promise<AgentRelayJob> {
    const next = await cancelRelayJob(jobId)
    relayJobs.value = relayJobs.value.map(j => (j.id === next.id ? next : j))
    return next
  }

  function dismissMcpApprovalAlert(planId: string): void {
    mcpApprovalAlerts.value = mcpApprovalAlerts.value.filter(a => a.planId !== planId)
  }

  async function openMcpApprovalSession(event: McpApprovalRequestedEvent): Promise<void> {
    dismissMcpApprovalAlert(event.planId)
    await refreshSessions()
    await selectSession(event.sessionId)
    requestOpenWorkspace({ tab: 'staging', sessionId: event.sessionId })
  }

  async function refreshSummary(): Promise<void> {
    if (isNative()) {
      const [summary, runs, notifications] = await Promise.all([
        getAgentActiveSummary().catch(() => ({
          awaitingApprovalPlans: 0,
          reconcilingRuns: 0,
          planningRuns: 0,
        })),
        scoutRpc.listRuns(30).catch(() => []),
        scoutRpc.listNotifications(30).catch(() => []),
      ])
      activeSummary.value = summary
      scoutActiveRunCount.value = runs.filter(
        run => !['succeeded', 'failed', 'cancelled'].includes(run.status),
      ).length
      scoutUnreadNotifications.value = notifications.filter(item => !item.read).length
    }
  }

  async function refreshSessions(includeArchived = false): Promise<void> {
    sessions.value = await listAgentSessions(includeArchived)
  }

  async function selectSession(sessionId: string): Promise<void> {
    if (!sessionId) return
    activeSessionId.value = sessionId
    if (!isNative()) return
    loadingDetail.value = true
    try {
      const detail = await getAgentSessionDetail(sessionId)
      if (activeSessionId.value !== sessionId) return
      activeDetail.value = detail
      // A desktop execution/reconcile/Undo refresh is authoritative. Do not keep
      // advertising an already approved plan as awaiting approval.
      const pendingPlanIds = new Set((detail.plans || [])
        .filter(plan => plan.status === 'draft' || plan.status === 'awaiting_approval')
        .map(plan => plan.id))
      mcpApprovalAlerts.value = mcpApprovalAlerts.value.filter(alert =>
        alert.sessionId !== sessionId || pendingPlanIds.has(alert.planId))
      if (detail.plans?.length) {
        const latestPlan = detail.plans[0]!
        if (!selectedActionIdsByPlan.value[latestPlan.id]) {
          selectedActionIdsByPlan.value = {
            ...selectedActionIdsByPlan.value,
            // Before approval, persisted flags are proposal defaults, not the
            // user's last local selection. Restore with nothing selected so a
            // restart cannot silently reselect an action the user excluded.
            [latestPlan.id]: pendingPlanIds.has(latestPlan.id) ? [] : (detail.actions || [])
              .filter(a => a.planId === latestPlan.id && a.selectedByUser)
              .map(a => a.id),
          }
        }
      }
      contextBridge.setContextLocked(detail.session.contextLocked)
      const persistedCtx = contextBridge.parsePersistedContext(detail.session.boundContextJson)
      if (detail.session.contextLocked && persistedCtx) {
        contextBridge.lockedSnapshot = persistedCtx
      }
      // Restore last plan preview if present in persisted assistant messages.
      for (let idx = detail.messages.length - 1; idx >= 0; idx--) {
        const parts = parseMessageParts(detail.messages[idx]!.partsJson)
        const preview = parts.find(
          (p): p is Extract<AgentMessagePart, { type: 'plan-preview' }> => p.type === 'plan-preview',
        )
        if (preview) {
          latestPreviewBySession.value = {
            ...latestPreviewBySession.value,
            [sessionId]: {
              summary: preview.summary,
              items: preview.items,
              createdAt: String(detail.messages[idx]!.createdAt),
            },
          }
          break
        }
      }
    } finally {
      if (activeSessionId.value === sessionId) {
        loadingDetail.value = false
      }
    }
  }

  async function createSession(options?: {
    title?: string
    preferredMode?: AgentPreferredMode
    context?: AgentContextSnapshot | null
  }): Promise<AgentSessionRecord> {
    const ctx = options?.context ?? contextBridge.activeContext
    const defaultTitle =
      options?.title ||
      ctx?.mediaSeed?.title ||
      ctx?.folderName ||
      (ctx?.searchQuery ? `搜索：${ctx.searchQuery}` : '') ||
      ctx?.sourceName ||
      '新对话'
    const record = await createAgentSession({
      title: defaultTitle,
      preferredMode: options?.preferredMode || 'drawer',
      boundContextJson: ctx ? JSON.stringify(ctx) : null,
      contextLocked: contextBridge.contextLocked,
    })
    sessions.value = [record, ...sessions.value.filter(s => s.id !== record.id)]
    await selectSession(record.id)
    return record
  }

  async function ensureActiveSession(preferredMode: AgentPreferredMode = 'drawer'): Promise<string> {
    if (activeSessionId.value && sessions.value.some(s => s.id === activeSessionId.value)) {
      return activeSessionId.value
    }
    if (!sessions.value.length && isNative()) {
      await refreshSessions()
    }
    if (sessions.value.length > 0) {
      await selectSession(sessions.value[0]!.id)
      return sessions.value[0]!.id
    }
    const created = await createSession({ preferredMode })
    return created.id
  }

  async function toggleContextLock(): Promise<void> {
    const nextLocked = !contextBridge.contextLocked
    contextBridge.setContextLocked(nextLocked)
    const sessionId = activeSessionId.value
    if (sessionId && isNative()) {
      const boundContextJson = contextBridge.activeContext
        ? JSON.stringify(contextBridge.activeContext)
        : null
      const updated = await updateAgentSessionContext({
        sessionId,
        contextLocked: nextLocked,
        boundContextJson,
      })
      if (updated) {
        sessions.value = sessions.value.map(s => (s.id === updated.id ? updated : s))
        if (activeDetail.value?.session.id === updated.id) {
          activeDetail.value = { ...activeDetail.value, session: updated }
        }
      }
    }
  }

  async function archiveSession(sessionId: string): Promise<void> {
    await archiveAgentSession(sessionId, true)
    sessions.value = sessions.value.filter(s => s.id !== sessionId)
    if (activeSessionId.value === sessionId) {
      activeSessionId.value = sessions.value[0]?.id || ''
      activeDetail.value = null
      if (activeSessionId.value) {
        await selectSession(activeSessionId.value)
      }
    }
  }

  function requestOpenWorkspace(options?: { tab?: AgentWorkspaceRightTab; sessionId?: string }): void {
    drawerOpen.value = false
    if (options?.tab) workspaceRightTab.value = options.tab
    if (options?.sessionId && options.sessionId !== activeSessionId.value) {
      void selectSession(options.sessionId)
    }
    openWorkspaceSignal.value = {
      seq: openWorkspaceSignal.value.seq + 1,
      tab: options?.tab,
      sessionId: options?.sessionId || activeSessionId.value,
    }
  }

  async function expandToWorkspace(sessionId?: string): Promise<void> {
    // Opening the workbench is navigation. Do not create a blank conversation
    // (or require a healthy model/session backend) just to inspect its panels.
    const targetId = sessionId || activeSessionId.value || sessions.value[0]?.id
    if (targetId && isNative()) {
      await updateAgentSessionContext({ sessionId: targetId, preferredMode: 'workspace' }).catch(() => {})
    }
    requestOpenWorkspace({ sessionId: targetId })
  }

  async function stopActiveRun(sessionId = activeSessionId.value): Promise<void> {
    if (!sessionId) return
    if (startingBySession.value[sessionId]) cancelledStarts.add(sessionId)
    const controller = activeRunControllers.get(sessionId)
    if (controller) {
      cancelledRunIds.add(controller.runId)
      activeRunControllers.delete(sessionId)
      streamingBySession.value = { ...streamingBySession.value, [sessionId]: null }
      await controller.cancel()
    } else {
      streamingBySession.value = { ...streamingBySession.value, [sessionId]: null }
    }
    await refreshSummary()
  }

  async function sendPrompt(
    rawPrompt?: string,
    options?: {
      sessionId?: string
      preferredMode?: AgentPreferredMode
      recipeId?: string | null
      providerOverrideId?: string | null
      directAction?: AgentDirectAction
      allowedToolsJson?: string | null
      planOnly?: boolean
    },
  ): Promise<void> {
    const prompt = (rawPrompt ?? activeDraft.value).trim()
    if (!prompt) return

    const sessionId = options?.sessionId || (await ensureActiveSession(options?.preferredMode || 'drawer'))
    if (activeRunControllers.has(sessionId) || startingBySession.value[sessionId]) {
      return
    }
    startingBySession.value = { ...startingBySession.value, [sessionId]: true }
    try {
    if (activeSessionId.value !== sessionId || activeDetail.value?.session.id !== sessionId) {
      await selectSession(sessionId)
      if (activeSessionId.value !== sessionId || activeDetail.value?.session.id !== sessionId) return
    }
    if (!rawPrompt) {
      draftsBySession.value = { ...draftsBySession.value, [sessionId]: '' }
    }

    // Freeze the selected session, branch and directory before any asynchronous work.
    // A user may navigate while the context update is in flight.
    const contextSnapshot = contextBridge.activeContext
      ? JSON.parse(JSON.stringify(contextBridge.activeContext)) as AgentContextSnapshot
      : null
    const parentId = activeMessages.value[activeMessages.value.length - 1]?.id || null
    const historySnapshot = activeMessages.value.map(item => ({ role: item.role, parts: item.parts }))
    const effectiveProviderOverride =
      options?.providerOverrideId !== undefined
        ? options.providerOverrideId
        : sessionProviderOverrideBySession.value[sessionId] ??
          sessionProviderOverrideBySession.value.default ??
          null
    if (!contextBridge.contextLocked && contextSnapshot && isNative()) {
      await updateAgentSessionContext({
        sessionId,
        boundContextJson: JSON.stringify(contextSnapshot),
      }).catch(() => {})
    }
    if (cancelledStarts.has(sessionId)) return

    const { controller, completion } = await startAgentRunSession(
      {
        sessionId,
        prompt,
        parentMessageId: parentId,
        contextSnapshot,
        historyMessages: historySnapshot,
        recipeId: options?.recipeId ?? null,
        providerOverrideId: effectiveProviderOverride,
        directAction: options?.directAction,
        allowedToolsJson: options?.allowedToolsJson,
        planOnly: options?.planOnly,
        shouldCancelBeforeExecution: () => cancelledStarts.has(sessionId),
      },
      {
        onPartsUpdate(runId, parts) {
          if (cancelledRunIds.has(runId)) return
          streamingBySession.value = {
            ...streamingBySession.value,
            [sessionId]: { runId, parts },
          }
          const preview = parts.find(
            (p): p is Extract<AgentMessagePart, { type: 'plan-preview' }> => p.type === 'plan-preview',
          )
          if (preview) {
            latestPreviewBySession.value = {
              ...latestPreviewBySession.value,
              [sessionId]: {
                summary: preview.summary,
                items: preview.items,
                createdAt: new Date().toISOString(),
              },
            }
          }
        },
        onHandlesIssued(runId, handles) {
          if (cancelledRunIds.has(runId)) return
          const existing = issuedHandlesBySession.value[sessionId] || []
          const merged = new Map(existing.map(item => [item.handleId, item]))
          for (const h of handles) merged.set(h.handleId, h)
          issuedHandlesBySession.value = {
            ...issuedHandlesBySession.value,
            [sessionId]: [...merged.values()],
          }
        },
        onPlanCreated(receipt) {
          selectedActionIdsByPlan.value = {
            ...selectedActionIdsByPlan.value,
            [receipt.plan.id]: receipt.actions.filter(a => a.selectedByUser).map(a => a.id),
          }
          executionError.value = null
          if (activeDetail.value?.session.id === sessionId) {
            activeDetail.value = {
              ...activeDetail.value,
              plans: [receipt.plan, ...(activeDetail.value.plans || []).filter(p => p.id !== receipt.plan.id)],
              actions: [
                ...receipt.actions,
                ...(activeDetail.value.actions || []).filter(a => a.planId !== receipt.plan.id),
              ],
            }
          }
          workspaceRightTab.value = 'staging'
        },
        onDownloadQueued(batch) {
          downloadBatches.value = [batch, ...downloadBatches.value].slice(0, 10)
        },
        onUploadPlanned(result) {
          lastUploadResult.value = result
        },
        onScoutRefreshHint() {
          scoutRevision.value += 1
          void refreshSummary()
        },
      },
    )

    if (cancelledStarts.has(sessionId)) {
      await controller.cancel()
      await completion
      return
    }

    activeRunControllers.set(sessionId, controller)
    startingBySession.value = { ...startingBySession.value, [sessionId]: false }
    streamingBySession.value = {
      ...streamingBySession.value,
      [sessionId]: { runId: controller.runId, parts: [] },
    }
    void refreshSummary()

    await completion.finally(async () => {
      if (activeRunControllers.get(sessionId)?.runId === controller.runId) {
        activeRunControllers.delete(sessionId)
      }
      if (streamingBySession.value[sessionId]?.runId === controller.runId) {
        streamingBySession.value = { ...streamingBySession.value, [sessionId]: null }
      }
      selectedBranchBySession.value = { ...selectedBranchBySession.value, [sessionId]: null }
      await refreshSessions()
      if (activeSessionId.value === sessionId) {
        await selectSession(sessionId)
      }
      await refreshSummary()
    })
    } catch (error) {
      if (activeSessionId.value === sessionId) await selectSession(sessionId).catch(() => {})
      throw error
    } finally {
      startingBySession.value = { ...startingBySession.value, [sessionId]: false }
      cancelledStarts.delete(sessionId)
    }
  }

  async function runQuickChip(chip: AgentQuickChip): Promise<void> {
    if (chip.id === 'root-clean') {
      await sendPrompt(chip.prompt, { directAction: 'clean_staging' })
      return
    }
    if (chip.id === 'root-patrol') {
      await sendPrompt(chip.prompt, { directAction: 'patrol' })
      return
    }
    if (chip.id === 'dir-preview') {
      await sendPrompt(chip.prompt, { directAction: 'preview_dry_run' })
      return
    }
    await sendPrompt(chip.prompt)
  }

  async function previewStagingDryRun(): Promise<void> {
    await sendPrompt('为当前绑定目录和选择项生成只读结构预览', {
      directAction: 'preview_dry_run',
      preferredMode: 'workspace',
    })
  }

  async function runOrganizeRecipe(recipe: OrganizeRecipeKind): Promise<void> {
    const directMap: Record<
      OrganizeRecipeKind,
      'recipe_organize_tv' | 'recipe_archive_movies' | 'recipe_clean_junk' | 'recipe_rename_episodes'
    > = {
      organize_tv: 'recipe_organize_tv',
      archive_movies: 'recipe_archive_movies',
      clean_junk: 'recipe_clean_junk',
      rename_episodes: 'recipe_rename_episodes',
    }
    const labelMap: Record<OrganizeRecipeKind, string> = {
      organize_tv: '对当前目录执行「剧集按季整理」并生成可勾选 Staging Diff',
      archive_movies: '对当前目录执行「电影建夹归档」并生成可勾选 Staging Diff',
      clean_junk: '扫描当前目录样本与垃圾文件（L3 仅移入回收站预览）',
      rename_episodes: '对当前目录剧集生成标准化命名 Staging Diff',
    }
    await sendPrompt(labelMap[recipe], {
      directAction: directMap[recipe],
    })
  }

  async function runDocInsight(question?: string): Promise<void> {
    const prompt = question?.trim()
      ? `分析当前目录或所选文档并回答：${question.trim()}`
      : '阅读当前目录或所选文档（PDF/DOCX/EPUB/TXT/MD），生成摘要与规范重命名 Diff'
    await sendPrompt(prompt, { directAction: 'doc_insight' })
  }

  async function runHygieneRecipe(): Promise<void> {
    await sendPrompt('对当前目录执行资产体检：检测哈希重复文件、超大文件与空目录（仅支持回收站来源生成 L3 预览）', {
      directAction: 'recipe_hygiene',
    })
  }

  async function runMediaRepairRecipe(): Promise<void> {
    await sendPrompt('扫描媒体库 unmatched 未匹配条目，结合 TMDB 生成修复重命名 Diff 并在批准后自动重扫', {
      directAction: 'recipe_media_repair',
    })
  }

  async function runIncrementalUpload(): Promise<void> {
    await sendPrompt('选择本地文件或目录，与目标网盘对比去重后提交增量上传任务', {
      directAction: 'plan_upload',
    })
  }

  async function runRecipeRecord(
    recipe: AgentRecipeRecord,
    options?: { scopeOverride?: { sourceId?: string; folderId?: string; folderName?: string }; preferredMode?: AgentPreferredMode; planOnly?: boolean },
  ): Promise<void> {
    let schema: { directAction?: AgentDirectAction; prompt?: string } = {}
    try {
      schema = JSON.parse(recipe.schemaJson || '{}') as { directAction?: AgentDirectAction; prompt?: string }
    } catch {
      schema = {}
    }
    if (options?.scopeOverride?.sourceId) {
      contextBridge.bindExplicitContext({
        kind: 'files_dir',
        sourceId: options.scopeOverride.sourceId,
        providerId: null,
        folderId: options.scopeOverride.folderId ?? '',
        folderName: options.scopeOverride.folderName ?? options.scopeOverride.sourceId,
        selectedItems: [],
        updatedAt: new Date().toISOString(),
      })
    }
    const prompt = schema.prompt?.trim() || `执行 Recipe「${recipe.title}」并生成待审批方案（严禁无人值守写盘）`
    await sendPrompt(prompt, {
      preferredMode: options?.preferredMode || 'workspace',
      recipeId: recipe.id,
      providerOverrideId: recipe.providerId ?? null,
      directAction: schema.directAction,
      allowedToolsJson: recipe.allowedToolsJson,
      // Custom Recipes promise a pending-approval Diff; preserve manual builtin upload behavior.
      planOnly: options?.planOnly ?? !recipe.isBuiltin,
    })
  }

  function dismissScheduleAlert(scheduleId: string, slotKey: string): void {
    pendingScheduleAlerts.value = pendingScheduleAlerts.value.filter(
      item => item.scheduleId !== scheduleId || item.slotKey !== slotKey,
    )
  }

  async function openScheduleDueDiff(event: AgentScheduleDueEvent): Promise<void> {
    dismissScheduleAlert(event.scheduleId, event.slotKey)
    const matchedRecipe = recipes.value.find(r => r.id === event.recipeId)
    let scope: { sourceId?: string; folderId?: string; folderName?: string } = {}
    try {
      scope = JSON.parse(event.scopeJson || '{}') as { sourceId?: string; folderId?: string; folderName?: string }
    } catch {
      scope = {}
    }
    requestOpenWorkspace({ tab: 'staging' })
    if (matchedRecipe) {
      await runRecipeRecord(matchedRecipe, { scopeOverride: scope, preferredMode: 'workspace', planOnly: true })
    } else {
      // The event does not contain the Recipe whitelist. Do not widen authority via a generic fallback.
      executionError.value = '关联 Recipe 已不存在，请重新选择 Recipe 后生成待审批 Diff'
      throw new Error(executionError.value)
    }
  }

  function togglePlanActionSelection(planId: string, actionId: string): void {
    const current = new Set(
      selectedActionIdsByPlan.value[planId] ??
        activePlanActions.value.filter(a => a.planId === planId && a.selectedByUser).map(a => a.id),
    )
    if (current.has(actionId)) current.delete(actionId)
    else current.add(actionId)
    selectedActionIdsByPlan.value = {
      ...selectedActionIdsByPlan.value,
      [planId]: [...current],
    }
  }

  function setPlanActionSelectionBulk(planId: string, actionIds: string[]): void {
    selectedActionIdsByPlan.value = {
      ...selectedActionIdsByPlan.value,
      [planId]: actionIds,
    }
  }

  async function executeCurrentPlan(planId = activePlan.value?.id): Promise<PlanExecutionReport | null> {
    const detail = activeDetail.value
    const plan = detail?.plans.find(p => p.id === planId)
    if (!plan || executionBusy.value) return null
    const selectedActionIds = selectedActionIdsByPlan.value[plan.id] || []
    if (!selectedActionIds.length) {
      executionError.value = '请至少勾选 1 条待执行操作'
      return null
    }
    executionBusy.value = true
    executionError.value = null
    lastRescanNotice.value = null
    const actionsSnapshot = (detail?.actions || []).filter(a => a.planId === plan.id)
    try {
      const report = await executeAgentPlan({
        planId: plan.id,
        expectedHash: plan.planHash,
        selectedActionIds,
      })
      lastPlanReport.value = report
      const rescan = await triggerPostExecuteMediaRescan(actionsSnapshot, report).catch(() => ({
        rescannedScopes: [],
        errors: [],
      }))
      if (rescan.rescannedScopes.length > 0) {
        lastRescanNotice.value = `已自动触发 ${rescan.rescannedScopes.length} 个目录的媒体库重扫入库`
      }
      if (activeSessionId.value) await selectSession(activeSessionId.value)
      await refreshSummary()
      return report
    } catch (error) {
      executionError.value = asAppError(error).message
      if (activeSessionId.value) await selectSession(activeSessionId.value).catch(() => {})
      await refreshSummary()
      return null
    } finally {
      executionBusy.value = false
    }
  }

  async function reconcileCurrentPlan(planId = activePlan.value?.id): Promise<PlanExecutionReport | null> {
    if (!planId || executionBusy.value) return null
    executionBusy.value = true
    executionError.value = null
    try {
      const report = await reconcileAgentPlan(planId)
      lastPlanReport.value = report
      if (activeSessionId.value) await selectSession(activeSessionId.value)
      await refreshSummary()
      return report
    } catch (error) {
      executionError.value = asAppError(error).message
      if (activeSessionId.value) await selectSession(activeSessionId.value).catch(() => {})
      await refreshSummary().catch(() => {})
      return null
    } finally {
      executionBusy.value = false
    }
  }

  async function undoCurrentPlan(planId = activePlan.value?.id): Promise<PlanExecutionReport | null> {
    if (!planId || executionBusy.value) return null
    executionBusy.value = true
    executionError.value = null
    try {
      const report = await undoAgentPlan(planId)
      lastPlanReport.value = report
      if (activeSessionId.value) await selectSession(activeSessionId.value)
      await refreshSummary()
      return report
    } catch (error) {
      executionError.value = asAppError(error).message
      if (activeSessionId.value) await selectSession(activeSessionId.value).catch(() => {})
      await refreshSummary().catch(() => {})
      return null
    } finally {
      executionBusy.value = false
    }
  }

  async function queueDownloadFromContext(
    candidates?: BatchDownloadCandidate[],
    destination?: string,
  ): Promise<QueuedDownloadBatch | null> {
    const ctx = contextBridge.activeContext
    if (!ctx?.sourceId || ctx.local) {
      executionError.value = '仅网盘来源支持批量下载队列'
      return null
    }
    const items =
      candidates && candidates.length
        ? candidates
        : ctx.selectedItems.map(item => ({
            sourceId: ctx.sourceId!,
            fileId: item.fileId,
            name: item.name,
            isDir: item.isDir,
            size: Math.max(0, Number(item.sizeBytes) || 0),
          }))
    executionError.value = null
    const batch = await queueConditionalBatchDownload({
      accountId: ctx.sourceId,
      candidates: items,
      destination,
    })
    downloadBatches.value = [batch, ...downloadBatches.value].slice(0, 10)
    workspaceRightTab.value = 'evidence'
    return batch
  }

  async function handoffToMainAgent(
    seed: AgentHandoffSeed,
    options?: { autoSendPrompt?: boolean; externalWindowOnly?: boolean },
  ): Promise<void> {
    const autoSendPrompt = options?.autoSendPrompt ?? Boolean(seed.prompt)
    const context = contextBridge.parsePersistedContext(seed.boundContextJson)
    if (context) contextBridge.bindExplicitContext(context)
    if (isNative()) {
      const event = await handoffAgentSession(seed)
      if (options?.externalWindowOnly) {
        return
      }
      // A native cross-window event may arrive before the IPC reply.
      // Whichever path claimed this session owns its initial prompt.
      if (handledHandoffSessions.has(event.session.id)) return
      handledHandoffSessions.add(event.session.id)
      sessions.value = [event.session, ...sessions.value.filter(s => s.id !== event.session.id)]
      await selectSession(event.session.id)
      requestOpenWorkspace({ sessionId: event.session.id })
      if (autoSendPrompt && seed.prompt) {
        await sendPrompt(seed.prompt, { sessionId: event.session.id, preferredMode: 'workspace' })
      }
      return
    }
    if (!options?.externalWindowOnly && autoSendPrompt && seed.prompt) {
      await sendPrompt(seed.prompt, { preferredMode: 'workspace' })
    }
  }

  async function init(): Promise<void> {
    if (initialized.value) return
    initialized.value = true
    await Promise.all([
      refreshModelStatus(),
      refreshSessions(),
      refreshSummary(),
      refreshRecipesAndSchedules(),
      refreshIndexStats(),
      refreshRelayJobs(),
    ])
    if (sessions.value.length > 0 && !activeSessionId.value) {
      await selectSession(sessions.value[0]!.id)
    }
    if (!handoffUnlisten) {
      handoffUnlisten = await subscribeAgentHandoff(event => {
        if (handledHandoffSessions.has(event.session.id)) return
        handledHandoffSessions.add(event.session.id)
        const ctx = contextBridge.parsePersistedContext(event.session.boundContextJson)
        if (ctx) contextBridge.bindExplicitContext(ctx)
        sessions.value = [event.session, ...sessions.value.filter(s => s.id !== event.session.id)]
        void selectSession(event.session.id).then(() => {
          requestOpenWorkspace({ sessionId: event.session.id })
          if (event.prompt) {
            void sendPrompt(event.prompt, { sessionId: event.session.id, preferredMode: 'workspace' })
          }
        })
      })
    }
    if (!configUnlisten && isNative()) {
      configUnlisten = await listen('intelligence:config-changed', () => {
        void refreshModelStatus(true)
      })
    }
    if (!boxplayerUnlisten && isNative()) {
      boxplayerUnlisten = await listen('boxplayer:changed', () => {
        scoutRevision.value += 1
        void refreshSummary()
      })
    }
    if (!runEventUnlisten) {
      runEventUnlisten = await subscribeAgentRunEvents(event => {
        void refreshSummary()
        if (event.sessionId && event.sessionId === activeSessionId.value) {
          void selectSession(event.sessionId)
        }
      })
    }
    if (!dirtyUnlisten) {
      dirtyUnlisten = await subscribeDirectoryDirty(payload => {
        lastDirtyScope.value = payload
        directoryDirtyRevision.value += 1
      })
    }
    if (!scheduleDueUnlisten) {
      scheduleDueUnlisten = await subscribeAgentScheduleDue(event => {
        // Hard NA-P3.5 safety contract: scheduled triggers only queue pending-approval Diff notices; never execute writes.
        if (!pendingScheduleAlerts.value.some(item => item.scheduleId === event.scheduleId && item.slotKey === event.slotKey)) {
          pendingScheduleAlerts.value = [event, ...pendingScheduleAlerts.value].slice(0, 10)
        }
        void refreshRecipesAndSchedules()
      })
    }
    if (!relayUpdatedUnlisten) {
      relayUpdatedUnlisten = await subscribeRelayUpdated(job => {
        const exists = relayJobs.value.some(item => item.id === job.id)
        relayJobs.value = exists
          ? relayJobs.value.map(item => (item.id === job.id ? job : item))
          : [job, ...relayJobs.value].slice(0, 100)
      })
    }
    if (!mcpApprovalUnlisten) {
      mcpApprovalUnlisten = await subscribeMcpApprovalRequested(event => {
        if (!mcpApprovalAlerts.value.some(item => item.planId === event.planId)) {
          mcpApprovalAlerts.value = [event, ...mcpApprovalAlerts.value].slice(0, 10)
        }
        void refreshSessions().then(() => selectSession(event.sessionId))
        requestOpenWorkspace({ tab: 'staging', sessionId: event.sessionId })
        void refreshSummary()
      })
    }
    if (!summaryTimer) {
      summaryTimer = setInterval(() => {
        void refreshSummary()
      }, 15000)
    }
  }

  function dispose(): void {
    handoffUnlisten?.()
    handoffUnlisten = null
    configUnlisten?.()
    configUnlisten = null
    boxplayerUnlisten?.()
    boxplayerUnlisten = null
    runEventUnlisten?.()
    runEventUnlisten = null
    dirtyUnlisten?.()
    dirtyUnlisten = null
    scheduleDueUnlisten?.()
    scheduleDueUnlisten = null
    relayUpdatedUnlisten?.()
    relayUpdatedUnlisten = null
    mcpApprovalUnlisten?.()
    mcpApprovalUnlisten = null
    if (summaryTimer) {
      clearInterval(summaryTimer)
      summaryTimer = null
    }
  }

  return {
    initialized,
    sessions,
    activeSessionId,
    activeSession,
    activeDetail,
    activeMessages,
    branchLeaves,
    selectedBranchId,
    selectMessageBranch,
    activeHandles,
    activePreview,
    activePlan,
    activePlanActions,
    activePlanReceipts,
    activePlanRun,
    activeSelectedActionIds,
    pendingStagingCount,
    activeDraft,
    activeModel,
    availableByokModels,
    activeProviderOverrideId,
    recipes,
    schedules,
    recipeManagerOpen,
    pendingScheduleAlerts,
    mcpApprovalAlerts,
    indexStats,
    relayJobs,
    lastRescanNotice,
    lastUploadResult,
    activeSummary,
    scoutUnreadNotifications,
    scoutActiveRunCount,
    scoutRevision,
    directoryDirtyRevision,
    lastDirtyScope,
    downloadBatches,
    executionBusy,
    executionError,
    lastPlanReport,
    totalBadgeCount,
    drawerOpen,
    drawerWidth,
    workspaceRightTab,
    workspaceRightOpen,
    loadingDetail,
    isRunning,
    openWorkspaceSignal,
    setDrawerWidth,
    setSessionProviderOverride,
    refreshModelStatus,
    refreshRecipesAndSchedules,
    refreshIndexStats,
    clearSourceIndex,
    refreshRelayJobs,
    pauseRelay,
    resumeRelay,
    cancelRelay,
    dismissMcpApprovalAlert,
    openMcpApprovalSession,
    saveRecipe,
    removeRecipe,
    saveSchedule,
    removeSchedule,
    triggerScheduleNow,
    refreshSummary,
    refreshSessions,
    selectSession,
    createSession,
    ensureActiveSession,
    toggleContextLock,
    archiveSession,
    requestOpenWorkspace,
    expandToWorkspace,
    stopActiveRun,
    sendPrompt,
    runQuickChip,
    previewStagingDryRun,
    runOrganizeRecipe,
    runDocInsight,
    runHygieneRecipe,
    runMediaRepairRecipe,
    runIncrementalUpload,
    runRecipeRecord,
    openScheduleDueDiff,
    dismissScheduleAlert,
    togglePlanActionSelection,
    setPlanActionSelectionBulk,
    executeCurrentPlan,
    reconcileCurrentPlan,
    undoCurrentPlan,
    queueDownloadFromContext,
    handoffToMainAgent,
    init,
    dispose,
  }
})
