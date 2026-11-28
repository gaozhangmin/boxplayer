import { chooseTransferPaths } from '@/features/files/drive/transferEntry'
import { snapshot as transferSnapshot, type DownloadRecord, type TransferSnapshot } from '@/features/files/drive/nativeTransfers'
import { driver } from '@/features/sources/drivers'
import type { SourceEntry } from '@/features/sources/contracts'
import { isNative, nativeCall } from '@/platform/native'
import { useFileSourcesStore } from '@/stores/fileSources'
import type { BatchDownloadCandidate, QueuedDownloadBatch } from '../types'

const MAX_EXPAND_FILES = 10000
const MAX_EXPAND_DEPTH = 32

export async function queueConditionalBatchDownload(input: {
  accountId: string
  candidates: BatchDownloadCandidate[]
  destination?: string
  onDestinationPicked?: (path: string) => void
}): Promise<QueuedDownloadBatch> {
  if (!isNative()) {
    throw new Error('批量下载队列仅支持桌面原生环境')
  }
  if (!input.candidates.length) {
    throw new Error('请至少选择一个待下载的文件或目录')
  }
  const sources = useFileSourcesStore()
  const account = sources.accounts.find(a => a.id === input.accountId && a.providerId !== 'boxplayer')
  if (!account) {
    throw new Error(`未找到可下载的网盘账号（${input.accountId}）`)
  }
  if (input.candidates.some(c => c.sourceId !== account.id)) {
    throw new Error('同批下载候选必须来自同一网盘账号')
  }

  let destination = input.destination?.trim() || ''
  if (!destination || !(await nativeCall<boolean>('transfer_destination_allowed', { path: destination }))) {
    const picked = await chooseTransferPaths('destination', () => {
      const stillExists = sources.accounts.some(a => a.id === account.id)
      if (!stillExists) throw new Error('下载来源账号已被移除')
    })
    destination = picked[0] || ''
  }
  if (!destination) {
    throw new Error('未选择允许写入的本地下载目录')
  }
  const allowed = await nativeCall<boolean>('transfer_destination_allowed', { path: destination })
  if (!allowed) {
    throw new Error('目标路径未获系统下载授权，请重新选择本地目录')
  }
  input.onDestinationPicked?.(destination)

  const files: Array<{ id: string; path: string[]; size: number; isDirectory?: boolean }> = []
  const visited = new Set<string>()
  const drv = driver(account)

  async function expandEntry(entry: SourceEntry, prefix: string[], depth: number): Promise<void> {
    if (depth > MAX_EXPAND_DEPTH || files.length >= MAX_EXPAND_FILES) {
      throw new Error('下载目录过深或包含文件超过 10000 项，请分批勾选下载')
    }
    if (visited.has(entry.id)) return
    visited.add(entry.id)

    if (!entry.name || entry.name === '.' || entry.name === '..' || /[\\/\u0000-\u001f]/.test(entry.name)) {
      throw new Error(`包含不安全的下载文件名：${entry.name}`)
    }
    const nextPath = [...prefix, entry.name]
    if (!entry.isDirectory) {
      files.push({
        id: entry.id,
        path: nextPath,
        size: Math.max(0, Math.round(Number(entry.size) || 0)),
      })
      return
    }
    let hasChild = false
    let cursor: string | undefined
    const seenCursors = new Set<string>()
    do {
      const page = await drv.list(account!, entry.id, cursor)
      for (const child of page.entries) {
        hasChild = true
        await expandEntry(child, nextPath, depth + 1)
      }
      cursor = page.nextCursor
      if (cursor) {
        if (seenCursors.has(cursor)) throw new Error('网盘分页游标重复，已停止展开')
        seenCursors.add(cursor)
      }
    } while (cursor)
    if (!hasChild) {
      files.push({ id: entry.id, path: nextPath, size: 0, isDirectory: true })
    }
  }

  for (const item of input.candidates) {
    await expandEntry(
      {
        id: item.fileId,
        name: item.name,
        isDirectory: item.isDir,
        size: item.size,
        playable: false,
      },
      [],
      0,
    )
  }

  if (!files.length) {
    throw new Error('所选项目中没有可入队的下载条目')
  }

  const ids = await nativeCall<string[]>('transfer_download_create', {
    input: {
      accountId: account.id,
      destination,
      files,
    },
  })
  if (!Array.isArray(ids) || !ids.length) {
    throw new Error('原生下载队列未返回有效任务编号')
  }

  return {
    id: `dl_batch_${Date.now()}`,
    accountId: account.id,
    accountName: account.name,
    destination,
    downloadIds: ids,
    createdAt: Date.now(),
  }
}

export async function readDownloadBatchRecords(downloadIds: string[]): Promise<DownloadRecord[]> {
  if (!isNative() || !downloadIds.length) return []
  const snap: TransferSnapshot = await transferSnapshot()
  const wanted = new Set(downloadIds)
  return (snap.downloads || []).filter(item => wanted.has(item.id))
}
