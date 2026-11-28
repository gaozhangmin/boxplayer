type GuangyaFileItem=Record<string,any>
export const guangyaApiParentId = (parentId: string | number | undefined) => {
  const id = String(parentId || '')
  return id === 'guangya_root' || id === '0' || id === '/' ? '' : id
}

export const isGuangyaDir = (item: GuangyaFileItem): boolean => {
  const type = String(item.type ?? item.fileType ?? item.resType ?? item.category ?? '').toLowerCase()
  const resType = String(item.resType ?? item.res_type ?? '')
  const dirType = String(item.dirType ?? item.dir_type ?? '')
  const name = String(item.name || item.fileName || item.filename || item.title || '')
  const explicitDir = item.isDir || item.isdir || item.dir || item.isFolder || item.folder || item.dirName || type === 'folder' || type === 'dir' || type === 'directory' || type === '0'
  if (explicitDir) return true
  // Guangya returns dirType: 1 for both regular files and folders. resType is
  // authoritative: 1 is a file, 2 is a directory.
  if (resType === '1') return false
  if (resType === '2') return true
  if (/\.[a-z0-9]{1,16}$/i.test(name)) return false
  return dirType === '1'
}

export const getGuangyaFileId = (item: GuangyaFileItem): string => String(item.fileId || item.file_id || item.id || item.resId || item.resourceId || '')
