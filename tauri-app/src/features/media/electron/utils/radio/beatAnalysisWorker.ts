import type { analyzeChannel } from './beatAnalysisCore'
type Result = ReturnType<typeof analyzeChannel>
function stopped(){return new DOMException('Beat analysis cancelled','AbortError')}

/** Only copied PCM goes to a per-job worker; URLs, credentials and playback buffers stay in the owner. */
export function analyzeBeatInWorker(audio:AudioBuffer,mode:'mr'|'dj',signal?:AbortSignal):Promise<Result> {
  if(signal?.aborted)return Promise.reject(stopped())
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./beatAnalysis.worker.ts',import.meta.url),{type:'module'})
    const cleanup=()=>{worker.terminate();signal?.removeEventListener('abort',abort)}
    const abort=()=>{cleanup();reject(stopped())}
    worker.onmessage=(event:MessageEvent<{result?:Result;error?:boolean}>)=>{
      cleanup()
      if(event.data.error||!event.data.result)reject(new Error('Beat analysis failed'))
      else resolve(event.data.result)
    }
    worker.onerror=()=>{cleanup();reject(new Error('Beat analysis worker failed'))}
    worker.onmessageerror=()=>{cleanup();reject(new Error('Beat analysis result unavailable'))}
    signal?.addEventListener('abort',abort,{once:true})
    try {
      const left=audio.getChannelData(0).slice()
      const right=audio.numberOfChannels>1?audio.getChannelData(1).slice():null
      worker.postMessage({left,right,sampleRate:audio.sampleRate,mode},right?[left.buffer,right.buffer]:[left.buffer])
    } catch(error) {cleanup();reject(error)}
  })
}
