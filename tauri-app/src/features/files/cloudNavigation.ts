import type {FileSidebarEntry} from './sidebar'
import {sourceCategory} from './sourceOverview'

export const cloudRoute = 'cloud-drives'
export const lastCloudAccountKey = 'tauri.lastCloudAccount'

export function cloudDriveEntries(entries:FileSidebarEntry[], accounts:{id:string;providerId:string}[]) {
  const ids = new Set(accounts.filter(account => account.providerId !== 'boxplayer' && sourceCategory(account.providerId,false) === 'cloud').map(account => account.id))
  return entries.filter(entry => entry.kind === 'drive' && !!entry.sourceId && ids.has(entry.sourceId))
}
export function preferredCloudEntry(entries:FileSidebarEntry[], preferred:string|null) {
  return entries.find(entry => entry.sourceId === preferred) || entries[0]
}
