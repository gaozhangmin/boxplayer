export type ServerHttpsMode = 'auto' | 'on' | 'off'
export type ServerPortPrecedence = 'address' | 'advanced'

/** Automatic preserves an explicit URL scheme, or uses HTTPS for port 443. */
export function buildMediaServerAddress(address: string, port: string, path: string, mode: ServerHttpsMode, defaultPort = '', portPrecedence: ServerPortPrecedence = 'address') {
  const raw = address.trim()
  if (!raw || /\s/.test(raw)) throw new Error('Invalid host')
  const explicit = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
  const url = new URL(explicit ? raw : 'http://' + raw)
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) throw new Error('Invalid address')
  const suppliedPort = port.trim()
  if (suppliedPort && (!/^\d+$/.test(suppliedPort) || Number(suppliedPort) < 1 || Number(suppliedPort) > 65535)) throw new Error('Invalid port')
  // URL.port omits a scheme's default port; retain one explicitly entered in the authority.
  const authority = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#\\]/, 1)[0]
  const typedPort = authority.match(/:(\d+)$/)?.[1]
  const addressPort = url.port || (typedPort ? String(Number(typedPort)) : '')
  if (addressPort && Number(addressPort) < 1) throw new Error('Invalid port')
  // Keep each form's historical precedence when both fields specify a port.
  const chosenPort = portPrecedence === 'advanced' ? suppliedPort || addressPort : addressPort || suppliedPort
  // A default only applies to bare addresses without either explicit port.
  const effectivePort = chosenPort || (explicit ? '' : defaultPort)
  const useHttps = mode === 'on' || (mode === 'auto' && (explicit ? url.protocol === 'https:' : effectivePort === '443'))
  url.protocol = useHttps ? 'https:' : 'http:'
  url.port = effectivePort
  const inputPath = path.trim()
  if (inputPath) url.pathname = '/' + inputPath.replace(/^\/+/, '')
  const normalizedPath = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')
  return { baseUrl: url.origin + normalizedPath, host: url.hostname, port: url.port, path: normalizedPath, useHttps }
}
