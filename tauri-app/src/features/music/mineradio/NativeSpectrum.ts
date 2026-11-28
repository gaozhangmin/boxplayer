export interface NativeSpectrumFrame {
  sessionId: string
  sampleRate: number
  bins: number[]
  rms?: number | null
  position?:number
}
/** One bounded request at a time; never reuse another track's or an expired frame. */
export class NativeSpectrumReader {
  private session = ''
  private generation = 0
  private busy = false
  private requested = -Infinity
  private received = -Infinity
  private frame: {sampleRate:number;fftSize:number;bins:Uint8Array<ArrayBuffer>;rms:number|null;frameId:number;time?:number} | null = null
  private frameId=0
  constructor(private fetchFrame:()=>Promise<NativeSpectrumFrame|null>,private now=()=>performance.now()){}
  reset(session='') {
    this.generation++;this.session=session;this.frame=null;this.received=-Infinity;this.requested=-Infinity
  }
  read(session:string,enabled:boolean) {
    if(session!==this.session)this.reset(session)
    if(!enabled||!session){if(this.frame||this.session)this.reset();return null}
    const now=this.now()
    if(!this.busy&&now-this.requested>=50){
      this.busy=true;this.requested=now
      const generation=this.generation
      void this.fetchFrame().then(frame=>{
        if(generation!==this.generation||this.session!==session)return
        if(!frame||frame.sessionId!==session||!Number.isFinite(frame.sampleRate)||frame.sampleRate<8000||frame.sampleRate>384000||![128,1024].includes(frame.bins.length)||frame.bins.some(n=>!Number.isInteger(n)||n<0||n>255)) {this.frame=null;return}
        const rms=typeof frame.rms==='number'&&Number.isFinite(frame.rms)&&frame.rms>=0&&frame.rms<=1?frame.rms:null
        const time=typeof frame.position==='number'&&Number.isFinite(frame.position)&&frame.position>=0?frame.position:undefined
        this.frame={sampleRate:frame.sampleRate,fftSize:frame.bins.length*2,bins:new Uint8Array(frame.bins),rms,frameId:++this.frameId,time};this.received=this.now()
      }).catch(()=>{if(generation===this.generation)this.frame=null}).finally(()=>{this.busy=false})
    }
    return now-this.received<=200?this.frame:null
  }
}
