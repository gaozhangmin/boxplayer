export interface IStateUploadTaskFile {
  
  TaskID: number
  
  UploadID: number
  
  partPath: string
  
  name: string
  
  size: number
  sizeStr: string
  
  mtime: number
  
  isDir: boolean
  IsRoot: boolean
  
  uploaded_is_rapid: boolean
  
  uploaded_file_id: string
}

export interface IStateUploadTask {
  
  TaskID: number
  
  TaskName: string
  
  TaskFileID: string
  
  user_id: string
  parent_file_id: string
  parent_description?: string
  drive_id: string
  
  check_name_mode: string

  isDir: boolean
  encType: string

  localFilePath: string

  
  Children: IStateUploadTaskFile[]
  
  ChildTotalCount: number
  
  ChildFinishCount: number
  
  ChildTotalSize: number
  
  ChildFinishSize: number
}

export declare type UploadState =
  | '排队中' // 排队中， 等待上传
  | '读取中' // 读取文件夹包含的文件列表
  | 'hashing' // 计算hash，预秒传，秒传
  | 'running' // 上传中
  | '已暂停' // 已暂停
  | 'success' // 上传成功
  | 'error'

export interface IStateUploadInfo {
  
  UploadID: number
  
  uploadState: UploadState
  
  up_upload_id: string
  
  up_file_id: string

  drive115_oss_upload_id?: string
  drive115_oss_bucket?: string
  drive115_oss_object?: string
  drive115_oss_parts?: { partNumber: number; etag: string }[]

  
  uploadSize: number
  
  fileSize: number
  
  Speed: number
  
  speedStr: string
  
  Progress: number

  
  failedCode: number
  
  failedMessage: string
  
  autoTryTime: number
  
  autoTryCount: number
}

export interface IUploadingUI {
  IsRunning: boolean
  TaskID: number
  UploadID: number
  user_id: string
  parent_file_id: string
  parent_description?: string
  drive_id: string
  check_name_mode: string
  localFilePath: string
  encType: string

  File: IStateUploadTaskFile
  Info: IStateUploadInfo
}
