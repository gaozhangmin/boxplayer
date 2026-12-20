import { nativeCall } from '@/platform/native'
import type { Account, Credentials } from './contracts'
export const accountsList = () => nativeCall<Account[]>('accounts_list')
export const accountSave = (account: Account, credentials: Credentials, backupAddresses?: string) =>
  nativeCall<Account>('account_save', { account, credentials, backupAddresses })
const mediaRefreshIds = new WeakMap<AbortSignal, string>()
export function mediaRefreshController(refreshId: string) {
  const controller = new AbortController()
  mediaRefreshIds.set(controller.signal, refreshId)
  return controller
}
function mediaRefreshArgs(signal?: AbortSignal) {
  const refreshId = signal && mediaRefreshIds.get(signal)
  return refreshId ? { refreshId } : {}
}
export async function resolveNativeMedia<T>(command: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  const result = await nativeCall<T>(command, { ...args, ...mediaRefreshArgs(signal) })
  signal?.throwIfAborted()
  return result
}
export interface ResponseData { status: number; headers: Record<string,string>; body: number[]; finalUrl: string }
export async function cancellableNativeRequest<T>(
  invoke: (requestId: string) => Promise<T>, signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted()
  const requestId = crypto.randomUUID()
  const cancel = () => void nativeCall('http_cancel', { requestId }).catch(() => {})
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const result = await invoke(requestId)
    signal?.throwIfAborted()
    return result
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
export async function rawRequest(account: Account, method: string, url: string, body?: string, headers: Record<string,string> = {}, timeoutMs = 30000, signal?:AbortSignal): Promise<ResponseData> {
  return cancellableNativeRequest(requestId => nativeCall<ResponseData>('http_request', {
    ...mediaRefreshArgs(signal),
    request: {
      requestId, providerId: account.providerId, accountId: account.id, method, url, headers,
      body: body === undefined ? null : Array.from(new TextEncoder().encode(body)),
      timeoutMs, proxy: null,
    },
  }), signal)
}
export class SourceHttpError extends Error { constructor(readonly status:number,message:string){super(message)} }
export async function request(account: Account, method: string, url: string, body?: string, headers: Record<string,string> = {}, signal?:AbortSignal): Promise<ResponseData> {
  const result = await rawRequest(account, method, url, body, headers,30000,signal)
  if (result.status < 200 || result.status >= 300) throw new SourceHttpError(result.status,result.status === 403 ? '无权访问此资源（HTTP 403）' : result.status === 401 ? '账号鉴权失败，请重新登录' : `来源请求失败（${result.status}）`)
  return result
}
export const text = (response: ResponseData) => new TextDecoder().decode(new Uint8Array(response.body))
export type JsonRequestOptions = [decode?: typeof JSON.parse, headers?: Record<string, string>, signal?: AbortSignal]
function redactedShape(value: unknown, depth = 0): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    return depth >= 1 || value.length === 0
      ? `array(len:${value.length})`
      : `array(len:${value.length},first:${redactedShape(value[0], depth + 1)})`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (depth >= 1) return `object(keys:${entries.length})`
    return `{${entries.slice(0, 12).map(([k, v]) => `${/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(k) ? k : ':key'}:${redactedShape(v, depth + 1)}`).join(',')}}`
  }
  if (typeof value === 'string') {
    if (!value) return 'string(empty)'
    return /^\d+$/.test(value) ? `string(digits:${value.length})` : `string(len:${value.length})`
  }
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'double'
  return typeof value
}

export function reportMediaServerDecodeFailure(
  account: Account,
  method: string,
  url: string,
  operation: string,
  response: ResponseData,
  opts: { decodingKind: string; codingPath?: string; expectedType?: string; actualType?: string; parsed?: unknown },
) {
  if (!['emby', 'jellyfin', 'plex'].includes(account.providerId)) return
  const raw = text(response)
  const trimmed = raw.trim()
  const lower = trimmed.slice(0, 256).toLowerCase()
  let topKeys: string[] = []
  let shape: string | undefined
  let hint: string | undefined
  if (opts.parsed !== undefined) {
    if (Array.isArray(opts.parsed)) topKeys = [`$array(len=${opts.parsed.length})`]
    else if (opts.parsed && typeof opts.parsed === 'object') topKeys = Object.keys(opts.parsed as Record<string, unknown>).slice(0, 20)
    shape = redactedShape(opts.parsed)
  } else if (!trimmed) {
    shape = '<empty>'
    hint = 'empty_body'
  } else if (lower.startsWith('<!doctype') || lower.startsWith('<html') || lower.startsWith('<head') || lower.startsWith('<body')) {
    shape = '<html>'
    hint = lower.includes('cloudflare') || lower.includes('just a moment') || lower.includes('cf-chl')
      ? 'cloudflare_html_challenge' : 'html_body'
  } else if (lower.startsWith('<?xml') || lower.startsWith('<')) {
    shape = '<xml>'
    hint = 'xml_or_markup_body'
  } else {
    let parsedValue: unknown
    try { parsedValue = JSON.parse(raw) } catch { parsedValue = undefined }
    if (parsedValue !== undefined) {
      if (Array.isArray(parsedValue)) topKeys = [`$array(len=${parsedValue.length})`]
      else if (parsedValue && typeof parsedValue === 'object') topKeys = Object.keys(parsedValue as Record<string, unknown>).slice(0, 20)
      shape = redactedShape(parsedValue)
    } else {
      shape = `non_json(bytes=${response.body.length})`
      hint = 'invalid_json_syntax'
    }
  }
  const headers = response.headers || {}
  const serverParts = [
    headers.server ? `server=${headers.server.slice(0, 64)}` : '',
    headers['x-application'] ? `app=${headers['x-application'].slice(0, 64)}` : '',
    headers['cf-mitigated'] ? `cf=${headers['cf-mitigated'].slice(0, 32)}` : (headers['cf-ray'] ? 'cf=ray' : ''),
  ].filter(Boolean)
  void nativeCall('report_network_diagnostic', {
    input: {
      service: account.providerId,
      method,
      url,
      operation,
      statusCode: response.status,
      contentType: headers['content-type'],
      bodyBytes: response.body.length,
      serverHeader: serverParts.length ? serverParts.join('; ') : undefined,
      decodingKind: opts.decodingKind,
      codingPath: opts.codingPath || '$',
      expectedType: opts.expectedType || 'JSON',
      actualType: opts.actualType || (trimmed ? 'non_json' : 'empty'),
      responseTopKeys: topKeys,
      failedNodeShape: shape,
      decodingHint: hint,
    },
  }).catch(() => {})
}

export async function json<T>(account: Account, method: string, url: string, body?: unknown,decode:(value:string)=>T=JSON.parse,headers:Record<string,string>={},signal?:AbortSignal): Promise<T> {
  const response = await request(account, method, url, body === undefined ? undefined : JSON.stringify(body), { 'Content-Type': 'application/json',...headers },signal)
  try {
    return decode(text(response))
  } catch (error) {
    reportMediaServerDecodeFailure(account, method, url, 'MediaServerRequest', response, {
      decodingKind: 'data_corrupted',
      codingPath: '$',
      expectedType: 'JSON',
    })
    throw error
  }
}
export function endpoint(account: Account, path: string) { return `${account.baseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}` }
export const playable = (name: string) => /\.(mkv|mp4|mov|webm|avi|m4v|ts|m2ts|mpg|mpeg|flv|wmv)$/i.test(name)
