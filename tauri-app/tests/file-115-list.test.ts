import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest'
import {nativeCall} from '@/platform/native'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
const account={id:'source',providerId:'115' as const,name:'Fixture',baseUrl:'',authOrigins:[]},id='1234567890123456789',row={fid:id,pid:'0',fn:'电影 Movie.mkv',fc:'1',fs:1024,upt:1700000000,thumb:'https://example.test/preview.jpg'},response=(data:unknown,status=200,headers:Record<string,string>={})=>({status,headers,body:Array.from(new TextEncoder().encode(JSON.stringify(data))),finalUrl:''})
let list:typeof import('@/features/files/drive/drive115Listing')['listDrive115']
beforeEach(async()=>{vi.resetAllMocks();vi.resetModules();vi.useFakeTimers();vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));const {createPinia,setActivePinia}=await import('pinia');setActivePinia(createPinia());const {useFileSourcesStore}=await import('@/stores/fileSources');useFileSourcesStore().accounts=[account];list=(await import('@/features/files/drive/drive115Listing')).listDrive115;vi.mocked(nativeCall).mockResolvedValue(response({code:0,data:[row]}))})
afterEach(()=>vi.useRealTimers())
describe('original 115 queued list and model through native raw transport',()=>{
 it('uses original 200-row query and native protected timeout without renderer credentials',async()=>{const page=await list(account,'drive115_root');expect(page.entries[0]).toMatchObject({id,originalParent:'0',playable:true,modified:1700000000000,electronModel:{icon:'iconfile_video',sizeStr:'1.00KB',thumbnail:row.thumb}});expect((page.entries[0] as any).electronModel.namesearch).toContain('dian');expect(nativeCall).toHaveBeenCalledWith('http_request',{request:expect.objectContaining({providerId:'115',accountId:'source',method:'GET',url:'https://proapi.115.com/open/ufile/files?cid=0&limit=200&offset=0&cur=1&show_dir=1',headers:{},body:null,timeoutMs:30000})})});
 it('preserves original 900ms spacing and parses the prior response before proceeding',async()=>{const first=list(account,'0'),second=list(account,'0');await first;expect(nativeCall).toHaveBeenCalledOnce();await vi.advanceTimersByTimeAsync(899);expect(nativeCall).toHaveBeenCalledOnce();await vi.advanceTimersByTimeAsync(1);await second;expect(nativeCall).toHaveBeenCalledTimes(2)});
 it('skips a cancelled listing while preserving spacing for the next request', async () => {
  const controller = new AbortController()
  const first = list(account, '0')
  const obsolete = expect(list(account, '0', undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  const replacement = list(account, '0')
  await first
  controller.abort()
  await vi.advanceTimersByTimeAsync(900)
  await obsolete
  expect((await replacement).entries[0]?.id).toBe(id)
  expect(nativeCall).toHaveBeenCalledTimes(2)
 })
 it('keeps HTTP429 and Retry-After visible to the original queue and blocks queued requests',async()=>{vi.mocked(nativeCall).mockResolvedValue(response({},429,{'retry-after':'300'}));const first=expect(list(account,'0')).rejects.toThrow('HTTP 429'),second=expect(list(account,'0')).rejects.toThrow('访问上限');await first;await vi.advanceTimersByTimeAsync(900);await second;expect(nativeCall).toHaveBeenCalledOnce();await vi.advanceTimersByTimeAsync(120000);await expect(list(account,'0')).rejects.toThrow('访问上限');expect(nativeCall).toHaveBeenCalledOnce()});
 it.each([{code:99,message:'访问频繁'},{message:'访问频繁'}])('retains original business-rate-limit cooldown and strict failure semantics %j',async body=>{vi.mocked(nativeCall).mockResolvedValue(response(body));await expect(list(account,'0')).rejects.toThrow('访问频繁');await expect(list(account,'0')).rejects.toThrow('访问上限');expect(nativeCall).toHaveBeenCalledOnce()});
 it.each([{...row,fid:Number(id)},{...row,pid:'12'},{...row,fc:'bad'},{...row,fn:''}])('rejects precision or wrong-parent/type/name rows %j',async value=>{vi.mocked(nativeCall).mockResolvedValue(response({code:0,data:[value]}));await expect(list(account,'0')).rejects.toThrow()});
 it('does not fold denied listings into empty folders',async()=>{vi.mocked(nativeCall).mockResolvedValue(response({code:403,message:'Denied'}));await expect(list(account,'0')).rejects.toThrow('Denied')});
 it('binds count-free pagination to the parent and account',async()=>{vi.mocked(nativeCall).mockResolvedValue(response({code:0,data:Array.from({length:200},(_,index)=>({...row,fid:String(index+1)}))}));const first=await list(account,'0');expect(JSON.parse(first.nextCursor!)).toMatchObject({source:account.id,parent:'0',offset:200});await expect(list(account,'12',first.nextCursor)).rejects.toThrow('范围不匹配');vi.mocked(nativeCall).mockResolvedValue(response({code:0,data:[]}));const next=list(account,'0',first.nextCursor);await vi.advanceTimersByTimeAsync(900);expect((await next).nextCursor).toBeUndefined();expect(vi.mocked(nativeCall).mock.calls[1]![1]).toMatchObject({request:{url:expect.stringContaining('offset=200')}})});
 it('rejects duplicate IDs without returning a partial page',async()=>{vi.mocked(nativeCall).mockResolvedValue(response({code:0,data:[row,row]}));await expect(list(account,'0')).rejects.toThrow('身份')});
 it('rejects a repeated previous page before appending or requesting it indefinitely',async()=>{const rows=Array.from({length:200},(_,index)=>({...row,fid:String(index+1)}));vi.mocked(nativeCall).mockResolvedValue(response({code:0,data:rows}));const first=await list(account,'0');const pending=expect(list(account,'0',first.nextCursor)).rejects.toThrow('分页');await vi.advanceTimersByTimeAsync(900);await pending;expect(nativeCall).toHaveBeenCalledTimes(2)});
 it('rejects a provider row pointing to itself as its parent',async()=>{vi.mocked(nativeCall).mockResolvedValue(response({code:0,data:[{...row,fid:'12',pid:'12',fc:'0'}]}));await expect(list(account,'12')).rejects.toThrow('身份')});

 it('detects cycling back to an older full page even after a different intervening page',async()=>{const page=(start:number)=>Array.from({length:200},(_,index)=>({...row,fid:String(start+index)}));vi.mocked(nativeCall).mockResolvedValueOnce(response({code:0,data:page(1)})).mockResolvedValueOnce(response({code:0,data:page(201)})).mockResolvedValueOnce(response({code:0,data:page(1)}));const first=await list(account,'0');const secondPending=list(account,'0',first.nextCursor);await vi.advanceTimersByTimeAsync(900);const second=await secondPending;const third=expect(list(account,'0',second.nextCursor)).rejects.toThrow('重复整页');await vi.advanceTimersByTimeAsync(900);await third;expect(nativeCall).toHaveBeenCalledTimes(3)});

})
