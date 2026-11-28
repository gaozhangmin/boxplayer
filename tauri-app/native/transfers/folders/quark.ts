import {quarkRequest} from '../ports'
export const apiQuarkMkdir = async (user_id: string, parentId: string, name: string): Promise<{ file_id: string; error: string }> => {
  const data = await quarkRequest(user_id, 'file', {
    method: 'POST',
    body: JSON.stringify({
      pdir_fid: parentId === 'quark_root' ? '0' : parentId,
      file_name: name,
      dir_init_lock: false,
      dir_path: ''
    })
  })
  if ((data as any)?.__error) return { file_id: '', error: String((data as any).message || '新建夸克文件夹失败') }
  const fileId = (data as any)?.data?.fid || (data as any)?.data?.file?.fid || ''
  return { file_id: String(fileId || ''), error: fileId ? '' : String((data as any)?.message || '新建夸克文件夹失败') }
}
