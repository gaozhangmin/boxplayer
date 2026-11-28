import {beforeEach,expect,it,vi} from 'vitest'
import {capacityPair,querySourceCapacity} from '@/features/sources/capacity'
import {json} from '@/features/sources/transport'
import type {Account} from '@/features/sources/contracts'
vi.mock('@/features/sources/transport',()=>({json:vi.fn()}))
beforeEach(()=>vi.clearAllMocks())
const account=(providerId:Account['providerId']):Account=>({id:'fixture',name:'Fixture',providerId,baseUrl:'',authOrigins:[]})
it.each([
 ['google',{storageQuota:{limit:'1000',usage:'0'}}],['onedrive',{quota:{total:1000,used:0}}],['dropbox',{used:0,allocation:{allocated:1000}}],['box',{space_amount:1000,space_used:0}],
 ['alipan-open',{personal_space_info:{total_size:1000,used_size:0}}],['aliyun',{personal_space_info:{total_size:1000,used_size:0}}],['baidu',{errno:0,total:1000,used:0}],['123',{code:0,data:{spacePermanent:1000,spaceUsed:0}}],['115',{code:0,data:{rt_space_info:{all_total:{size:'1000'},all_use:{size:'0'}}}}],['189',{res_code:0,cloudCapacityInfo:{totalSize:1000,usedSize:0}}]
] as const)('queries fresh %s quota without returning credentials',async(provider,response)=>{
 vi.mocked(json).mockResolvedValue(response)
 expect(await querySourceCapacity(account(provider))).toEqual({totalBytes:1000,usedBytes:0})
 expect(json).toHaveBeenCalledTimes(1);expect(vi.mocked(json).mock.calls[0]![2]).toMatch(/^https:\/\//)
})
it('queries fresh 139 quota in MB and converts to bytes',async()=>{
 vi.mocked(json).mockResolvedValue({success:true,data:{diskSize:1024,freeDiskSize:256}})
 expect(await querySourceCapacity(account('139'))).toEqual({totalBytes:1024*1024*1024,usedBytes:768*1024*1024})
 expect(vi.mocked(json).mock.calls[0]![2]).toBe('https://user-njs.yun.139.com/user/disk/quota/detail')
})
it('rejects absent, unlimited-without-limit, unsafe and failed response values',async()=>{
 for(const value of [undefined,null,'',-1,Infinity,'unlimited',Number.MAX_SAFE_INTEGER+1])expect(()=>capacityPair(value,0)).toThrow()
 vi.mocked(json).mockResolvedValue({errno:1,total:1000,used:0});await expect(querySourceCapacity(account('baidu'))).rejects.toThrow('查询失败')
 vi.mocked(json).mockResolvedValue({storageQuota:{usage:'12'}});await expect(querySourceCapacity(account('google'))).rejects.toThrow('数值')
 vi.mocked(json).mockRejectedValue(Error('HTTP 403'));await expect(querySourceCapacity(account('box'))).rejects.toThrow('403')
})
