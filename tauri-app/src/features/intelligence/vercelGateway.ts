import {createGateway} from 'ai'
import {intelligenceFetch} from './streamFetch'
import {readSecureAIConfig} from './secureConfig'
export const VERCEL_NATIVE_BASE='https://boxplayer-ai.local/gateway/v3/ai'
export function usesVercelGateway(provider:string){
 if(provider==='ai-gateway')return true
 const id=provider.startsWith('cc-switch:')?provider.slice(10):''
 return !!id&&(readSecureAIConfig()['cc-switch:providers']||[]).some((item:any)=>item.id===id&&item.apiFormat==='vercel_gateway')
}
export function nativeVercelGateway(){return createGateway({baseURL:VERCEL_NATIVE_BASE,apiKey:'native-gateway',fetch:intelligenceFetch})}
