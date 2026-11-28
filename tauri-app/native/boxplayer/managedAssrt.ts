/** A capability marker, never a credential. Private ASSRT tokens do not match it. */
export const MANAGED_ASSRT_TOKEN = 'boxplayer-managed-assrt'
export function managedAssrtRequest(raw: string): { url: string; kind: 'search' | 'detail' } | null {
  const input = new URL(raw)
  if (input.origin !== 'https://api.assrt.net' || input.username || input.password || input.hash || input.searchParams.get('token') !== MANAGED_ASSRT_TOKEN) return null
  if (input.pathname === '/v1/sub/search') {
    const query = input.searchParams.get('q')?.trim() || ''
    if (query.length < 3 || query.length > 200) throw new Error('字幕搜索关键词无效')
    return { kind: 'search', url: 'https://api.boxplayer.cc/api/subtitles/assrt/search?query=' + encodeURIComponent(query) }
  }
  if (input.pathname === '/v1/sub/detail') {
    const id = Number(input.searchParams.get('id'))
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('字幕 ID 无效')
    return { kind: 'detail', url: 'https://api.boxplayer.cc/api/subtitles/assrt/detail?id=' + id }
  }
  throw new Error('不支持的内置字幕请求')
}
export function managedAssrtResponse(kind: 'search' | 'detail', value: unknown): unknown {
  const data = value && typeof value === 'object' ? (value as { data?: unknown }).data : undefined
  if (!Array.isArray(data)) throw new Error('内置字幕响应格式无效')
  if (kind === 'search') {
    return { status: 0, sub: { subs: data.map(item => {
      if (!item || !Number.isSafeInteger(item.id) || item.id <= 0 || typeof item.name !== 'string' || typeof item.language !== 'string') throw new Error('内置字幕候选格式无效')
      return { id: item.id, native_name: item.name, videoname: item.videoName || '', lang: { desc: item.language }, vote_score: item.score }
    }) } }
  }
  return { status: 0, sub: { subs: [{ filelist: data.map(item => {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || typeof item.url !== 'string') throw new Error('内置字幕文件格式无效')
    const url = new URL(item.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('内置字幕文件地址无效')
    return { f: item.name, url: url.href }
  }) }] } }
}

const MAX_PREFLIGHT_CANDIDATES = 6
const MAX_ELIGIBLE_CANDIDATES = 3
const PREFLIGHT_CONCURRENCY = 3
const DEFAULT_PREFLIGHT_BUDGET_MS = 9_000
export interface ManagedAssrtPreflightStats {
  totalCount: number
  checkedCount: number
  eligibleCount: number
  failureCount: number
}
export function isEligibleSubtitleFilename(filename: string): boolean {
  return /\.(srt|ass|ssa|sub|idx|vtt|sup|smi)$/i.test(filename) && !filename.startsWith('._')
}

/** The managed search exposes packages only after a bounded metadata check.
 * Empty/zip-only details cannot enter the retained subtitle landing pipeline.
 * Transport failures remain unknown, never a successful empty search. */
export async function verifiedManagedAssrtSearch(
  value: unknown,
  detail: (id: number) => Promise<unknown>,
  onStats?: (stats: ManagedAssrtPreflightStats) => void,
  probeFile?: (url: string) => Promise<boolean>,
  onVerifiedDetail?: (id: number, detailResponse: unknown) => void,
  budgetMs = DEFAULT_PREFLIGHT_BUDGET_MS,
): Promise<unknown> {
  managedAssrtResponse('search', value)
  const candidates = (value as { data: Array<{ id: number }> }).data
  const checked = candidates.slice(0, MAX_PREFLIGHT_CANDIDATES), eligible = new Set<number>()
  const deadline = Date.now() + budgetMs
  let failures = 0, next = 0, inspected = 0
  await Promise.all(Array.from({ length: Math.min(PREFLIGHT_CONCURRENCY, checked.length) }, async () => {
    while (next < checked.length && eligible.size < MAX_ELIGIBLE_CANDIDATES && (eligible.size === 0 || Date.now() < deadline)) {
      const candidate = checked[next++]!
      inspected++
      try {
        const response = managedAssrtResponse('detail', await detail(candidate.id)) as { sub: { subs: Array<{ filelist: Array<{ f: string; url: string }> }> } }
        const files = response.sub.subs[0]!.filelist.filter(file => isEligibleSubtitleFilename(file.f))
        if (files.length > 0 && (!probeFile || await probeFile(files[0]!.url))) {
          eligible.add(candidate.id)
          onVerifiedDetail?.(candidate.id, response)
        }
      } catch {
        failures++
      }
    }
  }))
  onStats?.({ totalCount: candidates.length, checkedCount: inspected, eligibleCount: eligible.size, failureCount: failures })
  if (!eligible.size && (failures || candidates.length > inspected)) throw Error('字幕候选详情尚未核验完成，不能判定无可用字幕')
  return managedAssrtResponse('search', { data: checked.filter(candidate => eligible.has(candidate.id)) })
}
