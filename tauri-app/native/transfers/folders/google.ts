import {googleDriveRequest,googleDriveFolderMimeType} from '../ports'
const fields = 'id,name,mimeType,size,parents,createdTime,modifiedTime,thumbnailLink,webContentLink,md5Checksum,trashed'

const withAllDrives = (params: Record<string, string> = {}) => new URLSearchParams({ supportsAllDrives: 'true', fields, ...params }).toString()

export const buildGoogleMkdirBody = (name: string, parentId: string) => ({ name, mimeType: googleDriveFolderMimeType, parents: [parentId === 'google_root' ? 'root' : parentId] })

export const apiGoogleMkdir = async (userId: string, parentId: string, name: string) => {
  const file = await googleDriveRequest<any>(userId, `/files?${withAllDrives()}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildGoogleMkdirBody(name, parentId)) }, '创建 Google Drive 文件夹失败')
  return { file_id: file?.id || '', error: file?.id ? '' : '创建 Google Drive 文件夹失败' }
}
