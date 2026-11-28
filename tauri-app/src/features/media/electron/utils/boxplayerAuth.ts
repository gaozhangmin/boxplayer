import {useMembershipStore} from '@/stores/membership'
import useSettings from '../setting/settingstore'
export async function getBoxPlayerAccessToken(_forceRefresh=false):Promise<string>{
 const membership=useMembershipStore(),settings=useSettings();let account=membership.selectedId
 if(settings.apiAIModelProvider==='boxplayer-cloud'){
  const bound=settings.apiAICloudAccountId
  if(bound){if(!membership.accounts.some(candidate=>candidate.id===bound))throw Error('内置AI绑定的BoxPlayer账号已移除，请重新选择模型');account=bound}
  else{if(membership.accounts.length>1)throw Error('请重新选择内置模型以确认BoxPlayer账号');account=membership.accounts[0]?.id||''}
 }
 if(!account)throw Error('请先登录BoxPlayer账号');return 'native-account:'+encodeURIComponent(account)
}
export const BOXPLAYER_SITE_URL='https://boxplayer.app'
export async function buildProPurchaseUrlForCurrentSession(){return BOXPLAYER_SITE_URL+'/pricing'}
