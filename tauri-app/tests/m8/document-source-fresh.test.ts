import {afterEach,expect,it,vi} from 'vitest'
import {readDocumentSource} from '@/features/intelligence/documentSource'
import {resolveMediaURL} from '@/features/media/mediaPorts'

vi.mock('@/features/media/mediaPorts',()=>({resolveMediaURL:vi.fn()}))
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks()})

it('prepares a fresh media capability and bypasses the HTTP cache for each read',async()=>{
 vi.mocked(resolveMediaURL).mockResolvedValueOnce('https://test.invalid/old').mockResolvedValueOnce('https://test.invalid/new')
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('old')).mockResolvedValueOnce(new Response('new'))
 vi.stubGlobal('fetch',fetcher)
 expect(new TextDecoder().decode(await readDocumentSource('source','same-id'))).toBe('old')
 expect(new TextDecoder().decode(await readDocumentSource('source','same-id'))).toBe('new')
 expect(vi.mocked(resolveMediaURL).mock.calls).toEqual([['source','same-id',true],['source','same-id',true]])
 expect(fetcher.mock.calls.every(([,options])=>options.cache==='no-store')).toBe(true)
})
