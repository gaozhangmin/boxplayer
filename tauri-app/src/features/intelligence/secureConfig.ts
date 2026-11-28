import {emit} from '@tauri-apps/api/event'
import {nativeCall} from '@/platform/native'
let config:Record<string,any>={};let queue=Promise.resolve()
export async function loadSecureAIConfig(){const loaded=await nativeCall<Record<string,any>>('intelligence_config',{operation:'get'});config=loaded;return structuredClone(config)}
export function readSecureAIConfig(){return structuredClone(config)}
export function saveSecureAIConfig(patch:Record<string,any>):Promise<void>{
 const work=queue.then(async()=>{for(let attempt=0;attempt<3;attempt++){
  const next={...config,...patch,...(patch.settings?{settings:{...config.settings,...patch.settings}}:{})}
  try{config=await nativeCall<Record<string,any>>('intelligence_config',{operation:'put',data:next});await emit('intelligence:config-changed');return}catch(error){if((error as {code?:string}).code!=='INTELLIGENCE_CONFIG_CONFLICT'||attempt===2)throw error;await loadSecureAIConfig()}
 }});queue=work.catch(()=>{});return work
}

/** Reapply the mutation to the fresh document after a revision conflict. A stale
 * array snapshot must never overwrite another window's provider additions. */
export function mutateSecureAIConfig(update:(current:Record<string,any>)=>Record<string,any>):Promise<Record<string,any>>{
 const work=queue.then(async()=>{await loadSecureAIConfig();for(let attempt=0;attempt<3;attempt++){
  const next=update(structuredClone(config));
  try{config=await nativeCall<Record<string,any>>('intelligence_config',{operation:'put',data:next});await emit('intelligence:config-changed');return structuredClone(config)}catch(error){if((error as {code?:string}).code!=='INTELLIGENCE_CONFIG_CONFLICT'||attempt===2)throw error;await loadSecureAIConfig()}
 }throw Error('AI配置冲突，请重试')});queue=work.then(()=>{},()=>{});return work
}
