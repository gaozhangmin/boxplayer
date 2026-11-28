import { afterEach, expect, it, vi } from 'vitest'
import { createBoxPlayerModel } from '../native/boxplayer/resources'
import { createAgentProviderConfig } from '../native/boxplayer/upstream/agent-model'

const captured = vi.hoisted(() => ({ fetch: undefined as typeof fetch | undefined }))
vi.mock('@ai-sdk/openai-compatible', () => ({
  createOpenAICompatible: (settings: { fetch?: typeof fetch }) => {
    captured.fetch = settings.fetch
    return () => ({})
  }
}))
vi.mock('../native/boxplayer/runtimeBindings', () => ({ modelOverride: () => undefined }))
afterEach(() => vi.unstubAllGlobals())

function wrap(kind: 'model' | 'agent') {
  if (kind === 'agent') return createAgentProviderConfig({ baseURL: 'https://fixture.test', modelId: 'fixture' }).providerSettings.fetch!
  createBoxPlayerModel({ model: { baseURL: 'https://fixture.test', modelId: 'fixture', apiKey: '', providerName: 'fixture' }, boxplayerApiBaseURL: 'https://fixture.test' })
  return captured.fetch!
}

for (const kind of ['model', 'agent'] as const) {
  it(`${kind} wrapper ignores absent/non-function preconnect and preserves request handling`, async () => {
    for (const value of [undefined, null, 42, 'not callable']) {
      const source = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) => new Response('{}', { headers: { 'content-type': 'application/json' } }))
      if (value !== undefined) Object.assign(source, { preconnect: value })
      vi.stubGlobal('fetch', source)
      const wrapped = wrap(kind)
      expect('preconnect' in wrapped).toBe(false)
      const response = await wrapped('https://fixture.test', { body: JSON.stringify({ messages: [] }), method: 'POST' })
      expect(response.ok).toBe(true)
      const body = JSON.parse(String(source.mock.calls[0]![1]!.body))
      expect(body.messages).toEqual([])
      if (kind === 'model') expect(body.feature).toBe('ai_search')
      else expect(body.feature).toBeUndefined()
    }
  })
  it(`${kind} wrapper binds callable preconnect to the original fetch`, () => {
    const source = vi.fn(async () => new Response('{}'))
    const preconnect = vi.fn(function (this: unknown, url: string) {
      expect(this).toBe(source)
      expect(url).toBe('https://fixture.test')
    })
    Object.assign(source, { preconnect })
    vi.stubGlobal('fetch', source)
    const wrapped = wrap(kind)
    Reflect.get(wrapped, 'preconnect')('https://fixture.test')
    expect(preconnect).toHaveBeenCalledOnce()
  })
}
