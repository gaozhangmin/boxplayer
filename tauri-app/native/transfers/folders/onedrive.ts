import {message} from '../ports'
import {getOneDriveToken} from '../ports'
const GRAPH_API_HOST = 'https://graph.microsoft.com/v1.0'

const graphJson = async <T>(user_id: string, path: string, method: string, body: any, fallback: string): Promise<{ data?: T; error: string }> => {
  const token = await getOneDriveToken(user_id)
  if (!token?.access_token) return { error: '未登录 OneDrive' }
  const resp = await fetch(`${GRAPH_API_HOST}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      'Content-Type': 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const data = await resp.json().catch(() => undefined)
  if (!resp.ok || data?.error) {
    const error = data?.error?.message || fallback
    message.error(error)
    return { error }
  }
  return { data: data as T, error: '' }
}

export const buildOneDriveMkdirBody = (name: string) => ({
  name,
  folder: {},
  '@microsoft.graph.conflictBehavior': 'rename'
})

export const apiOneDriveMkdir = async (user_id: string, parentId: string, name: string): Promise<{ file_id: string; error: string }> => {
  const parent = parentId === 'onedrive_root' ? 'root' : `items/${encodeURIComponent(parentId)}`
  const resp = await graphJson<any>(user_id, `/me/drive/${parent}/children`, 'POST', buildOneDriveMkdirBody(name), '新建 OneDrive 文件夹失败')
  return { file_id: resp.data?.id || '', error: resp.error }
}
