import {afterEach,expect,it,vi} from 'vitest'
import {analyzeBeatInWorker} from '@/features/media/electron/utils/radio/beatAnalysisWorker'
import {analyzeChannel} from '@/features/media/electron/utils/radio/beatAnalysisCore'
afterEach(()=>vi.unstubAllGlobals())
it('terminates cancelled PCM jobs and transfers copies without detaching playback channels',async()=>{
 const jobs:any[]=[]
 vi.stubGlobal('Worker',class{terminate=vi.fn();onmessage:any;onerror:any;onmessageerror:any;postMessage=vi.fn();constructor(){jobs.push(this)}})
 const original=new Float32Array([.1,.2,.3]),audio={sampleRate:8000,numberOfChannels:1,getChannelData:()=>original} as unknown as AudioBuffer
 const controller=new AbortController(),pending=analyzeBeatInWorker(audio,'mr',controller.signal)
 const rejection=expect(pending).rejects.toMatchObject({name:'AbortError'})
 const [payload,transfer]=jobs[0].postMessage.mock.calls[0]
 expect(payload.left).not.toBe(original);expect(payload.left).toEqual(original)
 expect(transfer).toEqual([payload.left.buffer]);expect(payload).not.toHaveProperty('url')
 controller.abort();await rejection;expect(jobs[0].terminate).toHaveBeenCalledOnce()
 const next=analyzeBeatInWorker(audio,'dj')
 jobs[1].onmessage({data:{result:{bpm:120,peaks:1,peakTimes:[.5]}}})
 await expect(next).resolves.toMatchObject({bpm:120});expect(jobs[1].terminate).toHaveBeenCalledOnce()
 expect(original.length).toBe(3)
})
it('retains the existing MR and DJ analysis on a generated pulse train',()=>{
 const sampleRate=8000,pcm=new Float32Array(sampleRate*12)
 for(let i=0;i<pcm.length;i++){const time=i/sampleRate,phase=time%.5;pcm[i]=Math.sin(time*2*Math.PI*80)*Math.exp(-phase*32)}
 for(const mode of ['mr','dj'] as const){const result=analyzeChannel(pcm,sampleRate,mode);expect(result.bpm).toBeGreaterThanOrEqual(118);expect(result.bpm).toBeLessThanOrEqual(122);expect(result.peaks).toBeGreaterThan(10)}
})
