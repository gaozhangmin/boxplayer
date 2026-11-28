import { electronProviderCapabilities } from '@/features/files/adapters/providerCapabilities'
import type { Account } from '@/features/sources/contracts'
import {
  isHeadlessWriteSupported,
  isReadOnlyProvider,
  type NormalizedListingItem,
} from '../tools/readTools'
import type { AgentPlanPreviewItem, PlanCreateActionInput } from '../types'

export const DEFAULT_LARGE_FILE_THRESHOLD_BYTES = 2 * 1024 * 1024 * 1024 // 2 GiB

export interface HygieneHashResult {
  handleId: string
  sha256: string | null
  unknownReason: string | null
}

export interface DuplicateGroupReport {
  contentHash: string
  keep: NormalizedListingItem
  duplicates: NormalizedListingItem[]
  reclaimableBytes: number
}

export interface HygieneDiffOutput {
  title: string
  summary: string
  riskSummary: string
  trashSupported: boolean
  writable: boolean
  capabilityNotice: string | null
  verifiedFileCount: number
  unverifiedFiles: Array<{ fileId: string; name: string; reason: string }>
  duplicateCheckComplete: boolean
  duplicateGroups: DuplicateGroupReport[]
  largeFiles: NormalizedListingItem[]
  emptyDirs: NormalizedListingItem[]
  reclaimableBytes: number
  markdownReport: string
  actions: PlanCreateActionInput[]
  displayItems: AgentPlanPreviewItem[]
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${bytes} B`
}

/**
 * Capability gate: Recycle Bin (`trash.move`) must be explicitly supported by the provider AND
 * headless execution must be available; otherwise no L3 trash action may be emitted (and L4 permanent
 * deletion is NEVER offered).
 */
export function supportsRecycleBinTrash(
  providerId: string | null | undefined,
  account?: Pick<Account, 'providerId'> | null,
): boolean {
  if (!providerId) return false
  if (providerId === 'local') return true
  if (isReadOnlyProvider(providerId)) return false
  if (!isHeadlessWriteSupported(providerId)) return false
  const caps = electronProviderCapabilities(
    account || ({ providerId: providerId as Account['providerId'] }),
  )
  return caps?.operations['trash.move'] === true
}

export function buildHygieneDiffPlan(input: {
  runId: string
  sourceId: string
  providerId: string
  account?: Pick<Account, 'providerId'> | null
  folderId: string
  folderName?: string
  items: NormalizedListingItem[]
  /** Optional map of directory fileId -> direct child count (0 means confirmed empty directory). */
  childCountsByDirId?: Record<string, number>
  largeFileThresholdBytes?: number
  /** Fresh run-bound SHA-256 results from native; listing contentHash is never proof. */
  hashResults?: HygieneHashResult[]
}): HygieneDiffOutput {
  const threshold = input.largeFileThresholdBytes ?? DEFAULT_LARGE_FILE_THRESHOLD_BYTES
  const trashSupported = supportsRecycleBinTrash(input.providerId, input.account)
  const capabilityNotice = trashSupported
    ? null
    : `Agent 尚未接入 ${input.providerId} 的可恢复回收站（trash.move），或该来源为只读：已自动排除全部清理写操作，严禁降级为永久删除（L4）。`

  const verifiedHashes = new Map((input.hashResults || []).map(result => [result.handleId, result]))
  const unverifiedFiles: HygieneDiffOutput['unverifiedFiles'] = []
  let verifiedFileCount = 0
  const filesByHash = new Map<string, NormalizedListingItem[]>()
  const largeFiles: NormalizedListingItem[] = []
  const emptyDirs: NormalizedListingItem[] = []

  for (const item of input.items) {
    if (item.isDir) {
      if (input.childCountsByDirId && input.childCountsByDirId[item.fileId] === 0) {
        emptyDirs.push(item)
      }
      continue
    }
    if (item.size >= threshold) {
      largeFiles.push(item)
    }
    const result = item.handleId ? verifiedHashes.get(item.handleId) : undefined
    const hash = input.providerId === item.providerId && input.sourceId === item.sourceId && result?.sha256
      && !result.unknownReason && /^[a-f0-9]{64}$/i.test(result.sha256) ? result.sha256.toLowerCase() : null
    if (hash) {
      verifiedFileCount += 1
      const key = `${hash}:${item.size}`
      const bucket = filesByHash.get(key) || []
      bucket.push(item)
      filesByHash.set(key, bucket)
    } else {
      unverifiedFiles.push({ fileId: item.fileId, name: item.name, reason: result?.unknownReason || '未取得本轮实时 SHA-256（来源暂不支持/超限/缺少句柄）' })
    }
  }

  largeFiles.sort((a, b) => b.size - a.size)

  const duplicateGroups: DuplicateGroupReport[] = []
  const actions: PlanCreateActionInput[] = []
  const displayItems: AgentPlanPreviewItem[] = []
  const driveId = input.items[0]?.driveId || input.sourceId
  const scopeJson = JSON.stringify({
    sourceId: input.sourceId,
    providerId: input.providerId,
    driveId,
    parentId: input.folderId,
  })

  let reclaimableBytes = 0

  for (const [key, group] of filesByHash.entries()) {
    const contentHash = key.split(':')[0]!
    if (group.length < 2) continue
    // Keep newest modified (falling back to largest size, then stable name order).
    const sorted = [...group].sort((a, b) => {
      const modDiff = (b.modified ?? 0) - (a.modified ?? 0)
      if (modDiff !== 0) return modDiff
      if (b.size !== a.size) return b.size - a.size
      return a.name.localeCompare(b.name)
    })
    const keep = sorted[0]!
    const duplicates = sorted.slice(1)
    const groupReclaim = duplicates.reduce((sum, f) => sum + f.size, 0)
    reclaimableBytes += groupReclaim
    duplicateGroups.push({ contentHash, keep, duplicates, reclaimableBytes: groupReclaim })

    for (const dup of duplicates) {
      if (!dup.handleId || !keep.handleId) continue
      displayItems.push({
        actionType: 'trash',
        handleId: dup.handleId,
        targetLabel: dup.name,
        proposedSummary: `重复副本移入回收站：${dup.name}（保留最新/最大项「${keep.name}」，可释放 ${formatBytes(dup.size)}，默认不勾选）`,
        riskLevel: 'L3',
        allowed: trashSupported,
        blockedReason: trashSupported ? null : 'Agent 尚未接入当前来源的可恢复回收站（trash.move），已拦截',
      })
      if (trashSupported) {
        actions.push({
          kind: 'trash',
          permissionLevel: 'L3',
          selectedByUser: false, // Hard requirement: L3 trash MUST default unchecked!
          sourceHandleId: dup.handleId,
          targetScopeJson: scopeJson,
          paramsJson: JSON.stringify({
            fileId: dup.fileId,
            beforeName: dup.name,
            reason: 'exact_hash_duplicate',
            keptHandleId: keep.handleId,
            contentSha256: contentHash,
            keptFileId: keep.fileId,
            keptName: keep.name,
            contentHash,
          }),
          idempotencyKey: `${input.runId}:hygiene-dup:${dup.fileId}`,
        })
      }
    }
  }

  for (const dir of emptyDirs) {
    if (!dir.handleId) continue
    displayItems.push({
      actionType: 'trash',
      handleId: dir.handleId,
      targetLabel: dir.name,
      proposedSummary: `空目录移入回收站：${dir.name}/（默认不勾选，需 L3 二次确认）`,
      riskLevel: 'L3',
      allowed: trashSupported,
      blockedReason: trashSupported ? null : 'Agent 尚未接入当前来源的可恢复回收站（trash.move），已拦截',
    })
    if (trashSupported) {
      actions.push({
        kind: 'trash',
        permissionLevel: 'L3',
        selectedByUser: false,
        sourceHandleId: dir.handleId,
        targetScopeJson: scopeJson,
        paramsJson: JSON.stringify({
          fileId: dir.fileId,
          beforeName: dir.name,
          reason: 'empty_directory',
        }),
        idempotencyKey: `${input.runId}:hygiene-empty-dir:${dir.fileId}`,
      })
    }
  }

  const duplicateSummary = unverifiedFiles.length && duplicateGroups.length === 0
    ? `重复检测未完成（${unverifiedFiles.length} 个文件未核验，不能判定无重复）`
    : `${unverifiedFiles.length ? `重复检测未完成（${unverifiedFiles.length} 个文件未核验）；` : ''}已确认 ${duplicateGroups.length} 组重复文件（可释放 ${formatBytes(reclaimableBytes)}）`
  const md: string[] = [
    `### 资产体检报告（${input.folderName || input.sourceId}）`,
    `- 已核验文件：**${verifiedFileCount}** 个；未核验：**${unverifiedFiles.length}** 个。${unverifiedFiles.length ? '重复检测未完成，不能据此判定无重复。' : '当前返回列表的文件摘要均已核验。'}`,
    `- ${duplicateSummary}（仅含已核验范围）`,
    `- 超大文件（≥ ${formatBytes(threshold)}）：**${largeFiles.length}** 个（仅统计提醒，不自动移入回收站）`,
    `- 确认空目录：**${emptyDirs.length}** 个`,
    `- 安全护栏：所有建议均为 **L3 移入回收站且默认不勾选**，绝不触发 L4 永久删除。`,
  ]
  if (unverifiedFiles.length) {
    md.push('', '#### 未核验文件（不作为无重复结论）')
    for (const file of unverifiedFiles.slice(0, 12)) md.push(`- ${file.name}：${file.reason}`)
  }
  if (capabilityNotice) {
    md.push('', `> ⚠️ ${capabilityNotice}`)
  }
  if (duplicateGroups.length > 0) {
    md.push('', '#### 重复文件分组')
    for (const grp of duplicateGroups.slice(0, 12)) {
      md.push(
        `- Hash \`${grp.contentHash.slice(0, 10)}\`：保留 **${grp.keep.name}**，建议回收 ${grp.duplicates.map(d => `\`${d.name}\``).join('、')}`,
      )
    }
  }
  if (largeFiles.length > 0) {
    md.push('', '#### 大文件占用 Top 5')
    for (const f of largeFiles.slice(0, 5)) {
      md.push(`- **${f.name}** — ${formatBytes(f.size)}`)
    }
  }

  return {
    title: '资产体检与重复文件清理',
    summary: `${duplicateSummary}、${largeFiles.length} 个大文件、${emptyDirs.length} 个空目录`,
    riskSummary: trashSupported
      ? `含 ${actions.length} 条 L3 回收站清理项（默认全部未勾选，需手动勾选并二次确认；不含任何 L4 永久删除）`
      : '当前来源不支持回收站，已禁止写入（仅只读报告）',
    trashSupported,
    writable: trashSupported,
    capabilityNotice,
    verifiedFileCount,
    unverifiedFiles,
    duplicateCheckComplete: unverifiedFiles.length === 0,
    duplicateGroups,
    largeFiles,
    emptyDirs,
    reclaimableBytes,
    markdownReport: md.join('\n'),
    actions,
    displayItems,
  }
}
