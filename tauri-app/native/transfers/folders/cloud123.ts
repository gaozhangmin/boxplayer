import {message} from '../ports'
import {getCloud123Token} from '../ports'
export type Cloud123MkdirResult = {
  file_id: string
  error: string
}

export const getCloud123MkdirFileId = (data: any): string => {
  const fileId = data?.data?.dirID || data?.data?.fileID || data?.data?.fileId || data?.data?.file_id || ''
  return fileId ? String(fileId) : ''
}

export const apiCloud123Mkdir = async (user_id: string, parent_id: string, name: string): Promise<Cloud123MkdirResult> => {
  const result: Cloud123MkdirResult = { file_id: '', error: '新建文件夹失败' }
  const token = await getCloud123Token(user_id)
  if (!token?.access_token) return result
  const url = 'https://open-api.123pan.com/upload/v1/file/mkdir'
  const body = JSON.stringify({ parentID: parent_id, name })
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Platform: 'open_platform',
        Authorization: `Bearer ${token.access_token}`
      },
      body
    })
    if (!resp.ok) return result
    const data = await resp.json()
    if (data?.code === 0) {
      const fileId = getCloud123MkdirFileId(data)
      return { file_id: fileId ? String(fileId) : '', error: '' }
    }
    if (data?.message) result.error = data.message
  } catch (err: any) {
    message.error('新建文件夹 失败 ' + (err?.message || ''))
  }
  return result
}
