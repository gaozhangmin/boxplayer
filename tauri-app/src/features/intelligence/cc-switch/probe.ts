import {nativeCall} from '@/platform/native'
import type {GatewayProvider} from './providerConfig'
export interface FetchedModel{id:string;ownedBy?:string|null}
export interface ProbeResult{ok:boolean;modelId:string;elapsedMs:number}
export function probeProvider<T extends FetchedModel[]|ProbeResult>(provider:GatewayProvider,operation:'models'|'test',signal:AbortSignal):Promise<T>{
 const requestId=crypto.randomUUID()
 if(signal.aborted)return Promise.reject(new DOMException('Cancelled','AbortError'))
 const cancel=()=>{void nativeCall('intelligence_fetch_cancel',{requestId}).catch(()=>{})}
 signal.addEventListener('abort',cancel,{once:true})
 return nativeCall<T>('intelligence_probe',{requestId,provider:structuredClone(provider),operation}).then(result=>{if(signal.aborted)throw new DOMException('Cancelled','AbortError');return result}).finally(()=>signal.removeEventListener('abort',cancel))
}
