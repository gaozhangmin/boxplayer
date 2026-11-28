/** Never forward provider messages, URLs, filenames or credentials to logs. */
export interface SubtitlePollProbe { polls: number; taskStatus: number | null; fileSeen: boolean }
export function observeSubtitlePoll(probe: SubtitlePollProbe, url: string, body: string | null, response: {status:number;body:string}) {
  try {
    const parsed = new URL(url)
    if (parsed.origin !== 'https://api.guangyapan.com' || parsed.pathname !== '/cloudcollection/v1/list_task' || response.status !== 200) return
    const ids = JSON.parse(body || '{}').taskIds
    if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string') return
    const data = JSON.parse(response.body)
    if (data.success === false || data.code != null && Number(data.code) !== 0 || typeof data.msg !== 'string' || data.msg !== '' && data.msg.toLowerCase() !== 'success') return
    const rows = data.data?.list
    if (!Array.isArray(rows)) return
    probe.polls = Math.min(probe.polls + 1, 100)
    const row = rows.find(item => item && item.taskId === ids[0])
    probe.taskStatus = row && Number.isInteger(row.status) && row.status >= 0 && row.status <= 99 ? row.status : null
    probe.fileSeen = probe.fileSeen || !!(row && typeof row.fileId === 'string' && row.fileId !== '' && row.fileId !== '0')
  } catch { /* Diagnostics must not affect provider execution. */ }
}
export interface AssrtDiagnosticInput {
  kind: 'search' | 'detail'
  status: 'ok' | 'http_error' | 'empty' | 'thrown'
  httpStatus?: number | null
  totalCount?: number
  eligibleCount?: number
  checkedCount?: number
  failureCount?: number
}
const clampCount = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.trunc(value))) : 0
export function assrtDiagnostic(input: AssrtDiagnosticInput) {
  const httpStatus =
    typeof input.httpStatus === 'number' && Number.isInteger(input.httpStatus) && input.httpStatus >= 100 && input.httpStatus <= 599
      ? input.httpStatus
      : null
  return {
    kind: input.kind === 'search' ? 'search' : 'detail',
    status: (['ok', 'http_error', 'empty', 'thrown'].includes(input.status) ? input.status : 'thrown') as AssrtDiagnosticInput['status'],
    httpStatus,
    totalCount: clampCount(input.totalCount),
    eligibleCount: clampCount(input.eligibleCount),
    checkedCount: clampCount(input.checkedCount),
    failureCount: clampCount(input.failureCount),
  }
}
export function subtitleDiagnostic(input: unknown, result: unknown, thrown = false, probe?: SubtitlePollProbe) {
  const runId = input && typeof input === 'object' ? (input as Record<string, unknown>).workflowRunId : undefined
  if (typeof runId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId)) return null
  const value = result && typeof result === 'object' ? result as Record<string, unknown> : {}
  const status = !thrown && ['succeeded', 'failed', 'no_target_change'].includes(String(value.status)) ? String(value.status) : 'thrown'
  const message = thrown ? result instanceof Error ? result.message : '' : typeof value.providerMessage === 'string' ? value.providerMessage : ''
  const http = message.match(/\bstatus=(\d{3})\b/)
  const code = message.match(/\bcode=(-?\d{1,10})\b/)
  return { runId, status, landedCount: Array.isArray(value.materializedFileIds) ? Math.min(value.materializedFileIds.length, 100) : 0,
    httpStatus: http ? Number(http[1]) : null, providerCode: code ? Number(code[1]) : null,
    reason: message.includes('GUANGYA_API_FAILED:') ? 'provider_error' : message.startsWith('SUBTITLE_NOT_LANDED:') ? 'not_landed' : message.startsWith('SUBTITLE_INVALID_FILENAME:') ? 'invalid_filename' : status === 'succeeded' ? 'landed' : 'unknown',
    ...(probe ? {polls:probe.polls,taskStatus:probe.taskStatus,fileSeen:probe.fileSeen} : {}) }
}
