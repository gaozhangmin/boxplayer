//! Native BoxPlayer account/session adapter for the original Codex OAuth manager.
use crate::{proxy::providers::codex_oauth_auth::{CodexOAuthManager,CodexOAuthError},settings::AppError};
use serde_json::{json,Value};
use std::{collections::HashMap,path::{Path,PathBuf},sync::Arc,time::{Duration,Instant}};
use tokio::sync::{Mutex,RwLock};use tokio_util::sync::CancellationToken;
fn error(message:&str)->AppError{AppError::new("AI_AUTH",message,true)}
fn public_error(value:CodexOAuthError)->AppError{match value{
 CodexOAuthError::ExpiredToken=>error("授权已过期，请重新登录"),CodexOAuthError::AccessDenied=>error("已拒绝授权"),CodexOAuthError::RefreshTokenInvalid=>error("ChatGPT账号已失效，请重新授权"),CodexOAuthError::DuplicateAccount=>error("此ChatGPT账号已添加，请选择现有账号"),CodexOAuthError::AccountNotFound(_)|CodexOAuthError::AccountUnavailable(_)=>error("供应商账号已移除或需要重新绑定"),_=>error("Codex授权失败，请检查网络或重新登录")}}
fn binding(provider:&Value)->Result<&str,AppError>{
 let trusted=url::Url::parse(provider["baseUrl"].as_str().unwrap_or("")).is_ok_and(|url|url.origin().ascii_serialization()=="https://chatgpt.com"&&url.path().trim_end_matches('/')=="/backend-api/codex"&&url.query().is_none()&&url.fragment().is_none()&&url.username().is_empty()&&url.password().is_none());
 if !trusted{return Err(error("Codex账号凭据只能发送到官方API"))}
 if provider["authBinding"]["providerType"]!="codex_oauth"{return Err(error("请先选择ChatGPT授权账号"))}
 provider["authBinding"]["accountId"].as_str().filter(|id|!id.is_empty()).ok_or_else(||error("请先选择ChatGPT授权账号"))
}
struct Session{owner:String,code:Mutex<Option<String>>,expires:Mutex<Instant>,created:Instant,cancel:CancellationToken,poll:Mutex<()>,commit:Mutex<()>}
pub struct Service{directory:PathBuf,manager:Mutex<Option<Arc<CodexOAuthManager>>>,sessions:Mutex<HashMap<String,Arc<Session>>>,lifecycle:RwLock<()>,leases:Mutex<HashMap<String,CancellationToken>>}
impl Service{
 pub fn new(directory:&Path)->Self{Self{directory:directory.join("ai-auth"),manager:Default::default(),sessions:Default::default(),lifecycle:Default::default(),leases:Default::default()}}
 async fn manager(&self)->Result<Arc<CodexOAuthManager>,AppError>{
  let mut cached=self.manager.lock().await;if let Some(manager)=cached.as_ref(){return Ok(manager.clone())}
  let path=self.directory.join("codex_oauth_auth.json");if path.exists(){let body=crate::proxy::auth_storage::read(&path).map_err(|_|error("供应商凭据无法读取，原数据已保留"))?;CodexOAuthManager::validate_store(&body).map_err(|_|error("供应商凭据格式无效，原数据已保留"))?;}
  let manager=Arc::new(CodexOAuthManager::new(self.directory.clone()));*cached=Some(manager.clone());Ok(manager)
 }
 async fn session(&self,owner:&str,id:&str)->Result<Arc<Session>,AppError>{self.sessions.lock().await.get(id).filter(|session|session.owner==owner).cloned().ok_or_else(||error("登录会话已结束或不属于此窗口"))}
 async fn cancel(&self,owner:&str,id:&str)->Result<(),AppError>{
  let session={let sessions=self.sessions.lock().await;let Some(session)=sessions.get(id)else{return Ok(())};if session.owner!=owner{return Err(error("登录会话不属于此窗口"))}session.clone()};
  let _commit=session.commit.lock().await;session.cancel.cancel();let code=session.code.lock().await.clone();if let Some(code)=code{self.manager().await?.cancel_device_flow(&code).await;}self.sessions.lock().await.remove(id);Ok(())
 }
 pub async fn close_owner(&self,owner:&str){let ids:Vec<_>=self.sessions.lock().await.iter().filter(|(_,session)|session.owner==owner).map(|(id,_)|id.clone()).collect();for id in ids{let _=self.cancel(owner,&id).await;}}
 pub async fn request(&self,owner:&str,operation:&str,args:Value)->Result<Value,AppError>{
  let manager=self.manager().await?;
  match operation{
   "list"=>serde_json::to_value(manager.list_accounts().await).map_err(|_|error("账号列表读取失败")),
   "begin"=>{
    let id=args["sessionId"].as_str().filter(|id|uuid::Uuid::parse_str(id).is_ok()).ok_or_else(||error("登录会话无效"))?.to_string();
    let expired:Vec<_>=self.sessions.lock().await.iter().filter(|(_,session)|session.created.elapsed()>Duration::from_secs(900)).map(|(id,session)|(id.clone(),session.owner.clone())).collect();for(id,owner)in expired{self.cancel(&owner,&id).await?;}
    let session=Arc::new(Session{owner:owner.into(),code:Mutex::new(None),expires:Mutex::new(Instant::now()+Duration::from_secs(900)),created:Instant::now(),cancel:CancellationToken::new(),poll:Mutex::new(()),commit:Mutex::new(())});
    {let mut sessions=self.sessions.lock().await;if sessions.len()>=16||sessions.contains_key(&id){return Err(error("登录会话过多或重复"))}sessions.insert(id.clone(),session.clone());}
    // Let original startup finish so any native callback listener it creates
    // can be explicitly cancelled even when the window closed during startup.
    let outcome=if args["method"]=="browser"{manager.start_browser_flow(None).await}else{manager.start_device_flow(None).await};
    match outcome{
     Ok(device)=>{let _commit=session.commit.lock().await;let trusted=url::Url::parse(&device.verification_uri).is_ok_and(|uri|uri.origin().ascii_serialization()=="https://auth.openai.com"&&uri.username().is_empty()&&uri.password().is_none());
      if !trusted||session.cancel.is_cancelled(){manager.cancel_device_flow(&device.device_code).await;self.sessions.lock().await.remove(&id);return Err(error("授权已取消或官方授权地址无效"))}
      *session.code.lock().await=Some(device.device_code);*session.expires.lock().await=Instant::now()+Duration::from_secs(device.expires_in.min(900));
      Ok(json!({"sessionId":id,"userCode":device.user_code,"verificationUri":device.verification_uri,"expiresIn":device.expires_in,"interval":device.interval}))},
     Err(failure)=>{self.cancel(owner,&id).await?;Err(public_error(failure))}
    }
   },
   "poll"=>{
    let id=args["sessionId"].as_str().ok_or_else(||error("登录会话无效"))?;let session=self.session(owner,id).await?;let _poll=session.poll.try_lock().map_err(|_|error("授权正在检查，请稍候"))?;
    if Instant::now()>=*session.expires.lock().await{self.cancel(owner,id).await?;return Err(error("授权已过期，请重新登录"))}
    let code=session.code.lock().await.clone().ok_or_else(||error("授权尚未初始化"))?;
    let outcome=manager.poll_for_token(&code,||session.commit.lock()).await;
    if session.cancel.is_cancelled(){return Err(error("登录已取消"))}
    match outcome{Err(CodexOAuthError::AuthorizationPending)|Ok(None)=>Ok(json!({"status":"pending"})),Ok(Some(account))=>{self.sessions.lock().await.remove(id);Ok(json!({"status":"authorized","account":account}))},Err(failure)=>{self.cancel(owner,id).await?;Err(public_error(failure))}}
   },
   "cancel"=>{let id=args["sessionId"].as_str().ok_or_else(||error("登录会话无效"))?;self.cancel(owner,id).await?;Ok(Value::Null)},
   "remove"=>{
    let id=args["accountId"].as_str().filter(|id|!id.is_empty()&&id.len()<1024).ok_or_else(||error("账号标识无效"))?;
    let pending:Vec<_>=self.sessions.lock().await.iter().map(|(id,session)|(id.clone(),session.owner.clone())).collect();for(id,owner)in pending{self.cancel(&owner,&id).await?;}
    let _lifecycle=self.lifecycle.write().await;manager.remove_account(id).await.map_err(public_error)?;if let Some(lease)=self.leases.lock().await.remove(id){lease.cancel()}Ok(Value::Null)
   },_=>Err(error("供应商账号操作无效"))
  }
 }
 pub async fn authorize(&self,provider:&Value)->Result<(Value,Option<CancellationToken>),AppError>{
  let id=binding(provider)?;let _lifecycle=self.lifecycle.read().await;let manager=self.manager().await?;
  let token=manager.get_valid_token_for_account(id).await.map_err(public_error)?;let workspace=manager.chatgpt_account_id_for_account(id).await.map_err(public_error)?;let lease=self.leases.lock().await.entry(id.into()).or_default().clone();
  let mut value=provider.clone();value["apiKey"]=json!(token);value["apiFormat"]=json!("openai_responses");value["codexWorkspace"]=json!(workspace);value["codexNativeIdentity"]=json!(true);Ok((value,Some(lease)))
 }
}
#[cfg(test)]mod tests{
 use super::*;
 #[tokio::test]async fn cancellation_is_owner_scoped_and_window_close_retires_native_session(){
  let dir=tempfile::tempdir().unwrap();let service=Service::new(dir.path());let session=Arc::new(Session{owner:"settings".into(),code:Mutex::new(None),expires:Mutex::new(Instant::now()+Duration::from_secs(60)),created:Instant::now(),cancel:CancellationToken::new(),poll:Mutex::new(()),commit:Mutex::new(())});service.sessions.lock().await.insert("fixture".into(),session.clone());
  assert!(service.cancel("main","fixture").await.is_err());assert!(!session.cancel.is_cancelled());service.close_owner("main").await;assert!(!session.cancel.is_cancelled());service.close_owner("settings").await;assert!(session.cancel.is_cancelled());assert!(service.sessions.lock().await.is_empty());service.cancel("settings","fixture").await.unwrap();
 }
 #[tokio::test]async fn refuses_corrupt_stores_and_external_endpoints_without_touching_cli(){
  let dir=tempfile::tempdir().unwrap();let service=Service::new(dir.path());
  for base in ["https://chatgpt.com.attacker.invalid/backend-api/codex","https://chatgpt.com/backend-api/other","http://chatgpt.com/backend-api/codex","https://user@chatgpt.com/backend-api/codex"]{assert!(service.authorize(&json!({"baseUrl":base,"authBinding":{"providerType":"codex_oauth","accountId":"fixture"}})).await.is_err());}assert!(service.manager.lock().await.is_none());
  std::fs::create_dir_all(&service.directory).unwrap();let path=service.directory.join("codex_oauth_auth.json");for body in ["corrupt",r#"{"version":3,"accounts":{}}"#,r#"{"version":2,"accounts":{"bad":{}}}"#]{std::fs::write(&path,body).unwrap();assert!(service.request("settings","list",json!({})).await.is_err());assert_eq!(std::fs::read_to_string(&path).unwrap(),body);assert!(service.manager.lock().await.is_none());}
 }
}
