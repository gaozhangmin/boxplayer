import {expect,it} from 'vitest'
import {cloudDriveEntries,preferredCloudEntry} from '@/features/files/cloudNavigation'
import type {FileSidebarEntry} from '@/features/files/sidebar'
it('includes cloud roots without moving favorites, network shares or media servers',()=>{
 const entries:FileSidebarEntry[]=[{id:'a',sourceId:'a',kind:'drive',title:'Ali'},{id:'b',sourceId:'b',kind:'drive',title:'SMB'},{id:'c',sourceId:'c',kind:'mediaServer',title:'Emby'},{id:'f',sourceId:'a',kind:'favorite',title:'Movies'}]
 const clouds=cloudDriveEntries(entries,[{id:'a',providerId:'aliyun'},{id:'b',providerId:'smb'},{id:'c',providerId:'emby'}])
 expect(clouds).toEqual([entries[0]])
 expect(entries).toHaveLength(4)
})
it('restores the last available account and falls back after its removal',()=>{
 const a:FileSidebarEntry={id:'a',sourceId:'a',kind:'drive',title:'A'}
 const b:FileSidebarEntry={id:'b',sourceId:'b',kind:'drive',title:'B'}
 expect(preferredCloudEntry([a,b],'b')).toBe(b)
 expect(preferredCloudEntry([a],'b')).toBe(a)
 expect(preferredCloudEntry([],null)).toBeUndefined()
})
