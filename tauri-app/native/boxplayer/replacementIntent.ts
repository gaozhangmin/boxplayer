/** A replacement workflow can reject/trash the old video. Explicit requests to
 * retain it must never be silently routed into that workflow. */
export function assertReplacementIntent(body: string): void {
  if (/(?:仅|只)补(?:充)?(?:外挂)?(?:中文)?字幕|不(?:要)?(?:更换|替换|重下|删除)(?:现有|原有|原)?视频|(?:subtitles?\s+only|only\s+(?:add|fetch|download)\s+subtitles?|keep\s+(?:the\s+)?(?:original|existing)\s+video)/i.test(body)) {
    throw new Error('SUBTITLE_ONLY_UNSUPPORTED: 仅补字幕或保留原视频不能使用换源工单；该工单会替换现有视频，已拒绝创建任务')
  }
}
