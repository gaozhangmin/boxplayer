import { nativeCall } from '@/platform/native'

export default {
  async aAddDownload(files: { user_id: string; file_id: string; name: string }[], _path: string, _zip: boolean) {
    for (const file of files) {
      if (file.user_id === 'local') throw Error('本地文件无需下载')
      const created = await nativeCall<boolean>('source_download', {
        accountId: file.user_id,
        fileId: file.file_id,
        name: file.name,
      })
      if (!created) return false
    }
    return files.length > 0
  },
}
