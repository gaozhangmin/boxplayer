import {cloud139ApiParentId,cloud139Request} from '../ports'
export const apiCloud139Mkdir = async (user_id: string, parentId: string, name: string): Promise<{ file_id: string; error: string }> => {
  try {
    const data = await cloud139Request(user_id, '/file/create', {
      parentFileId: cloud139ApiParentId(parentId),
      name,
      description: '',
      type: 'folder',
      fileRenameMode: 'force_rename'
    })
    const fileId = data?.data?.fileId || data?.data?.catalogId || data?.fileId || data?.catalogId || ''
    return { file_id: String(fileId || ''), error: fileId ? '' : '新建文件夹失败' }
  } catch (error: any) {
    return { file_id: '', error: error?.message || '新建文件夹失败' }
  }
}
