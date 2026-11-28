import {expect,it,vi} from 'vitest'
import {defineComponent,h} from 'vue'
import {flushPromises,mount} from '@vue/test-utils'
import {nativeCall} from '@/platform/native'
import {provideMusicDownloads} from '@/features/media/electron/utils/useMusicDownloads'
import {downloadTrackKey} from '@/features/media/electron/utils/musicDownloadStatus'

vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))

it('reads only download records and preserves track progress',async()=>{
 vi.mocked(nativeCall).mockResolvedValueOnce([{accountId:'account',sourceId:'drive',fileId:'track',offset:25,size:100,status:'running'}])
 const component=defineComponent({setup(){const states=provideMusicDownloads();return()=>h('div',JSON.stringify(states.value))}})
 const wrapper=mount(component)
 await flushPromises()
 expect(nativeCall).toHaveBeenCalledWith('transfer_downloads_snapshot')
 expect(JSON.parse(wrapper.text())[downloadTrackKey({user_id:'account',drive_id:'drive',file_id:'track'})]).toEqual({phase:'downloading',progress:.25})
 wrapper.unmount()
})
