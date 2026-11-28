import {PlaybackEnvelope} from '@/features/music/playbackEnvelope'
import type {NativeSpectrumFrame} from '@/features/music/mineradio/NativeSpectrum'
type Call=<T=unknown>(command:string,args?:Record<string,unknown>)=>Promise<T>
interface Load {sessionId:string;url:string;prepare?:boolean;ownerSessionId?:string}
interface Control {sessionId:string;action:string;value?:number;property?:string;propertyValue?:string;nextSessionId?:string}
const stale=()=>({ok:false,error:'音乐会话已变化'})
/** Native owner protocol, isolated from the legacy WebAudio transport. */
export class NativeMusicDecks {
 session=''
 private prepared=''
 private revision=0
 private activation?:{owner:string;next:string;revision:number;promise:Promise<any>}
 private envelope:PlaybackEnvelope
 constructor(private call:Call,private prepareUrl:(url:string)=>Promise<string>){
  this.envelope=new PlaybackEnvelope(()=>this.session,async(sessionId,action,value)=>{await this.raw({sessionId,action,value})})
 }
 private raw(input:Control){return this.call('music_audio_control',{input:{sessionId:input.sessionId,action:input.action,value:input.value??null,property:input.property??null,propertyValue:input.propertyValue??null,nextSessionId:input.nextSessionId??null}})}
 async load(input:Load){
  const prepared=input.prepare===true,owner=this.session
  if(!input.sessionId||!input.url||prepared&&(!owner||input.ownerSessionId!==owner||input.sessionId===owner))return stale()
  this.revision++;this.prepared=''
  if(!prepared){this.session=input.sessionId;this.envelope.reset(this.session)}
  const revision=this.revision
  try{
   const url=await this.prepareUrl(input.url)
   if(revision!==this.revision||this.session!==(prepared?owner:input.sessionId))return stale()
   await this.call('music_audio_load',{sessionId:input.sessionId,url,prepare:prepared,ownerSessionId:prepared?owner:null})
   if(revision!==this.revision||this.session!==(prepared?owner:input.sessionId))return stale()
   if(prepared)this.prepared=input.sessionId
   return {ok:true,sessionId:input.sessionId}
  }catch{return {ok:false,error:'音乐暂时无法加载'}}
 }
 async control(input:Control):Promise<any>{
  // Controls pressed while handoff is in flight belong to that transport, not an obsolete track.
  const activation=this.activation
  if(activation&&input.sessionId===activation.owner&&input.action!=='activatePrepared'){
   const result=await activation.promise
   if(this.revision!==activation.revision)return stale()
   if(result?.ok&&this.session===activation.next)input={...input,sessionId:activation.next}
   else if(this.session!==activation.owner)return stale()
  }
  if(input.sessionId!==this.session){
   if(input.sessionId!==this.prepared||!['setSpeed','setVideoProperty'].includes(input.action))return stale()
   try{await this.raw(input);return {ok:true}}catch{return {ok:false,error:'预载音乐暂时不可用'}}
  }
  if(input.action==='activatePrepared'){
   if(this.activation||!this.prepared||input.nextSessionId!==this.prepared)return stale()
   const pending={owner:this.session,next:this.prepared,revision:this.revision,promise:Promise.resolve<any>(null)}
   this.activation=pending
   pending.promise=(async()=>{
    try{
     await this.raw(input)
     if(this.revision!==pending.revision||this.session!==pending.owner)return stale()
     this.session=pending.next;this.prepared='';this.envelope.handoff(this.session)
     return {ok:true,sessionId:this.session}
    }catch{return {ok:false,error:'下一首音乐暂时不可用'}}
    finally{if(this.activation===pending)this.activation=undefined}
   })()
   return pending.promise
  }
  const revision=['cancelTransition','seek','stop'].includes(input.action)?++this.revision:this.revision
  try{
   if(['cancelTransition','seek','stop'].includes(input.action))this.prepared=''
   if(input.action==='fadePlay'||input.action==='fadePause')await this.envelope.fade(input.sessionId,input.action==='fadePlay',Number(input.value))
   else if(input.action==='setVideoProperty'||input.action==='cancelTransition')await this.raw(input)
   else await this.envelope.control(input.sessionId,input.action,input.value)
   if(input.action==='stop'&&revision===this.revision&&this.session===input.sessionId)this.session=''
   return {ok:true}
  }catch{return {ok:false,error:'音乐控制暂时不可用'}}
 }
 async status(){
  const owner=this.session
  const status=await this.call<any>('music_audio_status')
  if(owner!==this.session)return stale()
  return {ok:true,sessionId:status.sessionId,status,preparedSessionId:status.preparedSessionId,preparedReady:status.preparedReady===true,transitioning:status.transitioning===true}
 }
 async spectrum():Promise<NativeSpectrumFrame|null>{const owner=this.session;if(!owner)return null;const frame=await this.call<NativeSpectrumFrame|null>('music_audio_spectrum');return owner===this.session&&frame?.sessionId===owner?frame:null}
 stop(){return this.session?this.control({sessionId:this.session,action:'stop'}):Promise.resolve({ok:true})}
}
