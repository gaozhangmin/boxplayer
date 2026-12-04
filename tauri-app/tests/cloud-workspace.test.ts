import {computed} from 'vue'
import {mount} from '@vue/test-utils'
import {expect,it,vi} from 'vitest'
vi.mock('@/features/files/adapters/filesPorts',()=>({useFilesPorts:()=>({savedSources:computed(()=>[{id:'a',name:'A',folder:{user_id:'a',file_id:''}},{id:'b',name:'B',folder:{user_id:'b',file_id:''}}]),deviceName:'Mac',refresh:vi.fn()})}))
vi.mock('@/features/files/electron/FileSourceBrowser.vue',()=>({default:{props:['source'],template:'<div data-browser>{{source.name}}</div>'}}))
vi.mock('@/features/files/adapters/SourceWindowEntry.vue',()=>({default:{template:'<div data-add />'}}))
import CloudDriveWorkspace from '@/features/files/CloudDriveWorkspace.vue'
it('embeds the selected account manager and switches accounts without opening an add window',async()=>{
 const wrapper=mount(CloudDriveWorkspace,{props:{sourceId:'a'}})
 expect(wrapper.get('[data-browser]').text()).toBe('A')
 expect(wrapper.find('[data-add]').exists()).toBe(false)
 await wrapper.setProps({sourceId:'b'})
 expect(wrapper.get('[data-browser]').text()).toBe('B')
 expect(wrapper.emitted('title')?.at(-1)).toEqual(['B'])
 expect(wrapper.find('[data-add]').exists()).toBe(false)
 wrapper.unmount()
})
it('shows an explicit add action when no account is available',async()=>{
 const wrapper=mount(CloudDriveWorkspace)
 expect(wrapper.find('[data-browser]').exists()).toBe(false)
 expect(wrapper.text()).toContain('连接你的网盘')
 await wrapper.get('button').trigger('click')
 expect(wrapper.find('[data-add]').exists()).toBe(true)
 wrapper.unmount()
})
