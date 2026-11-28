import type {Account} from './contracts'
import {json} from './transport'
export interface SourceCapacity {totalBytes:number;usedBytes:number}
export const capacityProviders=new Set(['google','dropbox','onedrive','box','alipan-open','aliyun','baidu','123','115','189','139'])
type RecordValue=Record<string,unknown>
const object=(value:unknown):RecordValue=>value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:{}
function metric(value:unknown){if(typeof value!=='number'&&!(typeof value==='string'&&/^\d+$/.test(value)))throw Error('来源未返回有效容量数值');const n=Number(value);if(!Number.isSafeInteger(n)||n<0)throw Error('来源容量超出有效范围');return n}
export function capacityPair(total:unknown,used:unknown):SourceCapacity{return {totalBytes:metric(total),usedBytes:metric(used)}}
/** Fresh account-bound requests; native transport owns authentication and refresh. */
export async function querySourceCapacity(account:Account):Promise<SourceCapacity>{
 const get=(url:string)=>json<RecordValue>(account,'GET',url)
 const post=(url:string,body:unknown={})=>json<RecordValue>(account,'POST',url,body)
 let data:RecordValue
 switch(account.providerId){
  case 'google': data=object((await get('https://www.googleapis.com/drive/v3/about?fields=storageQuota(limit,usage)')).storageQuota);return capacityPair(data.limit,data.usage)
  case 'onedrive': data=object((await get('https://graph.microsoft.com/v1.0/me/drive?$select=quota')).quota);return capacityPair(data.total,data.used)
  case 'dropbox': data=await post('https://api.dropboxapi.com/2/users/get_space_usage',null);return capacityPair(object(data.allocation).allocated,data.used)
  case 'box':data=await get('https://api.box.com/2.0/users/me?fields=space_amount,space_used');return capacityPair(data.space_amount,data.space_used)
  case 'alipan-open':case 'aliyun':
   data=await post(account.providerId==='alipan-open'?'https://openapi.alipan.com/adrive/v1.0/user/getSpaceInfo':'https://api.aliyundrive.com/v2/databox/get_personal_info')
   if(data.code!==undefined)throw Error('阿里云盘容量查询失败')
   data=object(data.personal_space_info);return capacityPair(data.total_size,data.used_size)
  case 'baidu':data=await get('https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1');if(data.errno!==0)throw Error('百度容量查询失败');return capacityPair(data.total,data.used)
  case '123':data=await get('https://open-api.123pan.com/api/v1/user/info');if(data.code!==0)throw Error('123容量查询失败');data=object(data.data);return capacityPair(data.spacePermanent,data.spaceUsed)
  case '115':data=await get('https://proapi.115.com/open/user/info');if(data.code!==0)throw Error('115容量查询失败');data=object(object(data.data).rt_space_info);return capacityPair(object(data.all_total).size,object(data.all_use).size)
  case '189':data=await get('https://api.cloud.189.cn/portal/getUserSizeInfo.action');if(data.res_code!==0)throw Error('天翼容量查询失败');data=object(data.cloudCapacityInfo);return capacityPair(data.totalSize,data.usedSize)
  case '139':{
   data=await post('https://user-njs.yun.139.com/user/disk/quota/detail',{userDomainId:account.deviceId||''})
   if(data.success===false)throw Error('移动云盘容量查询失败')
   const info=object(data.data??data),totalMb=metric(info.diskSize),freeMb=metric(info.freeDiskSize),mb=1024*1024
   if(freeMb>totalMb)throw Error('移动云盘容量超出有效范围')
   return capacityPair(totalMb*mb,(totalMb-freeMb)*mb)
  }
  default:throw Error('此来源尚无容量适配')
 }
}
