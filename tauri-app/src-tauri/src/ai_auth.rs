//! BoxPlayer lifecycle/IPC adapter for CC Switch account managers. Native-only
//! sessions retain device codes and refresh tokens; WebViews receive metadata.
use crate::{settings::AppError,proxy::providers::xai_oauth_auth::{XaiOAuthManager,XaiOAuthError}};
use serde_json::{json,Value};use std::{collections::HashMap,path::{Path,PathBuf},sync::Arc,time::{Duration,Instant}};
use tokio::sync::{Mutex,RwLock};use tokio_util::sync::CancellationToken;
use tauri::State;
fn error(message:&str)->AppError{AppError::new("AI_AUTH",message,true)}
fn public_error(value:XaiOAuthError)->AppError{match value{
 XaiOAuthError::ExpiredToken=>error("授权已过期，请重新登录"),XaiOAuthError::AccessDenied=>error("已拒绝授权"),XaiOAuthError::ReauthRequired(_)|XaiOAuthError::RefreshTokenInvalid=>error("账号已失效，请重新授权"),XaiOAuthError::AccountNotFound(_)=>error("供应商账号已移除"),_=>error("供应商授权失败，请检查网络或重新登录")}}
struct Session{owner:String,code:Mutex<Option<String>>,expires:Mutex<Instant>,cancel:CancellationToken,poll:Mutex<()>,created:Instant}
pub struct Service{directory:PathBuf,xai:Mutex<Option<Arc<XaiOAuthManager>>>,sessions:Mutex<HashMap<String,Arc<Session>>>,lifecycle:RwLock<()>,leases:Mutex<HashMap<String,CancellationToken>>,copilot:crate::copilot_auth::Service,codex:crate::codex_auth::Service}
impl Service{
 pub fn new(directory:&Path)->Self{Self{directory:directory.join("ai-auth"),xai:Mutex::new(None),sessions:Default::default(),lifecycle:Default::default(),leases:Default::default(),copilot:crate::copilot_auth::Service::new(directory),codex:crate::codex_auth::Service::new(directory)}}
 async fn xai(&self)->Result<Arc<XaiOAuthManager>,AppError>{
  let mut cached=self.xai.lock().await;if let Some(manager)=cached.as_ref(){return Ok(manager.clone())}
  let path=self.directory.join("xai_oauth_auth.json");if path.exists(){let body=crate::proxy::auth_storage::read(&path).map_err(|_|error("供应商凭据无法读取，原数据已保留"))?;XaiOAuthManager::validate_store(&body).map_err(|_|error("供应商凭据格式无效，原数据已保留"))?;}
  let manager=Arc::new(XaiOAuthManager::new(self.directory.clone()));*cached=Some(manager.clone());Ok(manager)
 }
 pub async fn request(&self,owner:&str,operation:&str,args:Value)->Result<Value,AppError>{
  if args["providerType"]=="github_copilot"{return self.copilot.request(owner,operation,args).await}
  if args["providerType"]=="codex_oauth"{return self.codex.request(owner,operation,args).await}
  if args["providerType"]!="xai_oauth"{return Err(error("此供应商账号授权仍在迁移中"))}
  let manager=self.xai().await?;
  match operation{
   "list"=>serde_json::to_value(manager.list_accounts().await).map_err(|_|error("账号列表读取失败")),
   "begin"=>{
    let id=args["sessionId"].as_str().filter(|id|uuid::Uuid::parse_str(id).is_ok()).ok_or_else(||error("登录会话无效"))?.to_string();
    let session=Arc::new(Session{owner:owner.into(),code:Mutex::new(None),expires:Mutex::new(Instant::now()+Duration::from_secs(900)),cancel:CancellationToken::new(),poll:Mutex::new(()),created:Instant::now()});
    {let mut sessions=self.sessions.lock().await;sessions.retain(|_,session|{if session.created.elapsed()>Duration::from_secs(900){session.cancel.cancel()}!session.cancel.is_cancelled()});if sessions.len()>=16||sessions.contains_key(&id){return Err(error("登录会话过多或重复"))}sessions.insert(id.clone(),session.clone());}
    let result=tokio::select!{_=session.cancel.cancelled()=>Err(error("登录已取消")),result=manager.start_device_flow()=>result.map_err(public_error)};
    match result{Ok(device)=>{let trusted=url::Url::parse(&device.verification_uri).is_ok_and(|uri|uri.scheme()=="https"&&uri.host_str()==Some("auth.x.ai")&&uri.port_or_known_default()==Some(443)&&uri.username().is_empty()&&uri.password().is_none());if !trusted{session.cancel.cancel();manager.cancel_device_flow(&device.device_code).await;self.sessions.lock().await.remove(&id);return Err(error("授权页面不是受信任的官方地址"))}*session.code.lock().await=Some(device.device_code.clone());*session.expires.lock().await=Instant::now()+Duration::from_secs(device.expires_in);if session.cancel.is_cancelled(){manager.cancel_device_flow(&device.device_code).await;self.sessions.lock().await.remove(&id);return Err(error("登录已取消"))}Ok(json!({"sessionId":id,"userCode":device.user_code,"verificationUri":device.verification_uri,"expiresIn":device.expires_in,"interval":device.interval}))},Err(error)=>{self.sessions.lock().await.remove(&id);Err(error)}}
   },
   "poll"=>{
    let id=args["sessionId"].as_str().ok_or_else(||error("登录会话无效"))?;let session=self.session(owner,id).await?;let _poll=session.poll.try_lock().map_err(|_|error("授权正在检查，请稍候"))?;
    if Instant::now()>=*session.expires.lock().await{self.cancel(owner,id,&manager).await?;return Err(error("授权已过期，请重新登录"))}
    let code=session.code.lock().await.clone().ok_or_else(||error("授权尚未初始化"))?;
    let outcome=tokio::select!{_=session.cancel.cancelled()=>return Err(error("登录已取消")),result=manager.poll_for_token(&code)=>result};
    match outcome{Err(XaiOAuthError::AuthorizationPending)|Ok(None)=>Ok(json!({"status":"pending"})),Ok(Some(account))=>{self.sessions.lock().await.remove(id);Ok(json!({"status":"authorized","account":account}))},Err(failure)=>{self.cancel(owner,id,&manager).await?;Err(public_error(failure))}}
   },
   "cancel"=>{let id=args["sessionId"].as_str().ok_or_else(||error("登录会话无效"))?;self.cancel(owner,id,&manager).await?;Ok(Value::Null)},
   "remove"=>{
    let id=args["accountId"].as_str().filter(|id|!id.is_empty()&&id.len()<1024).ok_or_else(||error("账号标识无效"))?;
    let _guard=self.lifecycle.write().await;manager.remove_account(id).await.map_err(public_error)?;if let Some(token)=self.leases.lock().await.remove(id){token.cancel()}Ok(Value::Null)
   },_=>Err(error("供应商账号操作无效"))
  }
 }
 async fn session(&self,owner:&str,id:&str)->Result<Arc<Session>,AppError>{let sessions=self.sessions.lock().await;let session=sessions.get(id).filter(|session|session.owner==owner).ok_or_else(||error("登录会话已结束或不属于此窗口"))?;Ok(session.clone())}
 async fn cancel(&self,owner:&str,id:&str,manager:&XaiOAuthManager)->Result<(),AppError>{
  let mut sessions=self.sessions.lock().await;let Some(session)=sessions.get(id).cloned()else{return Ok(())};if session.owner!=owner{return Err(error("登录会话不属于此窗口"))}session.cancel.cancel();sessions.remove(id);drop(sessions);let code=session.code.lock().await.clone();if let Some(code)=code{manager.cancel_device_flow(&code).await;}Ok(())
 }
 pub async fn close_owner(&self,owner:&str){
  self.copilot.close_owner(owner).await;
  self.codex.close_owner(owner).await;
  let sessions:Vec<_>=self.sessions.lock().await.iter().filter(|(_,session)|session.owner==owner).map(|(id,session)|(id.clone(),session.clone())).collect();
  if sessions.is_empty(){return}
  for(_,session)in &sessions{session.cancel.cancel()}
  if let Ok(manager)=self.xai().await{for(id,_)in sessions{let _=self.cancel(owner,&id,&manager).await;}}
 }
 pub async fn authorize(&self,provider:&Value)->Result<(Value,Option<CancellationToken>),AppError>{
  if provider["providerType"]=="github_copilot"{return self.copilot.authorize(provider).await}
  if provider["providerType"]=="codex_oauth"{return self.codex.authorize(provider).await}
  if provider["providerType"].is_null()||provider["providerType"]==""{return Ok((provider.clone(),None))}
  if provider["providerType"]!="xai_oauth"{return Err(error("此供应商账号授权仍在迁移中"))}
  let binding=&provider["authBinding"];if binding["providerType"]!="xai_oauth"{return Err(error("请先选择 xAI 授权账号"))}
  let id=binding["accountId"].as_str().filter(|id|!id.is_empty()).ok_or_else(||error("请先选择 xAI 授权账号"))?;
  let url=url::Url::parse(provider["baseUrl"].as_str().unwrap_or("")).map_err(|_|error("供应商API地址无效"))?;
  if url.origin().ascii_serialization()!="https://api.x.ai"{return Err(error("xAI账号凭据只能发送到官方API"))}
  let _guard=self.lifecycle.read().await;let manager=self.xai().await?;
  let token=manager.get_valid_token_for_account(id).await.map_err(public_error)?;
  let lease=self.leases.lock().await.entry(id.into()).or_default().clone();
  let mut value=provider.clone();value["apiKey"]=json!(token);Ok((value,Some(lease)))
 }
 pub async fn copilot_models(&self,provider:&Value)->Result<Value,AppError>{self.copilot.models(provider).await}
}
#[tauri::command]
pub async fn intelligence_auth(window:tauri::WebviewWindow,state:State<'_,crate::commands::Backend>,operation:String,args:Value)->Result<Value,AppError>{
 if !matches!(window.label(),"main"|"settings")||!args.is_object()||serde_json::to_vec(&args).map_err(|_|error("账号参数无效"))?.len()>8192{return Err(error("供应商账号请求无效"))}
 state.ai_auth.request(window.label(),&operation,args).await
}
#[cfg(test)]mod tests{
 use super::*;
 #[tokio::test]async fn refuses_unsupported_auth_and_corrupt_storage_instead_of_reporting_no_accounts(){
  let directory=tempfile::tempdir().unwrap();let service=Service::new(directory.path());
  assert!(service.request("settings","list",json!({"providerType":"unknown"})).await.is_err());
  std::fs::create_dir_all(&service.directory).unwrap();let path=service.directory.join("xai_oauth_auth.json");std::fs::write(&path,"corrupt fixture").unwrap();
  assert!(service.request("settings","list",json!({"providerType":"xai_oauth"})).await.is_err());assert_eq!(std::fs::read_to_string(path).unwrap(),"corrupt fixture");assert!(service.xai.lock().await.is_none());
  for body in [json!({"version":2,"accounts":{}}),json!({"version":1,"accounts":{"broken":{}}})]{let path=service.directory.join("xai_oauth_auth.json");std::fs::write(&path,body.to_string()).unwrap();assert!(service.request("settings","list",json!({"providerType":"xai_oauth"})).await.is_err());assert_eq!(std::fs::read_to_string(path).unwrap(),body.to_string());assert!(service.xai.lock().await.is_none());}
 }
 #[tokio::test]async fn owner_cancel_and_window_close_terminate_only_their_native_sessions(){
  let directory=tempfile::tempdir().unwrap();let service=Service::new(directory.path());
  let session=Arc::new(Session{owner:"settings".into(),code:Mutex::new(Some("fixture-code".into())),expires:Mutex::new(Instant::now()+Duration::from_secs(5)),cancel:CancellationToken::new(),poll:Mutex::new(()),created:Instant::now()});
  service.sessions.lock().await.insert("fixture".into(),session.clone());
  assert!(service.request("main","cancel",json!({"providerType":"xai_oauth","sessionId":"fixture"})).await.is_err());assert!(!session.cancel.is_cancelled());
  service.close_owner("settings").await;assert!(session.cancel.is_cancelled());assert!(service.sessions.lock().await.is_empty());
 }
 #[tokio::test]async fn removes_an_account_and_cancels_its_leases_without_accepting_a_replacement(){
  let directory=tempfile::tempdir().unwrap();let service=Service::new(directory.path());std::fs::create_dir_all(&service.directory).unwrap();
  std::fs::write(service.directory.join("xai_oauth_auth.json"),json!({"version":1,"accounts":{"fixture":{"account_id":"fixture","login":"Fixture","refresh_token":"synthetic-refresh","authenticated_at":1,"requires_reauth":true}},"default_account_id":"fixture"}).to_string()).unwrap();
  let lease=CancellationToken::new();service.leases.lock().await.insert("fixture".into(),lease.clone());
  let provider=json!({"providerType":"xai_oauth","baseUrl":"https://api.x.ai/v1","authBinding":{"providerType":"xai_oauth","accountId":"fixture"}});
  assert!(service.authorize(&provider).await.is_err());
  service.request("settings","remove",json!({"providerType":"xai_oauth","accountId":"fixture"})).await.unwrap();assert!(lease.is_cancelled());
  assert!(service.authorize(&provider).await.is_err());assert_eq!(service.request("settings","list",json!({"providerType":"xai_oauth"})).await.unwrap(),json!([]));
 }
 #[tokio::test]async fn never_sends_an_oauth_token_to_an_arbitrary_endpoint(){
  let directory=tempfile::tempdir().unwrap();let service=Service::new(directory.path());
  for base in ["https://api.x.ai.attacker.invalid/v1","http://api.x.ai/v1","https://api.x.ai:8443/v1"]{assert!(service.authorize(&json!({"providerType":"xai_oauth","baseUrl":base,"authBinding":{"providerType":"xai_oauth","accountId":"fixture"}})).await.is_err());}
  assert!(service.xai.lock().await.is_none());
 }
}
