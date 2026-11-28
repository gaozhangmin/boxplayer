export type AgentPreferredMode = 'drawer' | 'workspace'

export type AgentSubagentKind = 'planner' | 'media_scout' | 'organize_diff' | 'doc_insight' | 'mcp_external'

export type AgentRunStatus =
  | 'planning'
  | 'awaiting_approval'
  | 'executing'
  | 'reconciling'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'stale'

export type AgentMessageRole = 'user' | 'assistant' | 'system_note'

export type AgentContextKind =
  | 'files_root'
  | 'files_dir'
  | 'source_manager'
  | 'global_search'
  | 'media_detail'
  | 'acquisition_console'

export interface AgentSelectedItemSnapshot {
  fileId: string
  name: string
  isDir: boolean
  sizeBytes?: number
  ext?: string
}

export interface AgentMediaSeed {
  tmdbId?: number | null
  mediaType?: 'movie' | 'tv'
  title: string
  seasonNumber?: number | null
  missingEpisodes?: string[]
  sourceId?: string | null
  folderPath?: string | null
  keywords?: string[]
}

export interface AgentContextSnapshot {
  kind: AgentContextKind
  sourceId: string | null
  providerId: string | null
  sourceName?: string | null
  local?: boolean
  folderId: string | null
  folderName: string | null
  breadcrumbs?: Array<{ fileId: string; name: string }>
  selectedItems: AgentSelectedItemSnapshot[]
  searchQuery?: string
  searchHitSummary?: string[]
  mediaSeed?: AgentMediaSeed
  updatedAt: string
}

export interface AgentQuickChip {
  id: string
  label: string
  prompt: string
  kind: 'query' | 'scout' | 'plan_preview' | 'handoff'
}

export interface AgentPlanPreviewItem {
  actionType: string
  handleId?: string
  targetLabel?: string
  proposedSummary: string
  riskLevel: 'L0' | 'L1' | 'L2' | 'L3' | 'L4'
  allowed: boolean
  blockedReason?: string | null
}

export type AgentMessagePart =
  | { type: 'text'; text: string }
  | { type: 'document-references'; references: Array<{ fileName: string; location: string; sectionTitle: string; snippet: string }> }
  | { type: 'media-references'; references: Array<{ tmdbId: number; mediaType: 'movie' | 'tv'; title: string; year: string; posterPath?: string; beforeName?: string; proposedName?: string }> }
  | { type: 'tool-call'; callId: string; toolName: string; argsSummary: string }
  | { type: 'tool-result'; callId: string; toolName: string; trust: 'untrusted' | 'trusted'; summary: string; handleCount?: number }
  | {
      type: 'plan-preview'
      previewOnly: boolean
      planId?: string
      planHash?: string
      runId: string
      summary: string
      items: AgentPlanPreviewItem[]
    }
  | { type: 'scout-summary'; title: string; subtitle: string; runCount?: number; notificationCount?: number }
  | { type: 'model-guide'; reason: 'unconfigured' | 'pro_required' | 'provider_missing'; message: string; availableHints?: string[] }
  | { type: 'error'; message: string; code?: string }
  | { type: 'note'; text: string }

export interface ActiveModelDescriptor {
  configured: boolean
  source: 'byok' | 'boxplayer-cloud' | 'none'
  providerId: string
  /** Optional explicit provider ID forwarded to Rust gateway via X-BoxPlayer-Provider-Id. */
  providerOverrideId?: string | null
  label: string
  modelId: string
  apiFormat: string
  proRequired: boolean
  proSatisfied: boolean
  explicitCloudBinding?: boolean
  reason?: 'unconfigured' | 'pro_required' | 'provider_missing'
  availableByokHints: string[]
}

export interface AgentSessionRecord {
  id: string
  title: string
  preferredMode: string
  boundContextJson: string | null
  contextLocked: boolean
  createdAt: number
  updatedAt: number
  archivedAt: number | null
}

export interface AgentMessageRecord {
  id: string
  sessionId: string
  parentId: string | null
  role: string
  partsJson: string
  modelId: string | null
  tokenUsageJson: string | null
  createdAt: number
}

export interface AgentRunRecord {
  id: string
  sessionId: string
  recipeId: string | null
  subagentKind: string
  status: string
  accountIdentitiesJson: string
  errorCode: string | null
  errorMessage: string | null
  startedAt: number
  finishedAt: number | null
}

export interface AgentPlanRecord {
  id: string
  runId: string
  planHash: string
  title: string
  summary: string
  riskSummary: string
  status: string
  createdAt: number
  approvedAt: number | null
}

export interface AgentPlanActionRecord {
  id: string
  planId: string
  seq: number
  kind: string
  permissionLevel: string
  selectedByUser: boolean
  sourceHandleId: string | null
  targetScopeJson: string | null
  paramsJson: string
  inverseOpJson: string | null
  idempotencyKey: string
}

export interface AgentActionReceiptRecord {
  id: string
  actionId: string
  runId: string
  idempotencyKey: string
  status: string
  preflightSnapshotJson: string | null
  verificationJson: string | null
  errorMessage: string | null
  executedAt: number
  settledAt: number | null
}

export interface AgentSessionDetail {
  session: AgentSessionRecord
  messages: AgentMessageRecord[]
  runs: AgentRunRecord[]
  plans: AgentPlanRecord[]
  actions: AgentPlanActionRecord[]
  receipts: AgentActionReceiptRecord[]
}

export interface AgentResourceHandle {
  handleId: string
  runId: string
  sourceId: string
  accountId: string
  accountIdentity: string
  providerId: string
  driveId: string
  fileId: string
  parentId: string
  name: string
  isDir: boolean
  size: number
  modified: number | null
  contentHash: string | null
  issuedAt: number
}

export interface HandleIssueItem {
  sourceId: string
  driveId: string
  fileId: string
  parentId: string
  name: string
  isDir: boolean
  size: number
  modified: number | null
  contentHash: string | null
}

export interface PlanPreviewActionInput {
  kind: string
  permissionLevel: string
  sourceHandleId: string | null
  paramsJson: string
}

export interface PlanPreviewReceipt {
  runId: string
  planHash: string
  actionCount: number
}

export interface AgentActiveSummary {
  awaitingApprovalPlans: number
  reconcilingRuns: number
  planningRuns: number
}

export interface AgentHandoffSeed {
  title: string
  prompt?: string | null
  preferredMode?: AgentPreferredMode | null
  boundContextJson: string
}

export interface AgentHandoffEvent {
  session: AgentSessionRecord
  prompt: string | null
}

export type AgentWorkspaceRightTab = 'staging' | 'acquisition' | 'evidence' | 'references'

export interface SecondaryDriveTargetInput {
  targetUserId: string
  targetDriveId: string
  targetPlatform: string
  targetParentFileId: string
}

export interface WorkMessageView {
  results?: Array<{episode:string;outcome:'replaced'|'not_found';note:string;sizeBytes?:number}>
  id: string
  titleKey: string
  drive: string
  body: string
  episodeTags: string[]
  status: 'pending' | 'processing' | 'done' | 'withdrawn'
  urgent: boolean
  runId: string | null
  createdAt: string
  processedAt: string | null
}

export interface RejectedResourceView {
  id: string
  titleKey: string
  titleName: string | null
  episode: string
  label: string
  sizeBytes: number | null
  reason: string
  createdAt: string
}

export interface AgentMemoryItemView {
  id: string
  scope: 'title' | 'global'
  titleKey: string | null
  titleName: string | null
  name: string
  description: string
  kind: string
  body: string
  provider: string | null
  updatedAt: string
}

export interface StagingCleanupReport {
  scannedDrives: number
  removed: number
  removedUntracked: number
  queued: number
  skippedDeep: number
  skippedUnmatched: number
  notRemoved: number
}

export interface PlatformCapabilityItem {
  platform: string
  brand: string
  label: string
  status: 'enabled' | 'deferred'
  reason?: string
}

export interface PlanCreateActionInput {
  kind: 'mkdir' | 'move' | 'rename' | 'trash' | 'import_share' | 'download' | 'scan_library' | 'acquire_media'
  permissionLevel: 'L1' | 'L2' | 'L3'
  selectedByUser?: boolean
  sourceHandleId?: string | null
  targetScopeJson?: string | null
  paramsJson: string
  idempotencyKey?: string
}

export interface CreatePlanInput {
  runId: string
  title: string
  summary: string
  riskSummary: string
  actions: PlanCreateActionInput[]
}

export interface PlanCreateReceipt {
  plan: AgentPlanRecord
  actions: AgentPlanActionRecord[]
}

export interface PlanExecutionReport {
  planId: string
  runId: string
  runStatus: AgentRunStatus | 'undone'
  receipts: AgentActionReceiptRecord[]
}

export interface AgentRunEventPayload {
  type: 'run_status_changed' | 'subagent_progress' | 'plan_ready' | 'action_settled'
  runId: string
  sessionId?: string
  planId?: string
  planHash?: string
  diffCount?: number
  status?: string
}

export interface DirectoryDirtyPayload {
  sourceId: string
  driveId: string
  affectedParentIds: string[]
}

export type OrganizeRecipeKind =
  | 'organize_tv'
  | 'archive_movies'
  | 'clean_junk'
  | 'rename_episodes'

export interface BatchDownloadCandidate {
  sourceId: string
  fileId: string
  name: string
  isDir: boolean
  size: number
}

export interface QueuedDownloadBatch {
  id: string
  accountId: string
  accountName: string
  destination: string
  downloadIds: string[]
  createdAt: number
}

export type AgentModelTier = 'fast' | 'balanced' | 'strong'

export interface AgentRecipeRecord {
  id: string
  slug: string
  title: string
  description: string
  schemaJson: string
  defaultModelTier: AgentModelTier
  providerId: string | null
  allowedToolsJson: string
  isBuiltin: boolean
  updatedAt: number
}

export interface UpsertRecipeInput {
  id?: string | null
  slug: string
  title: string
  description: string
  schemaJson: string
  defaultModelTier?: AgentModelTier
  providerId?: string | null
  allowedToolsJson: string
}

export interface AgentScheduleRecord {
  id: string
  recipeId: string
  scopeJson: string
  cronSlotsJson: string
  enabled: boolean
  lastRunAt: number | null
  nextRunAt: number | null
  lastSlotKey: string | null
}

export interface UpsertScheduleInput {
  id?: string | null
  recipeId: string
  scopeJson: string
  cronSlotsJson: string
  enabled?: boolean
}

export interface AgentScheduleDueEvent {
  scheduleId: string
  recipeId: string
  recipeSlug: string
  recipeTitle: string
  providerId: string | null
  defaultModelTier: AgentModelTier
  scopeJson: string
  slotKey: string
  triggeredAt: number
  diffOnly: boolean
  manual: boolean
}

export interface ByokProviderOption {
  id: string
  providerSetting: string
  name: string
  modelId: string
  apiFormat: string
  supportsEmbedding: boolean
  isCloud: boolean
}

export type UploadConflictStrategy = 'refuse' | 'overwrite' | 'ignore' | 'auto_rename'

export interface IncrementalUploadItem {
  path: string
  name: string
  size?: number
  reason?: string
}

export interface IncrementalUploadResult {
  accountId: string
  accountName: string
  providerId: string
  parent: string
  conflict: UploadConflictStrategy
  toUpload: IncrementalUploadItem[]
  skippedExisting: IncrementalUploadItem[]
  queuedJobIds: string[]
  dryRun: boolean
  summary: string
}

export interface IndexEntryInput {
  sourceId: string
  driveId: string
  fileId: string
  parentId: string
  name: string
  isDir: boolean
  size: number
  modified: number | null
  contentHash: string | null
}

export interface IndexedDriveEntry {
  entryKey: string
  sourceId: string
  driveId: string
  fileId: string
  parentId: string
  name: string
  ext: string
  isDir: boolean
  size: number
  modified: number | null
  contentHash: string | null
  indexedAt: number
}

export interface IndexSearchQuery {
  query: string
  sourceId?: string | null
  ext?: string | null
  minSize?: number | null
  onlyDirs?: boolean
  limit?: number
}

export interface IndexSearchResult {
  entries: IndexedDriveEntry[]
  elapsedMs: number
  totalIndexed: number
  requiresLivePreflight: boolean
}

export interface SourceIndexStats {
  sourceId: string
  entryCount: number
  dirCount: number
  totalBytes: number
  lastIndexedAt: number
}

export interface CreateRelayJobInput {
  sourceAccountId: string
  sourceFileId: string
  sourceName: string
  expectedSize: number
  expectedSha256?: string | null
  targetAccountId: string
  targetParentId: string
  conflict?: UploadConflictStrategy
}

export interface AgentRelayJob {
  id: string
  sourceAccountId: string
  sourceProviderId: string
  sourceFileId: string
  sourceName: string
  expectedSize: number
  expectedSha256: string | null
  targetAccountId: string
  targetProviderId: string
  targetParentId: string
  conflict: string
  stage: 'queued' | 'downloading' | 'verifying' | 'uploading' | 'cleaning' | 'completed' | 'paused' | 'failed' | 'cancelled'
  stagingPath: string
  downloadTaskId: string | null
  uploadJobId: string | null
  verifiedSize: number | null
  verifiedSha256: string | null
  errorMessage: string | null
  createdAt: number
  updatedAt: number
}

export interface McpServerStatus {
  enabled: boolean
  running: boolean
  bindAddr: string | null
  port: number | null
  pairingToken: string | null
  pendingApprovals: number
}

export interface McpApprovalRequestedEvent {
  sessionId: string
  runId: string
  planId: string
  planHash: string
  title: string
  summary: string
  actionCount: number
  clientName: string
}
