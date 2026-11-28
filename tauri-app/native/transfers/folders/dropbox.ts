import {message} from '../ports'
import {getDropboxToken} from '../ports'
const DROPBOX_API_HOST = 'https://api.dropboxapi.com/2'

type DropboxFileMetadataResp = {
  metadata?: {
    '.tag'?: 'file' | 'folder' | 'deleted'
    id?: string
    name?: string
    path_lower?: string
    path_display?: string
  }
  error_summary?: string
}

const parseDropboxError = (data: any, fallback: string) => data?.error_summary || data?.error_description || data?.message || fallback

const dropboxRpc = async <T>(user_id: string, endpoint: string, body: any, title: string): Promise<{ data?: T; error: string }> => {
  const token = await getDropboxToken(user_id)
  if (!token?.access_token) return { error: '请先登录 Dropbox' }
  try {
    const resp = await fetch(`${DROPBOX_API_HOST}${endpoint}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })
    const data = await resp.json().catch(() => undefined)
    if (!resp.ok || data?.error) return { data, error: parseDropboxError(data, `${title}失败`) }
    return { data: data as T, error: '' }
  } catch (err: any) {
    return { error: err?.message || `${title}失败` }
  }
}

export const extractDropboxPathFromDescription = (description = ''): string => {
  const match = /dropbox_path:([^;]+)/.exec(description)
  if (!match?.[1]) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

export const resolveDropboxCommandPath = (fileId: string, description = '', path = ''): string => {
  if (!fileId || fileId.includes('root')) return ''
  if (path) return path
  if (fileId.startsWith('/')) return fileId
  return extractDropboxPathFromDescription(description) || fileId
}

export const buildDropboxChildPath = (parentId: string, name: string, parentDescription = '', parentPath = ''): string => {
  const parent = resolveDropboxCommandPath(parentId, parentDescription, parentPath)
  if (!parent) return `/${name}`
  return `${parent.replace(/\/+$/g, '')}/${name}`
}

export const apiDropboxMkdir = async (user_id: string, parentId: string, name: string, parentDescription = ''): Promise<{ file_id: string; error: string }> => {
  const path = buildDropboxChildPath(parentId, name, parentDescription)
  const resp = await dropboxRpc<DropboxFileMetadataResp>(user_id, '/files/create_folder_v2', { path, autorename: false }, '新建文件夹')
  if (resp.error) return { file_id: '', error: resp.error }
  return { file_id: resp.data?.metadata?.id || resp.data?.metadata?.path_display || path, error: '' }
}
