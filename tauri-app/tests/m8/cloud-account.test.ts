import {beforeEach,expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>({settings:{} as any,membership:{} as any}))
vi.mock('@/stores/membership',()=>({useMembershipStore:()=>state.membership}))
vi.mock('@/features/media/electron/setting/settingstore',()=>({default:()=>state.settings}))
import {getBoxPlayerAccessToken} from '@/features/media/electron/utils/boxplayerAuth'
beforeEach(()=>{state.settings={apiAIModelProvider:'boxplayer-cloud',apiAICloudAccountId:'bound-account'};state.membership={selectedId:'other-account',accounts:[{id:'bound-account'},{id:'other-account'}]}})
it('uses the model binding instead of whichever BoxPlayer account is currently selected',async()=>{expect(await getBoxPlayerAccessToken()).toBe('native-account:bound-account');state.membership.accounts=[{id:'other-account'}];await expect(getBoxPlayerAccessToken()).rejects.toThrow('已移除')})
it('only migrates unbound built-in settings when the account is unambiguous',async()=>{state.settings.apiAICloudAccountId='';await expect(getBoxPlayerAccessToken()).rejects.toThrow('重新选择');state.membership.accounts=[{id:'only-account'}];expect(await getBoxPlayerAccessToken()).toBe('native-account:only-account');state.membership.accounts=[];await expect(getBoxPlayerAccessToken()).rejects.toThrow('先登录')})
