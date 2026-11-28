import {message} from '../ports'
import {getDrive115Token} from '../ports'
export type Drive115MkdirResult = {
  file_id: string
  error: string
}

const API_URL = 'https://proapi.115.com/open/folder/add'

export const apiDrive115Mkdir = async (user_id: string, parent_id: string, name: string): Promise<Drive115MkdirResult> => {
  const result: Drive115MkdirResult = { file_id: '', error: '新建文件夹失败' }
  const token = await getDrive115Token(user_id)
  if (!token?.access_token) return result
  const body = new URLSearchParams()
  body.set('pid', parent_id)
  body.set('file_name', name)
  try {
    const resp = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Bearer ${token.access_token}`
      },
      body
    })
    if (!resp.ok) return result
    const data = await resp.json()
    if (data?.code === 0 && data?.data?.file_id) {
      return { file_id: String(data.data.file_id), error: '' }
    }
    if (data?.message) result.error = data.message
  } catch (err: any) {
    message.error('新建文件夹 失败 ' + (err?.message || ''))
  }
  return result
}
