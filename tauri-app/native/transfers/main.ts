import {StartUpload} from './upstream/workerpage/uploader'
import AliUploadDisk from './upstream/aliapi/uploaddisk'
import {bind,current,receive,nativeFetch,checkpoint,quarkRequest,getCloud123Token} from './ports'
import {reuseQuarkIgnoredChild} from './quarkIgnore'
import {reuseCloud123IgnoredChild} from './cloud123Ignore'
import {createInterface} from 'node:readline'
console.log=console.warn=console.error=()=>{}
;(globalThis as any).window={speedLimte:Infinity,Electron:undefined}
globalThis.fetch=nativeFetch as typeof fetch
let running=false
const lines=createInterface({input:process.stdin,crlfDelay:Infinity})
lines.on('line',line=>{try{const message=JSON.parse(line);if(message.type==='reply'){receive(message);return}if(message.type==='cancel'){if(current)current.IsRunning=false;return}if(message.type!=='run'||running)return;running=true;bind(message.file,message.provider,message.baiduPcsAppId)
 const progress=setInterval(()=>{if(current){current.Info.uploadSize=AliUploadDisk.GetFileUploadSpeed(current.UploadID);void checkpoint().catch(()=>{})}},500)
 const upload=async()=>{if(message.provider==='quark'&&await reuseQuarkIgnoredChild(current,endpoint=>quarkRequest(current.user_id,endpoint,{method:'GET'})))return;if(message.provider==='123'&&await reuseCloud123IgnoredChild(current,async query=>{const token=await getCloud123Token(current.user_id);if(!token?.access_token)throw Error('123 授权不可用');const response=await nativeFetch('https://open-api.123pan.com/api/v2/file/list?'+query,{headers:{Authorization:`Bearer ${token.access_token}`,Platform:'open_platform'}});if(!response.ok)throw Error('123 目录读取失败');return response.json()}))return;await StartUpload(current)}
 void upload().then(async()=>{clearInterval(progress);await checkpoint();process.stdout.write(JSON.stringify({type:'result',info:current.Info,file:current.File})+'\n');lines.close()}).catch(error=>{clearInterval(progress);const reason=error instanceof Error&&['C123_PAGE','C123_FILE_ID_STRING','C123_FILE_ID_INVALID','C123_FILE_ID_DUPLICATE','C123_PARENT','C123_ENTRY','C123_TRASH'].includes(error.message)?error.message:'UPLOAD_PROTOCOL';process.stdout.write(JSON.stringify({type:'failure',code:reason})+'\n');lines.close()})
 }catch{process.stdout.write(JSON.stringify({type:'failure',code:'UPLOAD_PROTOCOL'})+'\n');process.exitCode=2;lines.close()}})
