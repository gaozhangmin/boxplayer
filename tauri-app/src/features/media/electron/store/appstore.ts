import type {IAliGetFileModel} from '../aliapi/alimodels'
export interface IPageOffice {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
  preview_url: string
  access_token: string
}

export interface IPagePdf {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
  preview_url: string
}

export interface IPageEpub {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
  preview_url: string
}

export interface IPageDocx {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
  preview_url: string
}

export interface IPageSheet {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
  preview_url: string
}

export interface IPageCode {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
  file_size: number
  code_ext: string
  encType: string
  password: string
}

export interface IPageImage {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
  mode: string
  password: string
  imageList: IAliGetFileModel[]
}

export interface IPageVideoXBT {
  user_id: string
  drive_id: string
  file_id: string
  file_name: string
}

export interface IPageVideoPlaylistEntry {
  user_id: string
  tokenfrom?: string
  drive_id: string
  file_id: string
  parent_file_id: string
  file_name: string
  html: string
  ext?: string
  description?: string
  play_cursor?: number
  password?: string
  encType?: string
}

export interface IPageVideoSubtitleFile {
  file_id: string
  name: string
  parent_file_id: string
  drive_id: string
  user_id?: string
  ext?: string
}

export interface IPageVideo {
  user_id: string
  tokenfrom?: string
  drive_id: string
  file_id: string
  parent_file_id: string
  parent_file_name: string
  file_name: string
  html: string
  encType: string
  password: string
  expire_time: number
  play_cursor: number
  play_esposide?: number
  media_url?: string
  media_headers?: Record<string, string>
  media_subtitle_sources?: Array<{ url: string, title?: string, streamIndex?: number }>
  media_server_tracks_selectable?: boolean
  media_server_id?: string
  media_server_item_id?: string
  media_server_source_id?: string
  media_server_source_label?: string
  media_server_play_session_id?: string
  media_server_source_options?: Array<{ id: string, label: string, subLabel?: string }>
  media_server_video_label?: string
  media_server_audio_label?: string
  media_server_subtitle_label?: string
  media_server_video_options?: Array<{ streamIndex: number, label: string }>
  media_server_audio_options?: Array<{ streamIndex: number, label: string }>
  media_server_subtitle_options?: Array<{ streamIndex: number, label: string }>
  media_server_playlist_label?: string
  media_server_episode_playlist?: Array<{ id: string, title: string }>
  media_server_chapters?: Array<{ start: number, end: number, title: string }>
  custom_playlist_label?: string
  custom_playlist?: IPageVideoPlaylistEntry[]
  playlist_loop?: boolean
  library_subtitle_files?: IPageVideoSubtitleFile[]
}

export interface IPageMusicTrack {
  library_track_id?: string
  local_tag_version?: number
  head_tag_version?: number
  title?: string
  artist?: string
  album?: string
  lyric_text?: string
  metadata_source?: string
  user_id: string
  tokenfrom?: string
  drive_id: string
  file_id: string
  parent_file_id: string
  file_name: string
  ext?: string
  size?: number
  category?: string
  icon?: string
  thumbnail?: string
  description?: string
  duration_ms?: number
  encType?: string
  password?: string
  local_url?: string
  media_server_id?: string
  media_server_item_id?: string
  media_server_source_id?: string
}

export interface IPageMusic {
  user_id: string
  tokenfrom?: string
  drive_id: string
  file_id: string
  parent_file_id: string
  parent_file_name: string
  file_name: string
  encType: string
  password: string
  playlist: IPageMusicTrack[]
}


export {useAppStore as default} from './index'
