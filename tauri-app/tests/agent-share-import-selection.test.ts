import {beforeEach,describe,it,expect,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import {reactive} from 'vue'
import ShareImportSelection from '@/features/netdisk-agent/components/ShareImportSelection.vue'
import {nativeCall} from '@/platform/native'
const state=vi.hoisted(()=>({selectSession:vi.fn(),activeSessionId:'session',workspaceRightOpen:false,workspaceRightTab:''}))
vi.mock('@/features/netdisk-agent/state/useAgentStore',()=>({useAgentStore:()=>state}))
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(),asAppError:(e:any)=>({message:e.message||String(e)})}))
const parent='cdaf0000000000000000000000000001',first='a1111111111111111111111111111111',second='b2222222222222222222222222222222'
const props={runId:'run',sourceId:'c55caa1b-82ca-4cc9-9fc5-8a2f2f73a001',parentId:parent,sessionId:'session'}
const listing={reference:'native-reference',folderId:'0',targetName:'QA',items:[{id:first,parentId:'0',name:'movie.mkv',isDir:false,size:7},{id:second,parentId:'0',name:'subtitle.srt',isDir:false,size:4}]}
beforeEach(()=>{vi.clearAllMocks();state.activeSessionId='session';state.workspaceRightOpen=false;state.workspaceRightTab=''})
async function inspect(wrapper:ReturnType<typeof mount>){
 await wrapper.get('input[type=url]').setValue('https://pan.quark.cn/s/ShareQA7a')
 await wrapper.get('input[type=password]').setValue('PRIVATE-CODE')
 vi.mocked(nativeCall).mockResolvedValueOnce(listing)
 await wrapper.get('form').trigger('submit');await flushPromises()
}
describe('Agent share explicit selection',()=>{
 it('sends private link/code only to inspect, freezes exact checked subset and never executes',async()=>{
  const wrapper=mount(ShareImportSelection,{props})
  try{
   await inspect(wrapper)
   expect(nativeCall).toHaveBeenNthCalledWith(1,'agent_share_import_inspect',expect.objectContaining({password:'PRIVATE-CODE',runId:'run',sourceId:props.sourceId,parentId:parent}))
   expect(wrapper.find('input[type=password]').exists()).toBe(false)
   await wrapper.findAll('input[type=checkbox]')[1]!.setValue(true)
   vi.mocked(nativeCall).mockResolvedValueOnce({plan:{id:'plan'},actions:[]})
   await wrapper.findAll('button').find(button=>button.text().includes('生成 L2'))!.trigger('click');await flushPromises()
   expect(nativeCall).toHaveBeenNthCalledWith(2,'agent_share_import_propose',{reference:'native-reference',selectedIds:[second]})
   expect(nativeCall).toHaveBeenCalledTimes(2)
   expect(state.selectSession).toHaveBeenCalledWith('session');expect(state.workspaceRightTab).toBe('staging')
   expect(wrapper.emitted('close')).toHaveLength(1)
  }finally{wrapper.unmount()}
 })
 it('displays native failure and retains selection without claiming draft/success',async()=>{
  const wrapper=mount(ShareImportSelection,{props})
  try{
   await inspect(wrapper);await wrapper.findAll('input[type=checkbox]')[0]!.setValue(true)
   vi.mocked(nativeCall).mockRejectedValueOnce({message:'原生快照已变化'})
   await wrapper.findAll('button').find(button=>button.text().includes('生成 L2'))!.trigger('click');await flushPromises()
   expect(wrapper.get('[role=alert]').text()).toBe('原生快照已变化')
   expect((wrapper.findAll('input[type=checkbox]')[0]!.element as HTMLInputElement).checked).toBe(true)
   expect(state.selectSession).not.toHaveBeenCalled();expect(wrapper.emitted('close')).toBeUndefined()
  }finally{wrapper.unmount()}
 })
 it('empty selection cannot generate a plan',async()=>{
  const wrapper=mount(ShareImportSelection,{props})
  try{await inspect(wrapper);expect(wrapper.findAll('button').find(button=>button.text().includes('生成 L2'))!.attributes('disabled')).toBeDefined();expect(nativeCall).toHaveBeenCalledTimes(1)}finally{wrapper.unmount()}
 })
})
