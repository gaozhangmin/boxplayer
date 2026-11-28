let last=0,queue=Promise.resolve()
export function runRateLimitedScanRequest<T>(_scope:string,task:()=>Promise<T>):Promise<T>{const result=queue.then(async()=>{const wait=Math.max(0,200-(Date.now()-last));if(wait)await new Promise(done=>setTimeout(done,wait));last=Date.now();return task()});queue=result.then(()=>{},()=>{});return result}
