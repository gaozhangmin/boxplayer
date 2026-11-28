import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state=vi.hoisted(()=>({call:vi.fn()}))
vi.mock('@/platform/native',()=>({nativeCall:(...args:any[])=>state.call(...args)}))
vi.mock('@/features/media/electron/i18n',()=>({t:(key:string)=>key}))
vi.mock('@/features/media/electron/utils/message',()=>({default:{success:vi.fn(),error:vi.fn(),warning:vi.fn()}}))
import AcquisitionWorkspace from '@/features/acquisition/AcquisitionWorkspace.vue'
const task={id:'fixture-run',status:'queued',phase:'search',kind:'movie',progress:0,activity:'Waiting',target:{title:'Fixture Movie',targetPlatform:'aliyun',targetDriveId:'fixture-drive'},events:[],candidates:[],createdAt:1}
beforeEach(()=>{vi.useFakeTimers();state.call.mockReset().mockImplementation(async(_:string,{method}:any)=>{
 if(method==='listRuns')return [task]
 if(method==='listTracking')return [{id:'fixture-tracking',title:'Fixture Series',status:'tracking',seasonNumber:1,totalEpisodes:10,obtainedEpisodes:2,obtainedEpisodeNumbers:[1,2],missingEpisodes:[3],providerAheadEpisodes:[],latestAiredEpisode:3}]
 if(method==='listNotifications')return [{id:'fixture-notification',title:'Fixture completed',status:'completed',message:'Fixture landed',createdAt:Date.now(),read:false}]
 return null
})})
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers()})
it('uses native run queries and cancellation in the exact original task page',async()=>{
 const wrapper=mount(AcquisitionWorkspace,{props:{view:'tasks'}});await flushPromises();expect(wrapper.text()).toContain('Fixture Movie');expect(state.call).toHaveBeenCalledWith('boxplayer_request',{method:'listRuns',args:{limit:60}})
 const button=wrapper.findAll('button').find(button=>button.text()==='common.cancel')||wrapper.findAll('button').find(button=>button.text().includes('ai.media.tasks.forceEnd'))
 expect(button).toBeDefined();await button!.trigger('click');await flushPromises();expect(state.call).toHaveBeenCalledWith('boxplayer_request',{method:'cancelRun',args:{id:'fixture-run'}});wrapper.unmount();const calls=state.call.mock.calls.length;await vi.advanceTimersByTimeAsync(30000);await flushPromises();expect(state.call).toHaveBeenCalledTimes(calls)
})
it('routes original patrol and tracking management to the native sidecar',async()=>{
 const wrapper=mount(AcquisitionWorkspace,{props:{view:'tracking'}});await flushPromises();expect(wrapper.text()).toContain('Fixture Series')
 await wrapper.get('button[title="ai.media.tracking.patrolAllTitle"]').trigger('click');await flushPromises();expect(state.call).toHaveBeenCalledWith('boxplayer_request',{method:'patrol',args:{}});wrapper.unmount();const calls=state.call.mock.calls.length;await vi.advanceTimersByTimeAsync(30000);await flushPromises();expect(state.call).toHaveBeenCalledTimes(calls)
})
it('shows persisted notifications and marks only the displayed records as read',async()=>{
 const wrapper=mount(AcquisitionWorkspace,{props:{view:'notifications'}});await flushPromises();expect(wrapper.text()).toContain('Fixture completed');expect(state.call).toHaveBeenCalledWith('boxplayer_request',{method:'markNotificationsRead',args:{ids:['fixture-notification']}});wrapper.unmount();const calls=state.call.mock.calls.length;await vi.advanceTimersByTimeAsync(30000);await flushPromises();expect(state.call).toHaveBeenCalledTimes(calls)
})
it('requires explicit named confirmation and waits for native tracking cancellation',async()=>{
 const wrapper=mount(AcquisitionWorkspace,{props:{view:'tracking'}});await flushPromises()
 await wrapper.get('button[title="ai.media.tracking.cancelTitle"]').trigger('click')
 expect(wrapper.get('[role="alertdialog"]').text()).toContain('Fixture Series')
 expect(state.call.mock.calls.some(([,args])=>args.method==='endTracking')).toBe(false)
 const confirm=wrapper.get('[role="alertdialog"]').findAll('button').find(button=>button.text()==='common.confirm')!
 await confirm.trigger('click');await flushPromises()
 expect(state.call).toHaveBeenCalledWith('boxplayer_request',{method:'endTracking',args:{id:'fixture-tracking'}})
 expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
 wrapper.unmount()
})
