// Vue/native adaptation of Mineradio 02-listen-stats.js. Local only: no report API.
import type { IPageMusicTrack } from '@/features/media/electron/store/appstore'
import { musicTrackKey } from '@/features/media/electron/utils/musicPlayerStorage'
import { musicPlaybackSource } from '../playbackSource'

const STORE = 'boxplayer-mineradio-listening-v1'
export const LISTENING_CHANGED = 'boxplayer:mineradio-listening-changed'
type Record = { id: string; key: string; day: string; title: string; artist: string; source: 'local'|'cloud'|'server'; listenMs: number; maxProgress: number; completed: boolean; updatedAt: number }
type StorageLike = Pick<Storage, 'getItem'|'setItem'>
const pending = new Map<string, Record>()
let writeFailed = false
export function listeningDay(now: number): string {
  const date = new Date(now)
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`
}
function read(storage: StorageLike): Record[] {
  const raw=storage.getItem(STORE)
  if(raw===null)return []
  const state=JSON.parse(raw)
  if(state?.version!==1||!Array.isArray(state.records))throw Error('Invalid listening history')
  const ids=new Set<string>()
  for(const r of state.records){
    if(!r||['id','key','day','title','artist'].some(k=>typeof r[k]!=='string')||!/^\d{4}-\d{2}-\d{2}$/.test(r.day)||!['local','cloud','server'].includes(r.source)||!Number.isFinite(r.listenMs)||r.listenMs<0||!Number.isFinite(r.maxProgress)||r.maxProgress<0||r.maxProgress>1||typeof r.completed!=='boolean'||!Number.isFinite(r.updatedAt)||ids.has(r.id))throw Error('Invalid listening record')
    ids.add(r.id)
  }
  return state.records
}
function merge(records: Record[], record: Record): Record[] {
  const old=records.find(r=>r.id===record.id)
  if(old&&old.key!==record.key)throw Error('Listening session identity changed')
  if(old&&old.listenMs>=record.listenMs&&old.updatedAt>=record.updatedAt&&(!record.completed||old.completed))return records
  return [...records.filter(r=>r.id!==record.id),{...record,listenMs:Math.max(old?.listenMs||0,record.listenMs),completed:!!old?.completed||record.completed}]
}
function notify(){if(typeof window!=='undefined')window.dispatchEvent(new Event(LISTENING_CHANGED))}

export type ListenSample={sessionId:string;track:IPageMusicTrack|null|undefined;playing:boolean;loading:boolean;position:number;duration:number;speed?:number;now:number}
function heardDelta(previous:ListenSample,sample:ListenSample){
  if(!previous.playing||previous.loading||sample.loading)return 0
  const wall=Math.max(0,sample.now-previous.now),audio=(sample.position-previous.position)*1000
  const speed=Number.isFinite(sample.speed)&&sample.speed!>0?sample.speed!:1
  return audio>0&&audio<=wall*Math.max(1,speed)+700?Math.min(audio,wall,4200):0
}
/** Counts advancing audio bounded by elapsed wall time; seeking, stalls and paused time add nothing. */
export class ListeningRecorder {
  private record: Record|null=null
  private previous: ListenSample|null=null
  private lastSave=0
  private lastNotify=0
  constructor(private storage:StorageLike,private publish=true){}
  private announce(now:number,force=false){if(this.publish&&(force||now-this.lastNotify>=1000)){this.lastNotify=now;notify()}}
  private save(force=false,continuingDay=false){
    const r=this.record
    if(!r||r.listenMs<=0||!(continuingDay||r.completed||r.listenMs>=45000||r.maxProgress>=.5||(!this.previous?.duration&&r.listenMs>=30000)))return
    if(!force&&r.updatedAt-this.lastSave<5000)return
    try{const records=merge(read(this.storage),r);this.storage.setItem(STORE,JSON.stringify({version:1,records}));this.lastSave=r.updatedAt;writeFailed=false}
    catch{writeFailed=true}
  }
  observe(sample:ListenSample){
    const source=sample.track&&musicPlaybackSource(sample.track)
    if(!source||!sample.sessionId||!Number.isFinite(sample.position)||!Number.isFinite(sample.now)){this.finish();return}
    const key=musicTrackKey(sample.track),day=listeningDay(sample.now),id=`${sample.sessionId}|${day}`
    if(this.record?.id!==id||this.record.key!==key){
      let carry=0
      if(this.record&&this.previous&&this.previous.sessionId===sample.sessionId&&this.record.key===key&&this.record.day!==day){
        const delta=heardDelta(this.previous,sample),boundary=new Date(sample.now);boundary.setHours(0,0,0,0)
        const before=Math.min(delta,Math.max(0,boundary.getTime()-this.previous.now))
        this.record.listenMs+=before;this.record.updatedAt=boundary.getTime()-1
        this.save(true,true);carry=delta-before
      }
      this.finish()
      this.record={id,key,day,title:sample.track!.title||sample.track!.file_name,artist:sample.track!.artist||'',source,listenMs:carry,maxProgress:0,completed:false,updatedAt:sample.now}
      this.previous=sample
      this.lastSave=0
    }else{
      const previous=this.previous
      if(previous)this.record.listenMs+=heardDelta(previous,sample)
      this.previous=sample
    }
    this.record.title=sample.track!.title||sample.track!.file_name
    this.record.artist=sample.track!.artist||''
    this.record.maxProgress=Math.max(this.record.maxProgress,sample.duration>0?Math.min(1,Math.max(0,sample.position/sample.duration)):0)
    this.record.updatedAt=sample.now
    if(this.publish)pending.set(this.record.id,{...this.record})
    this.save(!sample.playing)
    this.announce(sample.now,!sample.playing)
  }
  complete(sessionId:string){if(this.record&&this.previous?.sessionId===sessionId){this.record.completed=true;this.save(true);this.announce(this.record.updatedAt,true)}}
  finish(){
    if(!this.record)return
    this.save(true)
    if(this.publish){pending.delete(this.record.id);notify()}
    this.record=null;this.previous=null
  }
}

export function listeningSummary(storage:StorageLike,now=Date.now()){
  try{
    let records=read(storage)
    for(const record of pending.values())if(record.listenMs>0)records=merge(records,record)
    const day=listeningDay(now),today=records.filter(r=>r.day===day),artists=new Map<string,number>(),keys=new Set<string>()
    for(const record of today){keys.add(record.key);for(const artist of record.artist.split(/\s*\/\s*|\s*,\s*|、|&/).map(s=>s.trim()).filter(Boolean))artists.set(artist,(artists.get(artist)||0)+record.listenMs)}
    const topArtist=[...artists].sort((a,b)=>b[1]-a[1])[0]?.[0]||''
    const days=new Set(records.filter(r=>r.listenMs>0).map(r=>r.day)),cursor=new Date(now);cursor.setHours(0,0,0,0)
    if(!days.has(listeningDay(cursor.getTime())))cursor.setDate(cursor.getDate()-1)
    let streak=0
    while(days.has(listeningDay(cursor.getTime()))){streak++;cursor.setDate(cursor.getDate()-1)}
    return {available:true,error:writeFailed?'save':'',listenMs:today.reduce((sum,r)=>sum+r.listenMs,0),songCount:keys.size,topArtist,streak}
  }catch{return {available:false,error:'read',listenMs:0,songCount:0,topArtist:'',streak:0}}
}
