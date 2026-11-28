import {expect,it,vi} from 'vitest'
import {createLandingScanner,landingRoot,type Landing} from '@/features/acquisition/landingScan'
function fixture(){
 let now=0;const handled=new Set<string>();const landing:Landing={runId:'fixture',finishedAt:1,sourceId:'target-account',platform:'aliyun',driveId:'backup-drive',folderId:'season-folder'}
 const ports={list:vi.fn(async()=>[{id:'fixture',status:'completed',finishedAt:1}] as any),resolve:vi.fn(async()=>({...landing})),handled:vi.fn(async(key:string)=>handled.has(key)),acknowledge:vi.fn(async(key:string)=>{handled.add(key)}),scan:vi.fn(async()=>true),busy:()=>false,failed:vi.fn(),now:()=>now}
 return {ports,landing,handled,advance:()=>{now+=60001}}
}
it('scans the completed target account and exact Ali drive folder then durably acknowledges success',async()=>{
 const {ports}=fixture();const scanner=createLandingScanner(ports);await scanner.tick();expect(ports.scan).toHaveBeenCalledWith('target-account',JSON.stringify({driveId:'backup-drive',fileId:'season-folder'}),undefined);expect(ports.resolve).toHaveBeenCalledTimes(2);expect(ports.acknowledge).toHaveBeenCalledWith('fixture:1');await createLandingScanner(ports).tick();expect(ports.scan).toHaveBeenCalledTimes(1)
})
it('retries failed or cancelled scans instead of marking the workflow handled',async()=>{
 const {ports,advance}=fixture();ports.scan.mockRejectedValueOnce(Error('offline'));const scanner=createLandingScanner(ports);await scanner.tick();expect(ports.acknowledge).not.toHaveBeenCalled();await scanner.tick();expect(ports.scan).toHaveBeenCalledTimes(1);advance();await scanner.tick();expect(ports.scan).toHaveBeenCalledTimes(2);expect(ports.acknowledge).toHaveBeenCalledTimes(1)
 const cancelled=fixture();cancelled.ports.scan.mockResolvedValue(false);await createLandingScanner(cancelled.ports).tick();expect(cancelled.ports.acknowledge).not.toHaveBeenCalled()
})
it('refuses a replaced account before scanning and a changed target before acknowledgement',async()=>{
 const {ports}=fixture();ports.resolve.mockRejectedValue(Error('account replaced'));await createLandingScanner(ports).tick();expect(ports.scan).not.toHaveBeenCalled();expect(ports.acknowledge).not.toHaveBeenCalled()
 const second=fixture();second.ports.resolve.mockResolvedValueOnce(second.landing).mockResolvedValue({...second.landing,sourceId:'replacement-account'});await createLandingScanner(second.ports).tick();expect(second.ports.acknowledge).not.toHaveBeenCalled()
})
it('waits for existing scans and prevents overlapping background work',async()=>{
 const {ports}=fixture();ports.busy=()=>true;const scanner=createLandingScanner(ports);await scanner.tick();expect(ports.list).not.toHaveBeenCalled();ports.busy=()=>false
 let release!:(value:boolean)=>void;ports.scan.mockImplementationOnce(()=>new Promise(resolve=>release=resolve));const work=scanner.tick();for(let i=0;i<10&&!release;i++)await Promise.resolve();await scanner.tick();expect(ports.scan).toHaveBeenCalledTimes(1);release(true);await work;scanner.stop();await scanner.tick();expect(ports.scan).toHaveBeenCalledTimes(1)
})
it('leaves active and failed acquisition runs out of landing scans',async()=>{
 const {ports}=fixture();ports.list.mockResolvedValue([{id:'running',status:'transferring',finishedAt:0},{id:'failed',status:'failed',finishedAt:1}] as any);await createLandingScanner(ports).tick();expect(ports.resolve).not.toHaveBeenCalled()
 expect(landingRoot({runId:'x',sourceId:'native-quark',platform:'quark',driveId:'',folderId:'0',finishedAt:1})).toBe('0');expect(()=>landingRoot({runId:'x',sourceId:'native',platform:'unknown',driveId:'',folderId:'folder',finishedAt:1})).toThrow('不支持')
})

it('passes native metadata to the exact scan and refuses changed metadata acknowledgement',async()=>{
 const {ports,landing}=fixture();landing.metadata={tmdbId:114501,mediaType:'tv',seasonNumber:1};
 ports.resolve.mockResolvedValueOnce({...landing}).mockResolvedValue({...landing,metadata:{...landing.metadata,tmdbId:2}});
 await createLandingScanner(ports).tick();expect(ports.scan).toHaveBeenCalledWith(landing.sourceId,landingRoot(landing),landing.metadata);expect(ports.acknowledge).not.toHaveBeenCalled();
})
