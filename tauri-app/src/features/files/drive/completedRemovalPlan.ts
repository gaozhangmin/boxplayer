import type { IStateDownFile } from './electron/down/downloadTaskModels'

export type RemovalScope = 'picked' | 'filtered' | 'all'
type DownloadHistory = {
  ListDataRaw: IStateDownFile[]
  ListDataShow: IStateDownFile[]
  ListSearchKey: string
}
export type CompletedRemovalPlan = { scope: RemovalScope; filter: string; identities: string[] }
export const canDeleteLocalFile = (row: IStateDownFile) =>
  !row.Info.ariaRemote && !row.Info.offlineProvider && !row.Info.isDir

// Compare stable identities/paths, not presentation order, progress or selection styling.
function identity(row: IStateDownFile) {
  const info = row.Info
  return JSON.stringify([row.DownID, info.user_id, info.drive_id, info.file_id, info.localFilePath,
    info.DownSavePath, info.name, info.size, !!info.isDir, !!info.ariaRemote, info.offlineProvider || ''])
}
export function captureRemovalPlan(state: DownloadHistory, rows: IStateDownFile[], scope: RemovalScope): CompletedRemovalPlan {
  return { scope, filter: state.ListSearchKey, identities: rows.map(identity).sort() }
}
export function stillMatchesRemovalPlan(state: DownloadHistory, ids: string[], plan: CompletedRemovalPlan) {
  if (state.ListSearchKey !== plan.filter || !ids.length || new Set(ids).size !== ids.length) return false
  const picked = new Set(ids)
  const current = plan.scope === 'filtered' ? state.ListDataShow
    : plan.scope === 'all' ? state.ListDataRaw : state.ListDataRaw.filter(row => picked.has(row.DownID))
  if (current.length !== ids.length || current.some(row => !picked.has(row.DownID))) return false
  const identities = current.map(identity).sort()
  return identities.length === plan.identities.length && identities.every((value, i) => value === plan.identities[i])
}
