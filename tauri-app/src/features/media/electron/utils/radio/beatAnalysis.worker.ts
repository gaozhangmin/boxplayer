import { analyzeChannel } from './beatAnalysisCore'
self.onmessage = (event: MessageEvent<{left:Float32Array;right:Float32Array|null;sampleRate:number;mode:'mr'|'dj'}>) => {
  const {left,right,sampleRate,mode} = event.data
  try {
    if (right) for(let i=0;i<left.length;i++) left[i]=(left[i]+right[i])*.5
    self.postMessage({result:analyzeChannel(left,sampleRate,mode)})
  } catch { self.postMessage({error:true}) }
}
