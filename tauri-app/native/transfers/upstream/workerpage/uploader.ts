import {Dirent, Stats} from '../../ports'

import {AliFileCmd} from '../../ports'

import { IUploadInfo } from '../aliapi/models'

import AliUpload from '../aliapi/upload'

import AliUploadDisk from '../aliapi/uploaddisk'

import {AliUploadHashPool} from '../../ports'

import {useSettingStore} from '../../ports'

import {UserDAL} from '../../ports'

import { IStateUploadInfo, IStateUploadTaskFile, IUploadingUI } from '../utils/dbupload'

import {DebugLog} from '../../ports'

import {CheckWindowsBreakPath, FileSystemErrorMessage} from '../../ports'

import {humanSize, Sleep} from '../../ports'

import {RuningList} from '../../ports'

import path from 'path'

import {fspromises} from '../../ports'

import {resolveDriveProvider} from '../../ports'

import { uploadProviderFile } from '../drive/providerUpload'

export async function StartUpload(fileui: IUploadingUI): Promise<void> {
  try {
    await startUpload(fileui)
  } catch (error) {
    if (!fileui.IsRunning) {
      fileui.Info.uploadState = '已暂停'
      return
    }
    const message = error instanceof Error ? error.message : String(error || '')
    DebugLog.mSaveDanger('上传任务异常 ' + fileui.File.name + ' ' + message)
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 505
    fileui.Info.failedMessage = message || '上传失败，请重试'
  }
}

async function startUpload(fileui: IUploadingUI): Promise<void> {
  const token = await UserDAL.GetUserTokenFromDB(fileui.user_id)
  if (!token || token.user_id !== fileui.user_id) {
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 402
    fileui.Info.failedMessage = '找不到账号,无法继续'
    return
  }
  const route = resolveDriveProvider(fileui.user_id, fileui.drive_id, token.tokenfrom)
  if (!route.isValid) {
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 505
    fileui.Info.failedMessage = route.error
    return
  }
  // 创建文件夹
  if (fileui.File.isDir) {
    return creatDirAndReadChildren(fileui)
  }
  if (route.provider !== 'aliyun') {
    if (!(await checkFileSize(fileui))) return
    const uploadResult = await uploadProviderFile(route.provider, fileui)
    if (!uploadResult) {
      fileui.Info.uploadState = 'error'
      fileui.Info.failedCode = 505
      fileui.Info.failedMessage = route.provider === 'pikpak' ? 'PikPak 本地上传暂不支持，请使用离线下载导入 http/https 或 magnet 链接' : '当前网盘暂不支持本地文件上传'
      return
    }
    if (uploadResult === 'success') fileui.Info.uploadState = 'success'
    else if (!fileui.IsRunning) fileui.Info.uploadState = '已暂停'
    else if (fileui.Info.uploadState === 'running' || fileui.Info.uploadState === 'hashing') {
      fileui.Info.uploadState = 'error'
      fileui.Info.failedCode = 505
      fileui.Info.failedMessage = uploadResult
    }
    return
  }
  if (!(await checkFileSize(fileui))) return
  const uploadInfo: IUploadInfo = {
    token_type: token.token_type,
    access_token: token.access_token,
    sha1: '',
    isexist: false,
    israpid: false,
    part_info_list: []
  }

  if (fileui.Info.up_upload_id != '' && fileui.Info.up_file_id != '') {

    let isok = await reloadUploadUrl(uploadInfo, fileui)
    if (isok == 'neterror') {
      Sleep(8000)
      isok = await reloadUploadUrl(uploadInfo, fileui)
    }
    if (isok == 'neterror') {
      Sleep(8000)
      isok = await reloadUploadUrl(uploadInfo, fileui)
    }
    if (isok == 'neterror') {
      fileui.Info.uploadState = 'error'
      fileui.Info.failedCode = 705
      fileui.Info.failedMessage = '网络连接失败'
      return
    }
    if (isok == 'codeerror') {
      fileui.Info.uploadState = 'error'
      fileui.Info.failedCode = 706
      fileui.Info.failedMessage = '程序运行出错'
      return
    }

    if (isok == 'error') {
      fileui.Info.up_file_id = ''
      fileui.Info.up_upload_id = ''
      uploadInfo.part_info_list = []
    }
  }
  if (!fileui.Info.up_upload_id) {
    const needupload = await checkPreHashAndGetPartlist(uploadInfo, fileui)
    if (!needupload) return
  }

  if (useSettingStore().downUploadBreakFile) {
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 505
    fileui.Info.failedMessage = '跳过不能秒传的文件'
    return
  }


  if (fileui.Info.uploadState == 'error') return

  if (uploadInfo.part_info_list.length == 0) {
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 505
    fileui.Info.failedMessage = '获取上传地址失败1'
    return
  }


  const uploadResult = await AliUploadDisk.UploadOneFile(uploadInfo, fileui)
  if (uploadResult == 'success') {
    fileui.Info.uploadState = 'success'
  } else if (!fileui.IsRunning) {
    console.log('已暂停', fileui.Info.uploadState, fileui.Info)
    fileui.Info.uploadState = '已暂停'
  } else if (fileui.Info.uploadState == 'running') {
    console.log(fileui.Info.uploadState, fileui.Info)
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 505
    fileui.Info.failedMessage = uploadResult
  } else {
    console.log(fileui.Info.uploadState, fileui.Info)

  }
}

async function checkFileSize(fileui: IUploadingUI): Promise<boolean> {
  let errorMessage = ''
  const stat = await fspromises.lstat(path.join(fileui.localFilePath, fileui.File.partPath)).catch((err: any) => {
    err = FileSystemErrorMessage(err.code, err.message)
    DebugLog.mSaveDanger('StartUpload失败：' + path.join(fileui.localFilePath, fileui.File.partPath), err)
    errorMessage = err
    return undefined
  })
  if (!stat) {
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 102
    fileui.Info.failedMessage = errorMessage
    return false
  }

  if (fileui.File.size != stat.size) {

    fileui.File.size = stat.size
    fileui.Info.up_upload_id = ''
    fileui.Info.up_file_id = ''
  }
  if (fileui.File.mtime != stat.mtime.getTime()) {

    fileui.File.mtime = stat.mtime.getTime()
    fileui.Info.up_upload_id = ''
    fileui.Info.up_file_id = ''
  }
  return true
}

async function reloadUploadUrl(uploadInfo: IUploadInfo, fileui: IUploadingUI): Promise<'success' | 'error' | 'neterror' | 'codeerror'> {

  uploadInfo.part_info_list = []

  let isOk = await AliUpload.UploadFilePartUrl(fileui.user_id, fileui.drive_id, fileui.Info.up_file_id, fileui.Info.up_upload_id, fileui.File.size, uploadInfo).catch(() => {
  })
  if (isOk != 'success') return isOk || 'codeerror'
  if (uploadInfo.part_info_list.length > 0) {
    isOk = await AliUpload.UploadFileListUploadedParts(fileui.user_id, fileui.drive_id, fileui.Info.up_file_id, fileui.Info.up_upload_id, 0, uploadInfo).catch(() => {
    })
    if (isOk == 'success') {
      const part_info_list = uploadInfo.part_info_list
      let isUpload = true
      for (let i = 0, maxi = part_info_list.length; i < maxi; i++) {
        if (isUpload && !part_info_list[i].isupload) {
          isUpload = false
        }
        if (!isUpload && part_info_list[i].isupload) part_info_list[i].isupload = false
      }
      return 'success'
    } else if (isOk == 'error') {

      fileui.Info.up_file_id = ''
      fileui.Info.up_upload_id = ''
      uploadInfo.part_info_list = []
      return 'success'
    } else return isOk || 'codeerror'
  } else {
    return 'error'
  }
}

async function checkPreHashAndGetPartlist(uploadInfo: IUploadInfo, fileui: IUploadingUI): Promise<boolean> {
  // 加密文件不秒传，不计算hash
  let proof: { sha1: string; proof_code: string; error: string } = { sha1: '', proof_code: '', error: '' }
  if (!fileui.encType) {
    let prehash = ''
    if (fileui.File.size >= 1024000) {
      prehash = await AliUploadHashPool.GetFilePreHash(path.join(fileui.localFilePath, fileui.File.partPath))
      if (prehash.startsWith('error')) {
        fileui.Info.uploadState = 'error'
        fileui.Info.failedCode = 504
        fileui.Info.failedMessage = prehash.substring('error'.length)
        return false
      } else {
        const matched = await AliUpload.UploadCreatFileWithPreHash(fileui.user_id, fileui.drive_id, fileui.parent_file_id, fileui.File.name, fileui.File.size, prehash, fileui.check_name_mode, fileui.encType)
        if (!matched.errormsg) {
          fileui.Info.up_upload_id = matched.upload_id
          fileui.Info.up_file_id = matched.file_id
          uploadInfo.part_info_list = matched.part_info_list
          uploadInfo.israpid = false
          return true
        } else if (matched.errormsg != 'PreHashMatched') {
          fileui.Info.uploadState = 'error'
          fileui.Info.failedCode = 504
          fileui.Info.failedMessage = matched.errormsg
          return false
        }
      }
    }
    fileui.Info.uploadState = 'hashing'
    proof = await AliUploadHashPool.GetFileHashProofWorker(prehash, uploadInfo.access_token, fileui)
    fileui.Info.uploadState = 'running'
    if (!fileui.IsRunning) {
      fileui.Info.uploadState = '已暂停'
      fileui.Info.failedCode = 0
      fileui.Info.failedMessage = ''
      return false
    }
    if (proof.sha1 == 'error') {
      fileui.Info.uploadState = 'error'
      fileui.Info.failedCode = 503
      fileui.Info.failedMessage = '计算sha1出错' + proof.error
      return false
    }
    uploadInfo.sha1 = proof.sha1
  } else {
    fileui.Info.uploadState = 'running'
    if (!fileui.IsRunning) {
      fileui.Info.uploadState = '已暂停'
      fileui.Info.failedCode = 0
      fileui.Info.failedMessage = ''
      return false
    }
  }
  const miaoChuan = await AliUpload.UploadCreatFileWithFolders(
    fileui.user_id, fileui.drive_id,
    fileui.parent_file_id, fileui.File.name,
    fileui.File.size, proof.sha1, proof.proof_code,
    fileui.check_name_mode, fileui.encType
  )
  if (miaoChuan.errormsg != '') {
    fileui.Info.uploadState = 'error'
    fileui.Info.failedCode = 504
    fileui.Info.failedMessage = miaoChuan.errormsg
    return false
  } else if (miaoChuan.israpid || miaoChuan.isexist) { // 秒传逻辑
    fileui.Info.uploadState = 'success'
    fileui.File.uploaded_file_id = miaoChuan.file_id
    fileui.File.uploaded_is_rapid = true
    fileui.Info.up_file_id = ''
    fileui.Info.up_upload_id = ''
    return false
  } else {
    fileui.Info.up_upload_id = miaoChuan.upload_id
    fileui.Info.up_file_id = miaoChuan.file_id
    uploadInfo.part_info_list = miaoChuan.part_info_list
    uploadInfo.israpid = false
    return true
  }
}
import {creatDirAndReadChildren} from '../../ports'
