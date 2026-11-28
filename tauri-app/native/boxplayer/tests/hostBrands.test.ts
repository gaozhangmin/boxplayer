import {expect,it} from 'bun:test'
import {installHostBrands,isBoxPlayerDriveAuthError} from '../hostBrands'
import {getStorageBrand,allowedResourceTypesForKinds,STORAGE_BRANDS} from '../upstream/storage-brands'
import {getStorageSkill,registerHostStorageSkill} from '../upstream/acquisition-v2/skill'
import {normalizeResourceType} from '../upstream/pansou-provider'
installHostBrands()
it('adds BoxPlayer brands without changing the designated upstream brand skills or URL shape checks',()=>{
 const count=STORAGE_BRANDS.length;installHostBrands();expect(STORAGE_BRANDS.length).toBe(count)
 expect(getStorageBrand('quark').writeScope).toBe('parents');expect(getStorageBrand('guangya').writeScope).toBe('listed')
 expect(allowedResourceTypesForKinds(getStorageBrand('pikpak').resourceProviderKinds)).toContain('pikpak');expect(allowedResourceTypesForKinds(getStorageBrand('aliyun').resourceProviderKinds)).toEqual(['aliyun'])
 expect(getStorageSkill('aliyun')).toContain('阿里云盘');expect(getStorageSkill('cloud123')).toContain('离线下载');expect(()=>registerHostStorageSkill('quark','fake')).toThrow('Cannot replace')
 expect(normalizeResourceType('115','https://alipan.com/s/abcdefghijk')).toBe('aliyun');expect(normalizeResourceType('aliyun','https://pan.quark.cn/s/abcdefghijk')).toBe('quark')
 for(const url of ['https://evil.test/alipan.com/s/abcdefghijk','https://alipan.com.evil.test/s/abcdefghijk','https://private@alipan.com/s/abcdefghijk','https://alipan.com/not-a-share'])expect(normalizeResourceType('aliyun',url)).toBeNull()
 expect(isBoxPlayerDriveAuthError(Error('BOXPLAYER_DRIVE_AUTH: fixture'))).toBe(true)
})
