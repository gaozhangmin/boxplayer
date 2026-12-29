import {expect,test} from 'bun:test'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import crypto from 'node:crypto'
// Use the packaged native-only executable with synthetic RPC replies, never provider services.
const triple=process.platform==='darwin'?`${process.arch==='arm64'?'aarch64':'x86_64'}-apple-darwin`:process.platform==='win32'?`${process.arch==='arm64'?'aarch64':'x86_64'}-pc-windows-msvc`:`${process.arch==='arm64'?'aarch64':'x86_64'}-unknown-linux-gnu`
const binary=process.env.BOXPLAYER_TRANSFER_HOST_FIXTURE_BINARY||path.resolve(path.dirname(fileURLToPath(import.meta.url)),`../../../src-tauri/binaries/boxplayer-host-${triple}${process.platform==='win32'?'.exe':''}`)
test('compiled upload host uses framed native IO and exits with the final file receipt',async()=>{
 const child=spawn(binary,['--transfer'],{stdio:['pipe','pipe','pipe']}),lines=createInterface({input:child.stdout});let stderr='',checkpoints=0,read=false;child.stderr.on('data',chunk=>{stderr+=String(chunk)})
 const result=new Promise<any>((resolve,reject)=>{child.once('error',reject);lines.on('line',line=>{try{const frame=JSON.parse(line);if(frame.type==='result'){resolve(frame);return}if(frame.type!=='request'){reject(Error('invalid IPC frame'));return}let result:any;switch(frame.method){case'credential':result={user_id:'synthetic',access_token:'synthetic-token',token_type:'Bearer',tokenfrom:'google'};break;case'stat':result={size:6,mtime:1};break;case'read':read=true;result={base64:Buffer.from('abcdef').subarray(frame.args.offset,frame.args.offset+frame.args.length).toString('base64')};break;case'checkpoint':checkpoints++;result=null;break;case'http':result=frame.args.method==='POST'?{status:200,headers:{location:'https://www.googleapis.com/upload/synthetic-session'},base64:''}:{status:200,headers:{},base64:Buffer.from(JSON.stringify({id:'synthetic-file'})).toString('base64')};break;default:throw Error('unexpected native RPC '+frame.method)}child.stdin.write(JSON.stringify({type:'reply',id:frame.id,result})+'\n')}catch(error){reject(error)}});child.once('exit',code=>{if(code!==0)reject(Error('upload host exited '+code))})})
 const task={IsRunning:true,TaskID:1,UploadID:1,user_id:'synthetic',drive_id:'synthetic',parent_file_id:'google_root',check_name_mode:'refuse',localFilePath:'/synthetic',encType:'',File:{TaskID:1,UploadID:1,partPath:'file.bin',name:'file.bin',size:6,sizeStr:'6',mtime:1,isDir:false,IsRoot:true,uploaded_file_id:'',uploaded_is_rapid:false},Info:{UploadID:1,uploadState:'waiting',up_upload_id:'',up_file_id:'',uploadSize:0,fileSize:6,Speed:0,speedStr:'',Progress:0,failedCode:0,failedMessage:'',autoTryTime:0,autoTryCount:0}}
 try{child.stdin.write(JSON.stringify({type:'run',provider:'google',file:task})+'\n');const frame=await Promise.race([result,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('host timeout')),10000))]);expect(frame.info.uploadState).toBe('success');expect(frame.file.uploaded_file_id).toBe('synthetic-file');expect(read).toBe(true);expect(checkpoints).toBeGreaterThan(0);expect(stderr).toBe('')}finally{child.stdin.end();lines.close();child.kill()}
},15000)

test('compiled Aliyun upload host retains the signed CCP multipart receipt URL and bytes',async()=>{
 const child=spawn(binary,['--transfer'],{stdio:['pipe','pipe','pipe']}),lines=createInterface({input:child.stdout})
 const bytes=Buffer.from('abcdef'),sha1=crypto.createHash('sha1').update(bytes).digest('hex').toUpperCase()
 const signed='https://bj29.cn-beijing.data.alicloudccp.com/object?partNumber=1&uploadId=synthetic&x-oss-signature=synthetic'
 let parts=0,checkpoints=0,creates=0,completes=0
 // Consume stderr so the fixture cannot stall; never invoke provider networking.
 child.stderr.resume()
 const http=(body:any,status=200)=>({status,headers:{},base64:Buffer.from(typeof body==='string'?body:JSON.stringify(body)).toString('base64')})
 const result=new Promise<any>((resolve,reject)=>{
  child.once('error',reject)
  lines.on('line',line=>{try{
   const frame=JSON.parse(line)
   if(frame.type==='result'){resolve(frame);return}
   if(frame.type!=='request')throw Error('invalid IPC frame')
   let value:any
   switch(frame.method){
    case 'credential':value={user_id:'synthetic',access_token:'synthetic-token',token_type:'Bearer',tokenfrom:'aliyun'};break
    case 'stat':value={size:6,mtime:1};break
    case 'read':value={base64:bytes.subarray(frame.args.offset,frame.args.offset+frame.args.length).toString('base64')};break
    case 'hash':value={hex:sha1};break
    case 'aliProof':value={sha1,proof_code:'YWJjZGVm',error:''};break
    case 'checkpoint':checkpoints++;value=null;break
    case 'http':{
     const url=new URL(frame.args.url)
     if(url.pathname.endsWith('createWithFolders')&&frame.args.method==='POST'){creates++;value=http({file_id:'ali-file',upload_id:'session',part_info_list:[{part_number:1,part_size:6,upload_url:signed}]})}
     else if(frame.args.method==='PUT'){parts++;expect(frame.args.url).toBe(signed);expect(Buffer.from(frame.args.base64,'base64')).toEqual(bytes);value=http('')}
     else if(url.pathname.endsWith('/complete')&&frame.args.method==='POST'){completes++;value=http({file_id:'ali-file',content_hash:sha1,size:6})}
     else throw Error('unexpected Aliyun fixture HTTP request')
     break
    }
    default:throw Error('unexpected native RPC '+frame.method)
   }
   child.stdin.write(JSON.stringify({type:'reply',id:frame.id,result:value})+'\n')
  }catch(error){reject(error)}})
  child.once('exit',code=>{if(code!==0)reject(Error('upload host exited '+code))})
 })
 const task={IsRunning:true,TaskID:1,UploadID:1,user_id:'synthetic',drive_id:'synthetic',parent_file_id:'root',check_name_mode:'refuse',localFilePath:'/synthetic',encType:'',File:{TaskID:1,UploadID:1,partPath:'file.bin',name:'file.bin',size:6,sizeStr:'6',mtime:1,isDir:false,IsRoot:true,uploaded_file_id:'',uploaded_is_rapid:false},Info:{UploadID:1,uploadState:'waiting',up_upload_id:'',up_file_id:'',uploadSize:0,fileSize:6,Speed:0,speedStr:'',Progress:0,failedCode:0,failedMessage:'',autoTryTime:0,autoTryCount:0}}
 let timer:ReturnType<typeof setTimeout>|undefined
 try{
  child.stdin.write(JSON.stringify({type:'run',provider:'aliyun',file:task})+'\n')
  const frame=await Promise.race([result,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('host timeout')),10000)})])
  expect(frame.info.uploadState).toBe('success');expect(frame.file.uploaded_file_id).toBe('ali-file');expect(creates).toBe(1);expect(parts).toBe(1);expect(completes).toBe(1);expect(checkpoints).toBeGreaterThan(0)
 }finally{clearTimeout(timer);child.stdin.end();lines.close();child.kill()}
},15000)
