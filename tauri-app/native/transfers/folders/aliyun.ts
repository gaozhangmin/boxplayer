import {DebugLog,AliHttp,UserDAL,resolveDriveProvider,isWebDavDrive,createProviderFolder,getProviderFolderCommandContext,EncodeEncName,type ProviderFileCommandOptions} from '../ports'
export async function apiAliMkdir(
    user_id: string, drive_id: string,
    parent_file_id: string, creatDirName: string,
    encType: string = '', check_name_mode: string = 'refuse', providerOptions: ProviderFileCommandOptions = {}
  ): Promise<{ file_id: string; error: string }> {
    const result = { file_id: '', error: '新建文件夹失败' }
    if (!user_id || !drive_id || !parent_file_id) return result
    const route = resolveDriveProvider(user_id, drive_id, UserDAL.GetUserToken(user_id)?.tokenfrom)
    if (!route.isValid) return { file_id: '', error: route.error }
    if (isWebDavDrive(drive_id)) {
      return { file_id: '', error: 'WebDAV / AList 文件源为只读' }
    }
    if (route.provider !== 'aliyun') return createProviderFolder(route.provider, user_id, parent_file_id, creatDirName, { checkNameMode: check_name_mode, ...getProviderFolderCommandContext(route.provider, parent_file_id), ...providerOptions })
    if (parent_file_id.includes('root')) parent_file_id = 'root'
    const url = 'adrive/v2/file/createWithFolders'
    const name = EncodeEncName(user_id, creatDirName, true, encType)
    const postData = JSON.stringify({
      drive_id: drive_id,
      parent_file_id: parent_file_id,
      name: name,
      check_name_mode: check_name_mode,
      type: 'folder',
      description: encType
    })
    const resp = await AliHttp.Post(url, postData, user_id, '')
    if (AliHttp.IsSuccess(resp.code)) {
      const file_id = resp.body.file_id as string | undefined
      if (file_id) return { file_id, error: '' }
    } else if (!AliHttp.HttpCodeBreak(resp.code)) {
      DebugLog.mSaveWarning('ApiCreatNewForder err=' + parent_file_id + ' ' + (resp.code || ''), resp.body)
    }
    if (resp.body?.code == 'QuotaExhausted.Drive') return { file_id: '', error: '网盘空间已满,无法创建' }
    if (resp.body?.code) return { file_id: '', error: resp.body?.code }
    return result
  }
