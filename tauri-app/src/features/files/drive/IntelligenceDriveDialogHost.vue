<script setup lang="ts">
import { markRaw, onMounted, onUnmounted, reactive, ref } from 'vue'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
import { bpToast } from '@/components/bp/BpToast'
import type { Account, SourceEntry } from '@/features/sources/contracts'
import { driver } from '@/features/sources/drivers'
import { useFileSourcesStore } from '@/stores/fileSources'
import { detectShareLink } from '@/features/media/electron/utils/shareLinkDetection'
import DriveDialogs, { type DriveDialog } from './DriveDialogs.vue'
import { directoryRootKeys, remoteDirectoryPath } from './directoryRoots'
import { createRemoteFolder } from './folderMutations'
import { createGuangyaImportWriter } from './guangyaImportWriter'
import { createShareImportSession } from './importShareSession'
import { createShareImportWriter } from './importShareWriter'
import { createPikpakImportWriter } from './pikpakImportWriter'
import { createQuarkImportWriter } from './quarkImportWriter'
import {
  createDriveSettings,
  createDriveTree,
  overrideDrivePane,
  type DrivePanePort,
  type FileStore,
} from './ports'
import type { ShareImportUiPort } from './shareImportUiPorts'
import type { IAliGetFileModel } from './electron/aliapi/alimodels'
import type { DriveOperation } from '../electron/drive/services/agent/providerCapabilityTypes'

const SHARE_IMPORT_PROVIDERS = new Set(['aliyun', 'quark', 'guangya', 'pikpak'])

interface IntelligenceDialogEventDetail {
  kind: 'importShare' | 'selectDirectory'
  url?: string
  password?: string
  sourceId?: string
  type?: string
  id?: string
  callback?: (user: string, drive: string, file: any) => void
  scope?: { user_id?: string; drive_id?: string }
}

const fileSources = useFileSourcesStore()
const dialog = ref<DriveDialog>()
const accountPicker = ref<{
  accounts: Account[]
  url: string
  password: string
} | null>(null)

let activeCleanup: (() => void) | undefined
let sessionEpoch = 0
let disposed = false

function toCloudFileModel(account: Account, sourceId: string, row: SourceEntry, parent: string): IAliGetFileModel {
  if ('electronModel' in row && row.electronModel) {
    const original = row.electronModel as IAliGetFileModel
    const parentId =
      (account.providerId === '115' && original.parent_file_id === '0') ||
      (account.providerId === 'guangya' && ['0', 'guangya_root'].includes(original.parent_file_id)) ||
      (account.providerId === '139' && ['/', '0', 'cloud139_root'].includes(original.parent_file_id))
        ? ''
        : original.parent_file_id
    return { ...original, parent_file_id: parentId }
  }
  const ext = row.isDirectory ? '' : row.name.split('.').at(-1)?.toLowerCase() || ''
  const modified = 'modified' in row ? Number(row.modified) || 0 : 0
  return {
    __v_skip: true,
    file_id: row.id,
    drive_id: sourceId,
    parent_file_id: 'originalParent' in row && typeof row.originalParent === 'string' ? row.originalParent : parent,
    name: row.name,
    namesearch: row.name,
    path: row.id,
    isDir: row.isDirectory,
    ext,
    mime_type: '',
    mime_extension: ext,
    category: row.playable ? 'video' : '',
    icon: row.isDirectory ? 'iconfile-folder' : row.playable ? 'iconfile_video' : 'iconfile-txt',
    size: row.size,
    sizeStr:
      row.size >= 1024 ** 3
        ? (row.size / 1024 ** 3).toFixed(1) + ' GB'
        : row.size >= 1024 ** 2
          ? (row.size / 1024 ** 2).toFixed(1) + ' MB'
          : Math.ceil(row.size / 1024) + ' KB',
    time: modified,
    timeStr: modified ? new Date(modified < 1e12 ? modified * 1000 : modified).toLocaleDateString() : '',
    starred: row.favorite === true,
    description: 'description' in row && typeof row.description === 'string' ? row.description : '',
    thumbnail: '',
  }
}

function closeSession() {
  sessionEpoch++
  dialog.value = undefined
  activeCleanup?.()
  activeCleanup = undefined
}

function openSession(account: Account, start: (epoch: number, port: DrivePanePort, registerCleanup: (fn: () => void) => void) => void) {
  closeSession()
  const epoch = sessionEpoch
  const sourceId = account.id
  const commandRows = new Map<string, IAliGetFileModel>()
  const tree = createDriveTree()
  const settings = createDriveSettings()
  const rootKey = directoryRootKeys[account.providerId] || 'backup_root'
  const rootRow = toCloudFileModel(
    account,
    sourceId,
    { id: rootKey, name: account.name, isDirectory: true, size: 0, playable: false },
    '',
  )
  tree.user_id = sourceId
  tree.drive_id = sourceId
  tree.selectDir = rootRow
  tree.selectDirPath = [rootRow]

  const operations = new Set<DriveOperation>(['files.list', 'files.createFolder'])
  if (SHARE_IMPORT_PROVIDERS.has(account.providerId)) operations.add('share.import')

  let importing: ReturnType<typeof createShareImportSession> | undefined
  const stillCurrent = () => !disposed && epoch === sessionEpoch

  async function list(user: string, drive: string, path: string, validate: () => void = () => {}) {
    validate()
    if (user !== sourceId || drive !== sourceId) throw Error('文件操作来源不匹配')
    const remotePath = remoteDirectoryPath(account.providerId, path)
    let next: string | undefined
    const seen = new Set<string>()
    const files: IAliGetFileModel[] = []
    do {
      validate()
      const result = await driver(account).list(account, remotePath, next)
      validate()
      if (!stillCurrent()) throw Error('文件选择窗口已关闭')
      files.push(...result.entries.map(row => toCloudFileModel(account, sourceId, row, remotePath)))
      next = result.nextCursor
      if (next) {
        if (seen.has(next)) throw Error('来源分页游标重复')
        seen.add(next)
      }
    } while (next)
    for (const row of files) commandRows.set(row.file_id, row)
    return files
  }

  async function action(name: string, args: unknown[]): Promise<any> {
    if (!stillCurrent()) return
    if (name === 'closeDialog') {
      if (dialog.value?.underlay) {
        dialog.value = dialog.value.underlay
        return
      }
      closeSession()
      return
    }
    if (name === 'selectDirectory') {
      const [type, selected, callback] = args
      if (!['copy', 'cut', 'selectdir', 'select', 'share'].includes(String(type)) || typeof callback !== 'function') {
        throw Error('目录选择参数无效')
      }
      const underlay = String(type) === 'share' && dialog.value?.kind === 'showShare' ? dialog.value : undefined
      if (String(type) === 'share' && !underlay) throw Error('导入内容窗口已关闭')
      dialog.value = {
        kind: 'selectDirectory',
        underlay,
        picker: {
          type: String(type),
          selected: String(selected || ''),
          user: sourceId,
          drive: sourceId,
          callback: (selectedUser, selectedDrive, file) => {
            if (!stillCurrent()) return
            if (selectedUser !== sourceId || selectedDrive !== sourceId) {
              bpToast.error('目标来源不匹配')
              return
            }
            void Promise.resolve()
              .then(() => {
                if (stillCurrent()) return callback(selectedUser, selectedDrive, file)
              })
              .catch(cause => {
                if (stillCurrent()) bpToast.error(cause instanceof Error ? cause.message : String(cause))
              })
          },
        },
      }
      return
    }
    if (name === 'createFolderDirect') {
      const [user, drive, parent, nameOrFile] = args
      if (user !== sourceId || drive !== sourceId) throw Error('文件操作来源不匹配')
      if (dialog.value?.underlay?.kind === 'showShare' && dialog.value.underlay.importPort) {
        return dialog.value.underlay.importPort.createFolder(
          String(user),
          String(drive),
          String(parent),
          String(nameOrFile),
        )
      }
      const location = parent === 'backup_root' ? '' : String(parent || '')
      const result = await createRemoteFolder(
        account,
        remoteDirectoryPath(account.providerId, location),
        String(nameOrFile || ''),
        stillCurrent,
      )
      if (result.file_id && stillCurrent()) {
        commandRows.set(
          result.file_id,
          toCloudFileModel(
            account,
            sourceId,
            { id: result.file_id, name: String(nameOrFile || ''), isDirectory: true, size: 0, playable: false },
            remoteDirectoryPath(account.providerId, location),
          ),
        )
      }
      return result
    }
    if (name === 'importShare') {
      if (!SHARE_IMPORT_PROVIDERS.has(account.providerId)) throw Error('此来源导入分享尚未接入')
      importing?.dispose()
      const reading = createShareImportSession()
      const writer =
        account.providerId === 'pikpak'
          ? createPikpakImportWriter(reading)
          : account.providerId === 'guangya'
            ? createGuangyaImportWriter(reading)
            : account.providerId === 'quark'
              ? createQuarkImportWriter(reading)
              : createShareImportWriter(reading)
      importing = reading
      const ui: ShareImportUiPort = markRaw({
        ...reading,
        ...writer,
        close: () => {
          void action('closeDialog', [])
        },
        selectDirectory: callback => {
          void action('selectDirectory', ['share', '', callback])
        },
        refresh: async () => {
          reading.check()
        },
      })
      const [shareUrl, sharePwd] = args
      dialog.value = {
        kind: 'importShare',
        importPort: ui,
        shareUrl: typeof shareUrl === 'string' ? shareUrl : '',
        sharePwd: typeof sharePwd === 'string' ? sharePwd : '',
        resolved: value => {
          reading.check()
          if (dialog.value?.kind !== 'importShare' || importing !== reading) throw Error('导入窗口已变化')
          reading.selection(value.id, value.token, [])
          dialog.value = { kind: 'showShare', importPort: ui, share: value }
        },
      }
      return
    }
    throw Error('此对话窗口不支持该操作')
  }

  const port = reactive({
    context: epoch,
    scanning: false,
    account,
    local: false,
    sourceId,
    store: {} as FileStore,
    tree,
    settings,
    operations,
    favorite: () => false,
    height: 360,
    load: async () => {},
    more: async () => {},
    list,
    file: (id: string) => commandRows.get(id) || tree.selectDirPath.find(f => f.file_id === id),
    action,
  }) as DrivePanePort

  const restorePane = overrideDrivePane(port)
  const extraCleanups: Array<() => void> = []
  activeCleanup = () => {
    for (const fn of extraCleanups) fn()
    importing?.dispose()
    importing = undefined
    restorePane()
  }
  start(epoch, port, fn => extraCleanups.push(fn))
}

function openImportShareForAccount(account: Account, url: string, password: string) {
  accountPicker.value = null
  openSession(account, (_epoch, port) => {
    void port.action('importShare', [url, password])
  })
}

async function handleImportShare(detail: IntelligenceDialogEventDetail) {
  if (!fileSources.accounts.length) {
    await fileSources.refresh().catch(() => {})
  }
  if (disposed) return

  const rawUrl = String(detail.url || '').trim()
  const rawPwd = String(detail.password || '').trim()
  const detected = rawUrl ? detectShareLink(rawUrl) : undefined
  if (detected && !detected.canImport) {
    bpToast.info(`暂不支持直接导入${detected.providerName}分享链接`)
    return
  }

  const shareUrl = detected?.url || rawUrl
  const sharePwd = rawPwd || detected?.password || ''

  const allShareAccounts = fileSources.accounts.filter(acc => SHARE_IMPORT_PROVIDERS.has(acc.providerId))
  const explicitAccount = detail.sourceId ? allShareAccounts.find(acc => acc.id === detail.sourceId) : undefined
  if (explicitAccount && (!detected || explicitAccount.providerId === detected.provider)) {
    openImportShareForAccount(explicitAccount, shareUrl, sharePwd)
    return
  }

  const candidates = detected
    ? allShareAccounts.filter(acc => acc.providerId === detected.provider)
    : allShareAccounts

  if (!candidates.length) {
    if (detected?.provider === 'aliyun' && fileSources.accounts.some(acc => acc.providerId === 'alipan-open')) {
      bpToast.warning('阿里云盘分享转存需要先绑定网页版阿里云盘账号')
      return
    }
    const label = detected ? detected.providerName : '阿里云盘、夸克、光鸭或 PikPak '
    bpToast.warning(`请先连接${label}账号后再保存到网盘`)
    return
  }

  if (candidates.length === 1) {
    openImportShareForAccount(candidates[0]!, shareUrl, sharePwd)
    return
  }

  accountPicker.value = { accounts: candidates, url: shareUrl, password: sharePwd }
}

async function handleSelectDirectory(detail: IntelligenceDialogEventDetail) {
  if (typeof detail.callback !== 'function') return
  if (!fileSources.accounts.length) {
    await fileSources.refresh().catch(() => {})
  }
  if (disposed) return

  const targetUserId = detail.scope?.user_id
  const account =
    (targetUserId ? fileSources.accounts.find(acc => acc.id === targetUserId) : undefined) ||
    fileSources.accounts.find(acc => acc.providerId !== 'boxplayer')
  if (!account) {
    bpToast.warning('未找到可用网盘账号，请先在来源中连接网盘')
    return
  }

  openSession(account, (_epoch, port) => {
    dialog.value = {
      kind: 'selectDirectory',
      picker: {
        type: String(detail.type || 'selectdir'),
        selected: String(detail.id || ''),
        user: account.id,
        drive: account.id,
        callback: (selectedUser, selectedDrive, file) => {
          detail.callback?.(selectedUser, selectedDrive, file)
          void port.action('closeDialog', [])
        },
      },
    }
  })
}

function onIntelligenceDialog(event: Event) {
  const detail = (event as CustomEvent<IntelligenceDialogEventDetail>).detail
  if (!detail) return
  if (detail.kind === 'importShare') {
    void handleImportShare(detail)
  } else if (detail.kind === 'selectDirectory') {
    void handleSelectDirectory(detail)
  }
}

onMounted(() => {
  window.addEventListener('boxplayer:intelligence-dialog', onIntelligenceDialog)
})

onUnmounted(() => {
  disposed = true
  window.removeEventListener('boxplayer:intelligence-dialog', onIntelligenceDialog)
  closeSession()
})
</script>

<template>
  <DriveDialogs :dialog="dialog" />
  <ElectronModal v-if="accountPicker" title="选择保存网盘账号" @close="accountPicker = null">
    <div class="intel-account-picker">
      <p class="intel-account-hint">检测到多个匹配的网盘账号，请选择要转存的目标账号：</p>
      <div class="intel-account-list">
        <button
          v-for="account in accountPicker.accounts"
          :key="account.id"
          type="button"
          class="intel-account-option"
          @click="openImportShareForAccount(account, accountPicker.url, accountPicker.password)"
        >
          <span class="intel-account-name">{{ account.name }}</span>
          <span class="intel-account-provider">{{ account.providerId }}</span>
        </button>
      </div>
    </div>
  </ElectronModal>
</template>

<style scoped>
.intel-account-picker { display: grid; gap: 12px; min-width: 320px; }
.intel-account-hint { margin: 0; font-size: 13px; color: var(--muted-foreground); }
.intel-account-list { display: grid; gap: 8px; }
.intel-account-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--bp-radius-sm, 8px);
  background: var(--secondary);
  color: var(--foreground);
  cursor: pointer;
  text-align: left;
}
.intel-account-option:hover { border-color: var(--primary); color: var(--primary); }
.intel-account-name { font-size: 14px; font-weight: 600; }
.intel-account-provider { font-size: 12px; color: var(--muted-foreground); }
</style>
