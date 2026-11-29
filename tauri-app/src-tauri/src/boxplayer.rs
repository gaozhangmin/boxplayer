//! Original Electron boxplayer repository in a bundled, lazy native process.
//! The WebView receives DTOs only. No SQL, filesystem paths, credentials or
//! execution/model configuration can be supplied through this command.
use crate::settings::AppError;
use serde_json::{json, Value};
use std::{path::{Path, PathBuf}, process::Stdio, time::Duration, sync::Arc, future::Future};
use tauri::{Emitter, State, Manager};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, process::{Child, ChildStdin, Command}, sync::{Mutex, mpsc, Semaphore}, task::{JoinHandle, JoinSet}};

const MAX_FRAME: usize = 1024 * 1024;
const OPERATIONS: &[&str] = &[
    "agentShareImport", "createRun", "retryRun", "patrol", "status", "listRuns", "getRun", "resolveLanding", "listStates", "listTracking", "listNotifications",
    "cancelRun", "endTracking", "clearCompletedRuns", "clearNotifications", "markNotificationsRead",
    "submitReplaceRequest", "listWorkMessages", "listRejectedResources", "listAgentMemories", "deleteAgentMemory", "cleanStaging", "platformCapabilities", "driveOp",
];
fn error(code: &'static str, message: &str) -> AppError { AppError::new(code, message, true) }
struct Host {
    child: Child,
    input: Arc<Mutex<ChildStdin>>,
    replies: mpsc::Receiver<Result<Value, AppError>>,
    pump: JoinHandle<()>,
    next_id: u64,
}
impl Drop for Host { fn drop(&mut self) { self.pump.abort(); } }
async fn write_host_frame<W: tokio::io::AsyncWrite + Unpin>(writer: &Arc<Mutex<W>>, value: &Value) -> Result<(),AppError> {
    let mut frame=serde_json::to_vec(value).map_err(|_|error("BOXPLAYER_PROTOCOL","原生响应无效"))?;
    if frame.len()>MAX_FRAME { return Err(error("BOXPLAYER_LIMIT","原生响应过大")); }
    frame.push(b'\n');
    let mut output=writer.lock().await;
    output.write_all(&frame).await.map_err(|_|error("BOXPLAYER_IO","原生连接断开"))?;
    output.flush().await.map_err(|_|error("BOXPLAYER_IO","原生连接断开"))
}
// The reader stays alive without a foreground RPC. Background native requests must
// not hold up status replies or wait for another UI poll to make progress.
async fn pump_host<R,W,F,Fut,C>(mut reader:R, writer:Arc<Mutex<W>>, replies:mpsc::Sender<Result<Value,AppError>>, dispatch:F, changed:C)
where R:tokio::io::AsyncBufRead+Unpin, W:tokio::io::AsyncWrite+Unpin+Send+'static,
      F:Fn(String,Value)->Fut, Fut:Future<Output=Result<Value,AppError>>+Send+'static, C:Fn() {
    let permits=Arc::new(Semaphore::new(16));
    let mut requests=JoinSet::new();
    let result:Result<(),AppError>=async {
        loop {
            while requests.try_join_next().is_some() {}
            let frame=read_frame(&mut reader).await?;
            let value:Value=serde_json::from_slice(&frame).map_err(|_|error("BOXPLAYER_PROTOCOL","媒体获取进程响应无效"))?;
            if value["type"]=="changed" { changed(); continue; }
            if value["type"]=="native" {
                let permit=permits.clone().try_acquire_owned().map_err(|_|error("BOXPLAYER_LIMIT","后台原生请求过多"))?;
                let future=dispatch(value["method"].as_str().unwrap_or("").to_owned(),value["args"].clone());
                let writer=writer.clone();let failure=replies.clone();let id=value["id"].clone();
                requests.spawn(async move {
                    let _permit=permit;
                    let answer=match future.await { Ok(result)=>json!({"type":"nativeReply","id":id,"result":result}), Err(_)=>json!({"type":"nativeReply","id":id,"error":true}) };
                    if let Err(err)=write_host_frame(&writer,&answer).await { let _=failure.try_send(Err(err)); }
                });
                continue;
            }
            replies.try_send(Ok(value)).map_err(|_|error("BOXPLAYER_PROTOCOL","媒体获取响应队列无效"))?;
        }
    }.await;
    if let Err(err)=result { let _=replies.try_send(Err(err)); }
    // JoinSet drops and aborts outstanding requests on EOF or host teardown.
}
impl Host {
    fn start(binary:&Path,directory:&Path,app:Option<&tauri::AppHandle>)->Result<Self,AppError>{
        let mut command=Command::new(binary);
        command.arg(directory).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
        #[cfg(target_os="windows")]
        command.creation_flags(0x08000000);
        let mut child=command.spawn().map_err(|_|error("BOXPLAYER_START","无法启动媒体获取存储进程，请重新安装或更新应用"))?;
        let input=Arc::new(Mutex::new(child.stdin.take().ok_or_else(||error("BOXPLAYER_START","媒体获取进程输入不可用"))?));
        let output=BufReader::new(child.stdout.take().ok_or_else(||error("BOXPLAYER_START","媒体获取进程输出不可用"))?);
        let (reply_tx,replies)=mpsc::channel(16);
        let runtime_app=app.cloned();let event_app=app.cloned();let writer=input.clone();
        let pump=tokio::spawn(pump_host(output,writer,reply_tx,move |method,args| {
            let app=runtime_app.clone();async move {
                match app { Some(app)=>crate::boxplayer_runtime::dispatch(&app,&method,args).await, None=>Err(error("BOXPLAYER_RUNTIME","原生运行环境不可用")) }
            }
        },move ||{if let Some(app)=&event_app{let _=app.emit("boxplayer:changed",json!({}));}}));
        Ok(Self{child,input,replies,pump,next_id:1})
    }
    async fn exchange(&mut self,_app:Option<&tauri::AppHandle>,method:&str,args:Value)->Result<Value,AppError>{
        let id=self.next_id;
        self.next_id=self.next_id.checked_add(1).ok_or_else(||error("BOXPLAYER_PROTOCOL","媒体获取请求编号溢出"))?;
        write_host_frame(&self.input,&json!({"id":id,"method":method,"args":args})).await?;
        let value=self.replies.recv().await.ok_or_else(||error("BOXPLAYER_IO","媒体获取进程已退出"))??;
        if value.get("id").and_then(Value::as_u64)!=Some(id){return Err(error("BOXPLAYER_PROTOCOL","媒体获取响应编号不匹配"))}
        if let Some(failure)=value.get("error") {
            let message=failure.get("message").and_then(Value::as_str).unwrap_or("媒体获取存储操作失败");
            return Err(AppError::new("BOXPLAYER_STORAGE",message,false));
        }
        value.get("result").cloned().ok_or_else(||error("BOXPLAYER_PROTOCOL","媒体获取进程缺少结果"))
    }
}
async fn read_frame<R:tokio::io::AsyncBufRead+Unpin>(reader:&mut R)->Result<Vec<u8>,AppError>{
    let mut result=Vec::new();
    loop{
        let bytes=reader.fill_buf().await.map_err(|_|error("BOXPLAYER_IO","无法读取媒体获取进程"))?;
        if bytes.is_empty(){return Err(error("BOXPLAYER_IO","媒体获取进程已退出"))}
        let end=bytes.iter().position(|byte|*byte==b'\n');
        let length=end.unwrap_or(bytes.len());
        if result.len()+length>MAX_FRAME{return Err(error("BOXPLAYER_LIMIT","媒体获取响应过大"))}
        result.extend_from_slice(&bytes[..length]);
        reader.consume(length+usize::from(end.is_some()));
        if end.is_some(){return Ok(result)}
    }
}
pub(crate) fn host_binary() -> Result<PathBuf, AppError> {
    let executable=std::env::current_exe().map_err(AppError::io)?;
    let name=if cfg!(windows){"boxplayer-host.exe"}else{"boxplayer-host"};
    let mut binary=executable.parent().ok_or_else(||error("BOXPLAYER_PATH","无法定位媒体获取进程"))?.join(name);
    #[cfg(debug_assertions)]
    if !binary.exists(){
        let architecture=if cfg!(target_arch="aarch64"){ "aarch64" }else{ "x86_64" };
        let system=if cfg!(target_os="macos"){ "apple-darwin" }else if cfg!(target_os="windows"){ "pc-windows-msvc" }else{ "unknown-linux-gnu" };
        binary=Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join(format!("boxplayer-host-{architecture}-{system}{}",if cfg!(windows){".exe"}else{""}));
    }
    Ok(binary)
}
pub struct BoxPlayer { directory:PathBuf, binary:PathBuf, host:Mutex<Option<Host>> }
impl BoxPlayer {
    pub fn new(directory:&Path)->Result<Self,AppError>{
        let binary=host_binary()?;
        Ok(Self{directory:directory.join("boxplayer"),binary,host:Mutex::new(None)})
    }
    pub async fn call(&self,method:&str,args:Value)->Result<Value,AppError>{self.call_native(None,method,args).await}
    pub async fn call_native(&self,app:Option<&tauri::AppHandle>,method:&str,args:Value)->Result<Value,AppError>{
        if !OPERATIONS.contains(&method){return Err(AppError::new("BOXPLAYER_OPERATION","此媒体获取操作尚未开放",false))}
        if !args.is_object(){return Err(AppError::new("BOXPLAYER_INPUT","媒体获取参数无效",false))}
        if serde_json::to_vec(&args).map_err(|_|error("BOXPLAYER_INPUT","媒体获取参数无效"))?.len()>MAX_FRAME-1024{return Err(error("BOXPLAYER_LIMIT","媒体获取请求过大"))}
        let mut guard=self.host.lock().await;
        if guard.is_none(){*guard=Some(Host::start(&self.binary,&self.directory,app)?)}
        let result=tokio::time::timeout(Duration::from_secs(180),guard.as_mut().unwrap().exchange(app,method,args)).await;
        match result{
            Ok(Ok(value))=>Ok(value),
            Ok(Err(error)) if error.code=="BOXPLAYER_STORAGE"=>Err(error),
            failure=>{
                // Tear down after any failure: no mismatched late reply may be
                // consumed as the next request. Next call reopens and recovers.
                if let Some(mut host)=guard.take(){let _=host.child.kill().await;}
                match failure{Ok(Err(error))=>Err(error),_=>Err(error("BOXPLAYER_TIMEOUT","媒体获取存储请求超时"))}
            }
        }
    }
    pub async fn stop(&self){if let Some(mut host)=self.host.lock().await.take(){let _=host.child.kill().await;}}
}
#[tauri::command]
pub async fn boxplayer_request(window:tauri::WebviewWindow,app:tauri::AppHandle,state:State<'_,BoxPlayer>,method:String,mut args:Value)->Result<Value,AppError>{
    if window.label()!="main"{return Err(error("BOXPLAYER_WINDOW","此窗口不能操作获取任务"))}
    if method=="agentShareImport"{return Err(error("BOXPLAYER_OPERATION","分享转存必须通过原生准备与审批"))}
    if method=="createRun"{crate::boxplayer_runtime::prepare_create(&app.state::<crate::commands::Backend>(),&mut args)?;}
    if method=="driveOp"{
        let op=args.get("op").and_then(Value::as_str).unwrap_or("");
        if !matches!(op,"list"|"stat"|"space"|"inspectShare"){
            return Err(error("BOXPLAYER_OPERATION","写操作必须通过网盘助手审批账本执行"));
        }
        crate::boxplayer_runtime::prepare_drive_op(&app.state::<crate::commands::Backend>(),&mut args)?;
    }
    let result=state.call_native(Some(&app),&method,args).await?;
    if matches!(method.as_str(),"cancelRun"|"endTracking"|"clearCompletedRuns"|"clearNotifications"|"markNotificationsRead"|"submitReplaceRequest"|"deleteAgentMemory"|"cleanStaging"){
        let _=app.emit("boxplayer:changed",json!({}));
    }
    Ok(result)
}
#[cfg(test)]
mod tests{
 use super::*;
 #[tokio::test]
 async fn background_native_requests_run_without_ui_poll_and_do_not_block_status_reply(){
  let (host_read,mut side_write)=tokio::io::duplex(4096);
  let (host_write,side_read)=tokio::io::duplex(4096);
  let (tx,mut rx)=mpsc::channel(16);
  let started=Arc::new(tokio::sync::Notify::new());let release=Arc::new(tokio::sync::Notify::new());
  let signal=started.clone();let gate=release.clone();
  let pump=tokio::spawn(pump_host(BufReader::new(host_read),Arc::new(Mutex::new(host_write)),tx,move |_,_|{
   let signal=signal.clone();let gate=gate.clone();async move{signal.notify_one();gate.notified().await;Ok(json!({"done":true}))}
  },||{}));
  side_write.write_all(b"{\"type\":\"native\",\"id\":\"background\",\"method\":\"slow-search\",\"args\":{}}\n").await.unwrap();
  tokio::time::timeout(Duration::from_secs(1),started.notified()).await.expect("background request must start without a UI RPC");
  side_write.write_all(b"{\"id\":1,\"result\":{\"status\":\"searching\"}}\n").await.unwrap();
  let reply=tokio::time::timeout(Duration::from_secs(1),rx.recv()).await.expect("status must not wait for slow search").unwrap().unwrap();
  assert_eq!(reply["result"]["status"],"searching");
  release.notify_one();
  let mut native_reply=BufReader::new(side_read);
  let bytes=tokio::time::timeout(Duration::from_secs(1),read_frame(&mut native_reply)).await.unwrap().unwrap();
  let reply:Value=serde_json::from_slice(&bytes).unwrap();
  assert_eq!(reply["type"],"nativeReply");assert_eq!(reply["id"],"background");assert_eq!(reply["result"]["done"],true);
  pump.abort();let _=pump.await;
 }
 #[tokio::test]
 async fn rejects_unknown_operations_before_starting_process(){
  let dir=tempfile::tempdir().unwrap();let service=BoxPlayer::new(dir.path()).unwrap();
  assert!(service.call("setCredentials",json!({})).await.is_err());
  assert!(service.call("sql",json!({"query":"SELECT 1"})).await.is_err());
  assert!(service.call("listRuns",json!([])).await.is_err());
  assert!(service.host.lock().await.is_none());
 }
 #[tokio::test]
 async fn bounds_frames_and_rejects_truncated_output(){
  let mut valid=BufReader::new(&b"{\"id\":1}\n"[..]);assert_eq!(read_frame(&mut valid).await.unwrap(),b"{\"id\":1}");
  let bytes=vec![b'x';MAX_FRAME+1];let mut oversized=BufReader::new(bytes.as_slice());assert!(read_frame(&mut oversized).await.is_err());
  let mut truncated=BufReader::new(&b"{\"id\":1}"[..]);assert!(read_frame(&mut truncated).await.is_err());
 }
 #[tokio::test]
 async fn bundled_process_roundtrip_and_restart_use_only_test_directory(){
  let directory=tempfile::tempdir().unwrap();
  let service=BoxPlayer::new(directory.path()).unwrap();
  assert!(service.binary.is_file(),"Run pnpm build:boxplayer before native tests");
  let status=service.call("status",json!({})).await.unwrap();
  assert_eq!(status["storageReady"],true);assert_eq!(status["workerReady"],true);
  assert_eq!(service.call("listRuns",json!({})).await.unwrap(),json!([]));
  assert!(service.call("resolveLanding",json!({"id":"missing-fixture"})).await.is_err());
  service.stop().await;
  assert!(service.host.lock().await.is_none());
  assert_eq!(service.call("listTracking",json!({})).await.unwrap(),json!([]));
  assert!(directory.path().join("boxplayer/boxplayer.db").is_file());
  service.stop().await;
 }
}
