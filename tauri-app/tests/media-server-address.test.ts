import { expect, it } from 'vitest'
import { buildMediaServerAddress, type ServerHttpsMode } from '@/features/files/electron/mediaServerAddress'

const cases: [string, string, string, string, ServerHttpsMode, string, string][] = [
  ["bare host","nas.local","","","auto","8096","http://nas.local:8096"],
  ["bare IPv4","192.0.2.1","","","auto","8096","http://192.0.2.1:8096"],
  ["bare path","nas.local/emby","","","auto","8096","http://nas.local:8096/emby"],
  ["bare IPv6","[2001:db8::1]","","","auto","8096","http://[2001:db8::1]:8096"],
  ["bare explicitly 80","nas.local:80","","","auto","8096","http://nas.local"],
  ["bare explicitly 443","nas.local:443","","","auto","8096","https://nas.local"],
  ["full standard HTTP","http://nas.local/emby","","","auto","8096","http://nas.local/emby"],
  ["full reverse proxy","https://proxy.test/emby","","","auto","8096","https://proxy.test/emby"],
  ["explicit HTTP 443","http://proxy.test:443/emby","","","auto","8096","http://proxy.test:443/emby"],
  ["explicit HTTP 80","http://proxy.test:80","","","auto","8096","http://proxy.test"],
  ["explicit HTTPS IPv6 port","https://[2001:db8::1]:8920/media","","","auto","8096","https://[2001:db8::1]:8920/media"],
  ["advanced port/https","nas.local","8920","","on","8096","https://nas.local:8920"],
  ["advanced explicitly chosen port","https://proxy.test","9443","","auto","8096","https://proxy.test:9443"],
  ["force HTTP preserves typed HTTPS 443","https://proxy.test:443","","","off","8096","http://proxy.test:443"],
  ["explicit path override","https://proxy.test/original","","/new","auto","8096","https://proxy.test/new"],
  ["reject URL credentials","https://u:p@proxy.test","","","auto","8096","ERROR"],
  ["reject query","https://proxy.test?token=synthetic","","","auto","8096","ERROR"],
  ["reject fragment","https://proxy.test#abc","","","auto","8096","ERROR"],
  ["reject unsupported scheme","ftp://nas.local","","","auto","8096","ERROR"],
  ["reject explicit port zero","nas.local:0","","","auto","8096","ERROR"],
  ["reject advanced port overflow","nas.local","65536","","auto","8096","ERROR"],
]

it.each(cases)('%s', (_label, address, port, path, mode, defaultPort, expected) => {
  if (expected === 'ERROR') {
    expect(() => buildMediaServerAddress(address, port, path, mode, defaultPort)).toThrow()
  } else {
    expect(buildMediaServerAddress(address, port, path, mode, defaultPort).baseUrl).toBe(expected)
  }
})

it('keeps the historical conflict precedence of the embedded and unified source forms', () => {
  expect(buildMediaServerAddress('https://proxy.test:9443/emby', '8920', '', 'auto', '8096').baseUrl)
    .toBe('https://proxy.test:9443/emby')
  expect(buildMediaServerAddress('https://proxy.test:9443/emby', '8920', '', 'auto', '8096', 'advanced').baseUrl)
    .toBe('https://proxy.test:8920/emby')
  expect(buildMediaServerAddress('https://proxy.test/emby', '8920', '', 'auto', '8096').baseUrl)
    .toBe('https://proxy.test:8920/emby')
})
