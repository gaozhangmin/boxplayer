import type { AgentPlanPreviewItem, OrganizeRecipeKind, PlanCreateActionInput } from '../types'
import { isHeadlessWriteSupported, isReadOnlyProvider, type NormalizedListingItem } from '../tools/readTools'

export interface OrganizeDiffOutput {
  recipe: OrganizeRecipeKind
  title: string
  summary: string
  riskSummary: string
  writable: boolean
  headlessSupported: boolean
  capabilityNotice: string | null
  actions: PlanCreateActionInput[]
  displayItems: AgentPlanPreviewItem[]
}

const VIDEO_EXT = new Set(['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'ts', 'm2ts', 'rmvb'])
const SUB_EXT = new Set(['srt', 'ass', 'ssa', 'vtt', 'sub'])
const JUNK_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])
const JUNK_NAME_RE = /(?:^sample[-._\s]|^rarbg|网站推广|公众号|扫码关注|\.url$|\.html?$|\.apk$)/i

function splitExt(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return { base: name, ext: '' }
  return { base: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() }
}

export function extractEpisodeCode(name: string): { season: number; episode: number } | null {
  const se = name.match(/S(\d{1,2})\s*[.\-_ ]*E(\d{1,3})/i)
  if (se?.[1] && se?.[2]) {
    return { season: Number(se[1]), episode: Number(se[2]) }
  }
  const ch = name.match(/(?:第\s*(\d{1,2})\s*季\s*)?第\s*(\d{1,3})\s*[集话期]/)
  if (ch?.[2]) {
    return { season: ch[1] ? Number(ch[1]) : 1, episode: Number(ch[2]) }
  }
  const ep = name.match(/\bEP?(\d{1,3})\b/i) || name.match(/(?:^|[\s._\-[])(\d{2,3})(?:[\]\s._v]|$)/)
  if (ep?.[1]) {
    const n = Number(ep[1])
    if (n > 0 && n <= 300) return { season: 1, episode: n }
  }
  return null
}

function cleanShowPrefix(folderName: string | undefined | null, fallbackName: string): string {
  const raw = (folderName || fallbackName || 'Media').replace(/\.[^.]+$/, '')
  const cleaned = raw
    .replace(/\bS\d{1,2}E\d{1,3}.*/i, '')
    .replace(/\b(?:4K|2160p|1080p|720p|x264|x265|HEVC|H\.265|WEB-DL|BluRay|HDR).*$/i, '')
    .replace(/[._]+/g, ' ')
    .trim()
  return cleaned || 'Show'
}

export function extractMovieTitleYear(name: string): { title: string; year: string | null } {
  const { base } = splitExt(name)
  const yearMatch = base.match(/(19\d{2}|20\d{2})/)
  const year = yearMatch?.[1] ?? null
  let cut = yearMatch ? base.slice(0, yearMatch.index) : base
  cut = cut
    .replace(/\b(?:2160p|1080p|720p|4K|WEB-DL|BluRay|x265|x264|HEVC|AAC).*$/i, '')
    .replace(/[._[\]()（）]+/g, ' ')
    .trim()
  return { title: cut || base, year }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function buildOrganizeDiffPlan(input: {
  recipe: OrganizeRecipeKind
  runId: string
  sourceId: string
  providerId: string
  folderId: string
  folderName?: string
  showTitleOverride?: string
  items: NormalizedListingItem[]
}): OrganizeDiffOutput {
  const writable = !isReadOnlyProvider(input.providerId)
  const headlessSupported = isHeadlessWriteSupported(input.providerId)
  const capabilityNotice = !writable
    ? `${input.providerId} 为只读挂载来源，仅支持生成整理预览方案，禁止执行写入。`
    : !headlessSupported
      ? `${input.providerId} 暂未接入无界面 DriveOperator，可预览命名建议，执行需在文件管理器手工完成。`
      : null

  const existingFolderByName = new Map(
    input.items.filter(i => i.isDir).map(i => [i.name.trim(), i]),
  )
  const usedNames = new Set(input.items.map(i => i.name.toLowerCase()))
  const actions: PlanCreateActionInput[] = []
  const displayItems: AgentPlanPreviewItem[] = []
  const createdFolderKeys = new Map<string, string>()

  const driveId = input.items[0]?.driveId || input.sourceId
  const scopeJson = JSON.stringify({
    sourceId: input.sourceId,
    providerId: input.providerId,
    driveId,
    parentId: input.folderId,
  })

  const ensureFolderAction = (folderTitle: string) => {
    const existing = existingFolderByName.get(folderTitle)
    if (existing) {
      return { existedId: existing.fileId, dirKey: undefined as string | undefined }
    }
    if (createdFolderKeys.has(folderTitle)) {
      return { existedId: undefined, dirKey: createdFolderKeys.get(folderTitle)! }
    }
    const dirKey = `mkdir:${folderTitle}`
    createdFolderKeys.set(folderTitle, dirKey)
    actions.push({
      kind: 'mkdir',
      permissionLevel: 'L2',
      selectedByUser: writable,
      sourceHandleId: null,
      targetScopeJson: scopeJson,
      paramsJson: JSON.stringify({ parentId: input.folderId, name: folderTitle, dirKey }),
      idempotencyKey: `${input.runId}:mkdir:${folderTitle}`,
    })
    displayItems.push({
      actionType: 'mkdir',
      targetLabel: folderTitle,
      proposedSummary: `新建目录「${folderTitle}」`,
      riskLevel: writable ? 'L2' : 'L3',
      allowed: writable,
      blockedReason: writable ? null : '只读来源禁止新建目录',
    })
    return { existedId: undefined, dirKey }
  }

  if (input.recipe === 'clean_junk') {
    for (const item of input.items) {
      const lower = item.name.toLowerCase()
      const isJunk =
        JUNK_NAMES.has(lower) ||
        JUNK_NAME_RE.test(item.name) ||
        (!item.isDir && item.size === 0) ||
        (!item.isDir && item.size < 256 * 1024 && /\.(txt|url|html?|nfo)$/i.test(item.name))
      if (!isJunk || !item.handleId) continue
      actions.push({
        kind: 'trash',
        permissionLevel: 'L3',
        selectedByUser: false,
        sourceHandleId: item.handleId,
        targetScopeJson: scopeJson,
        paramsJson: JSON.stringify({ fileId: item.fileId, beforeName: item.name }),
        idempotencyKey: `${input.runId}:trash:${item.fileId}`,
      })
      displayItems.push({
        actionType: 'trash',
        handleId: item.handleId,
        targetLabel: item.name,
        proposedSummary: `移入回收站：${item.name}（L3 可恢复，默认不勾选需二次确认）`,
        riskLevel: 'L3',
        allowed: writable,
        blockedReason: writable ? null : '只读来源禁止移入回收站',
      })
    }
  } else if (input.recipe === 'archive_movies') {
    const mediaFiles = input.items.filter(item => {
      if (item.isDir || !item.handleId) return false
      const { ext } = splitExt(item.name)
      return VIDEO_EXT.has(ext) || SUB_EXT.has(ext)
    })
    for (const item of mediaFiles) {
      const { ext } = splitExt(item.name)
      const parsed = extractMovieTitleYear(item.name)
      const folderName = parsed.year ? `${parsed.title} (${parsed.year})` : parsed.title
      const folder = ensureFolderAction(folderName)
      const canonicalName = `${folderName}.${ext}`
      if (canonicalName !== item.name && !usedNames.has(canonicalName.toLowerCase())) {
        usedNames.add(canonicalName.toLowerCase())
        actions.push({
          kind: 'rename',
          permissionLevel: 'L2',
          selectedByUser: writable,
          sourceHandleId: item.handleId!,
          targetScopeJson: scopeJson,
          paramsJson: JSON.stringify({ fileId: item.fileId, newName: canonicalName, beforeName: item.name }),
          idempotencyKey: `${input.runId}:rename:${item.fileId}:${canonicalName}`,
        })
        displayItems.push({
          actionType: 'rename',
          handleId: item.handleId,
          targetLabel: item.name,
          proposedSummary: `重命名：${item.name} → ${canonicalName}`,
          riskLevel: 'L2',
          allowed: writable,
          blockedReason: writable ? null : '只读来源禁止重命名',
        })
      }
      actions.push({
        kind: 'move',
        permissionLevel: 'L2',
        selectedByUser: writable,
        sourceHandleId: item.handleId!,
        targetScopeJson: scopeJson,
        paramsJson: JSON.stringify(
          folder.existedId
            ? { fileId: item.fileId, targetParentId: folder.existedId, targetFolderName: folderName }
            : { fileId: item.fileId, targetDirRef: folder.dirKey, targetFolderName: folderName },
        ),
        idempotencyKey: `${input.runId}:move:${item.fileId}:${folderName}`,
      })
      displayItems.push({
        actionType: 'move',
        handleId: item.handleId,
        targetLabel: item.name,
        proposedSummary: `归档移动至「${folderName}/」`,
        riskLevel: 'L2',
        allowed: writable,
        blockedReason: writable ? null : '只读来源禁止移动',
      })
    }
  } else {
    // organize_tv or rename_episodes
    const showPrefix =
      input.showTitleOverride?.trim() || cleanShowPrefix(input.folderName, input.items[0]?.name || 'Show')
    const episodeByFile = new Map<string, { season: number; episode: number; ext: string }>()
    for (const item of input.items) {
      if (item.isDir || !item.handleId) continue
      const { ext } = splitExt(item.name)
      if (!VIDEO_EXT.has(ext) && !SUB_EXT.has(ext)) continue
      const ep = extractEpisodeCode(item.name)
      if (!ep) continue
      episodeByFile.set(item.fileId, { ...ep, ext })
    }

    for (const item of input.items) {
      const info = episodeByFile.get(item.fileId)
      if (!info || !item.handleId) continue
      const seasonFolder = `Season ${pad2(info.season)}`
      const targetName = `${showPrefix} - S${pad2(info.season)}E${pad2(info.episode)}.${info.ext}`

      const folderRef = input.recipe === 'organize_tv' ? ensureFolderAction(seasonFolder) : null
      if (targetName !== item.name && !usedNames.has(targetName.toLowerCase())) {
        usedNames.add(targetName.toLowerCase())
        actions.push({
          kind: 'rename',
          permissionLevel: 'L2',
          selectedByUser: writable,
          sourceHandleId: item.handleId,
          targetScopeJson: scopeJson,
          paramsJson: JSON.stringify({ fileId: item.fileId, newName: targetName, beforeName: item.name }),
          idempotencyKey: `${input.runId}:rename:${item.fileId}:${targetName}`,
        })
        displayItems.push({
          actionType: 'rename',
          handleId: item.handleId,
          targetLabel: item.name,
          proposedSummary: `标准化命名：${item.name} → ${targetName}`,
          riskLevel: 'L2',
          allowed: writable,
          blockedReason: writable ? null : '只读来源禁止重命名',
        })
      }

      if (folderRef) {
        actions.push({
          kind: 'move',
          permissionLevel: 'L2',
          selectedByUser: writable,
          sourceHandleId: item.handleId,
          targetScopeJson: scopeJson,
          paramsJson: JSON.stringify(
            folderRef.existedId
              ? { fileId: item.fileId, targetParentId: folderRef.existedId, targetFolderName: seasonFolder }
              : { fileId: item.fileId, targetDirRef: folderRef.dirKey, targetFolderName: seasonFolder },
          ),
          idempotencyKey: `${input.runId}:move:${item.fileId}:${seasonFolder}`,
        })
        displayItems.push({
          actionType: 'move',
          handleId: item.handleId,
          targetLabel: item.name,
          proposedSummary: `移入季目录「${seasonFolder}/」`,
          riskLevel: 'L2',
          allowed: writable,
          blockedReason: writable ? null : '只读来源禁止移动',
        })
      }
    }
  }

  const l2Count = actions.filter(a => a.permissionLevel === 'L2').length
  const l3Count = actions.filter(a => a.permissionLevel === 'L3').length
  const recipeLabels: Record<OrganizeRecipeKind, string> = {
    organize_tv: '剧集按季整理归档',
    archive_movies: '电影建夹归档',
    clean_junk: '垃圾与样本清理（移入回收站）',
    rename_episodes: '剧集标准化重命名',
  }

  return {
    recipe: input.recipe,
    title: recipeLabels[input.recipe],
    summary: actions.length
      ? `共生成 ${actions.length} 条确定性变更（支持逐项勾选与执行后安全撤销）`
      : '当前目录已符合规范或未匹配到可整理项',
    riskSummary: `L2=${l2Count} / L3=${l3Count}`,
    writable,
    headlessSupported,
    capabilityNotice,
    actions,
    displayItems,
  }
}
