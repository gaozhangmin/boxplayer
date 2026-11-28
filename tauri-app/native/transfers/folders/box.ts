import {boxApiRequest,toBoxId} from '../ports'
export const toBoxFolderId = toBoxId

export const buildBoxMkdirBody = (name: string, parentId: string) => ({
  name,
  parent: { id: toBoxFolderId(parentId) }
})

export const apiBoxMkdir = async (user_id: string, parentId: string, name: string): Promise<{ file_id: string; error: string }> => {
  const data = await boxApiRequest<any>(user_id, '/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildBoxMkdirBody(name, parentId))
  }, '创建 Box 文件夹失败')
  return { file_id: data?.id || '', error: data?.id ? '' : '创建 Box 文件夹失败' }
}
