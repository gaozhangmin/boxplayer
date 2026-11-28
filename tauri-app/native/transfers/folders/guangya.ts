import {getGuangyaFileId,guangyaApiParentId,guangyaRequest,isGuangyaDir} from '../ports'
const isExplicitGuangyaFile = (item: Record<string, any>) => {
  const type = String(item.type ?? item.fileType ?? item.resType ?? item.category ?? '').toLowerCase()
  const resType = String(item.resType ?? item.res_type ?? '')
  return item.isDir === false || item.isdir === false || item.isFolder === false || item.folder === false || type === 'file' || type === '11' || resType === '1'
}

export const apiGuangyaMkdir = async (user_id: string, parentId: string, name: string): Promise<{ file_id: string; error: string }> => {
  try {
    const data = await guangyaRequest(user_id, '/nd.bizuserres.s/v1/file/create_dir', {
      dirName: name,
      parentId: guangyaApiParentId(parentId),
      failIfNameExist: true
    })
    const item = data?.data || data || {}
    const fileId = getGuangyaFileId(item)
    if (fileId && isExplicitGuangyaFile(item) && !isGuangyaDir(item)) return { file_id: '', error: '同名资源已存在，未创建文件夹' }
    return { file_id: String(fileId || ''), error: fileId ? '' : '新建文件夹失败' }
  } catch (error: any) {
    return { file_id: '', error: error?.message || '新建文件夹失败' }
  }
}
