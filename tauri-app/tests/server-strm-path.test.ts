import {expect,it,vi,afterEach} from 'vitest'
import {normalizeItem} from '@/features/servers/workspace'
import {request,SourceHttpError} from '@/features/sources/transport'
import {nativeCall} from '@/platform/native'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
const account={id:'server',providerId:'jellyfin' as const,name:'Server',baseUrl:'https://server.test',authOrigins:[]}
afterEach(()=>vi.clearAllMocks())
it('shows STRM item paths with or without a media source',()=>{
 for(const MediaSources of [[],[{Id:'a'}]]){
 const item=normalizeItem({Id:'1',Type:'Movie',Name:'Film',Path:'/Film.strm',MediaSources},false)
 expect(item.versions?.[0]?.filePath).toBe('/Film.strm')
 }
})
it('does not borrow the path of another version or a series',()=>{
 expect(normalizeItem({Id:'1',Type:'Movie',Path:'/Film.strm',MediaSources:[{Id:'a',Path:'/a.mkv'},{Id:'b'}]},false).versions?.[1]?.filePath).toBeUndefined()
 expect(normalizeItem({Id:'1',Type:'Series',Path:'/Series',MediaSources:[]},false).versions).toEqual([])
})
it('reports 403 as permission denied and keeps the HTTP status',async()=>{
 vi.mocked(nativeCall).mockResolvedValue({status:403,body:[],headers:{},finalUrl:''})
 const error=await request(account,'GET','https://server.test').catch(e=>e)
 expect(error).toBeInstanceOf(SourceHttpError)
 expect(error.status).toBe(403)
 expect(error.message).not.toContain('重新登录')
})
