//! Native lifecycle around CC Switch's Copilot manager. No credentials cross IPC.
use crate::{proxy::providers::copilot_auth::{CopilotAuthManager,CopilotAuthError},settings::AppError};
use serde_json::{json,Value};
use std::{collections::HashMap,path::{Path,PathBuf},sync::Arc,time::{Duration,Instant}};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;
fn error(message:&str)->AppError{AppError::new("AI_AUTH",message,true)}
fn trusted_endpoint(base:&str)->bool{url::Url::parse(base).is_ok_and(|url|url.scheme()=="https"&&url.port_or_known_default()==Some(443)&&url.username().is_empty()&&url.password().is_none()&&url.query().is_none()&&url.fragment().is_none()&&url.host_str().is_some_and(|host|host=="api.githubcopilot.com"||host.ends_with(".githubcopilot.com")))}
fn binding(provider:&Value)->Result<&str,AppError>{
 if provider["authBinding"]["providerType"]!="github_copilot"{return Err(error("请先选择GitHub授权账号"))}
 if !trusted_endpoint(provider["baseUrl"].as_str().unwrap_or("")){return Err(error("Copilot账号凭据只能发送到官方API"))}
 provider["authBinding"]["accountId"].as_str().filter(|id|!id.is_empty()).ok_or_else(||error("请先选择GitHub授权账号"))
}
fn public_error(value:CopilotAuthError)->AppError{match value{
 CopilotAuthError::ExpiredToken=>error("授权已过期，请重新登录"),CopilotAuthError::AccessDenied=>error("已拒绝授权"),CopilotAuthError::GitHubTokenInvalid=>error("GitHub账号已失效，请重新授权"),CopilotAuthError::NoCopilotSubscription=>error("此账号没有可用的Copilot订阅"),CopilotAuthError::AccountNotFound(_)=>error("供应商账号已移除"),_=>error("Copilot授权失败，请检查网络或重新登录")}}
struct Session{owner:String,code:Mutex<Option<String>>,expires:Mutex<Instant>,cancel:CancellationToken,commit:Mutex<()>,poll:Mutex<()>,created:Instant}
pub struct Service{directory:PathBuf,manager:Mutex<Option<Arc<CopilotAuthManager>>>,sessions:Mutex<HashMap<String,Arc<Session>>>,operations:Mutex<()>,leases:Mutex<HashMap<String,CancellationToken>>}
impl Service{
 pub fn new(directory:&Path)->Self{Self{directory:directory.join("ai-auth"),manager:Default::default(),sessions:Default::default(),operations:Default::default(),leases:Default::default()}}
 async fn manager(&self)->Result<Arc<CopilotAuthManager>,AppError>{
  let mut cached=self.manager.lock().await;if let Some(manager)=cached.as_ref(){return Ok(manager.clone())}
  let path=self.directory.join("copilot_auth.json");if path.exists(){let body=crate::proxy::auth_storage::read(&path).map_err(|_|error("供应商凭据无法读取，原数据已保留"))?;CopilotAuthManager::validate_store(&body).map_err(|_|error("供应商凭据格式无效，原数据已保留"))?;}
  let manager=Arc::new(CopilotAuthManager::new(self.directory.clone()));*cached=Some(manager.clone());Ok(manager)
 }
 async fn session(&self,owner:&str,id:&str)->Result<Arc<Session>,AppError>{self.sessions.lock().await.get(id).filter(|session|session.owner==owner).cloned().ok_or_else(||error("登录会话已结束或不属于此窗口"))}
 async fn cancel_session(&self,owner:&str,id:&str)->Result<(),AppError>{
  let session={let sessions=self.sessions.lock().await;let Some(session)=sessions.get(id)else{return Ok(())};if session.owner!=owner{return Err(error("登录会话不属于此窗口"))}session.clone()};
  // Poll is never dropped mid-transaction. Cancellation waits for the same
  // short commit lock checked immediately before the manager persists an account.
  let _commit=session.commit.lock().await;session.cancel.cancel();self.sessions.lock().await.remove(id);Ok(())
 }
 pub async fn close_owner(&self,owner:&str){let ids:Vec<_>=self.sessions.lock().await.iter().filter(|(_,session)|session.owner==owner).map(|(id,_)|id.clone()).collect();for id in ids{let _=self.cancel_session(owner,&id).await;}}
 pub async fn request(&self,owner:&str,operation:&str,args:Value)->Result<Value,AppError>{
  match operation{
   "list"=>{let _operation=self.operations.lock().await;serde_json::to_value(self.manager().await?.list_accounts().await).map_err(|_|error("账号列表读取失败"))},
   "begin"=>{
    let manager=self.manager().await?;
    let id=args["sessionId"].as_str().filter(|id|uuid::Uuid::parse_str(id).is_ok()).ok_or_else(||error("登录会话无效"))?.to_string();
    let session=Arc::new(Session{owner:owner.into(),code:Mutex::new(None),expires:Mutex::new(Instant::now()+Duration::from_secs(900)),cancel:CancellationToken::new(),commit:Mutex::new(()),poll:Mutex::new(()),created:Instant::now()});
    // Expired sessions are cancelled through the commit boundary rather than
    // removing a live poll's bookkeeping before its final identity check.
    let expired:Vec<_>=self.sessions.lock().await.iter().filter(|(_,session)|session.created.elapsed()>Duration::from_secs(900)).map(|(id,session)|(id.clone(),session.owner.clone())).collect();for(id,owner)in expired{self.cancel_session(&owner,&id).await?;}
    {let mut sessions=self.sessions.lock().await;if sessions.len()>=16||sessions.contains_key(&id){return Err(error("登录会话过多或重复"))}sessions.insert(id.clone(),session.clone());}
    let outcome=tokio::select!{_=session.cancel.cancelled()=>Err(error("登录已取消")),result=manager.start_device_flow(None)=>result.map_err(public_error)};
    match outcome{
     Ok(device)=>{if !url::Url::parse(&device.verification_uri).is_ok_and(|uri|uri.origin().ascii_serialization()=="https://github.com"&&uri.username().is_empty()&&uri.password().is_none()){self.cancel_session(owner,&id).await?;return Err(error("授权页面不是受信任的GitHub地址"))}
      let _commit=session.commit.lock().await;if session.cancel.is_cancelled(){return Err(error("登录已取消"))}*session.code.lock().await=Some(device.device_code);*session.expires.lock().await=Instant::now()+Duration::from_secs(device.expires_in.min(900));
      Ok(json!({"sessionId":id,"userCode":device.user_code,"verificationUri":device.verification_uri,"expiresIn":device.expires_in,"interval":device.interval}))},
     Err(failure)=>{self.cancel_session(owner,&id).await?;Err(failure)}
    }
   },
   "poll"=>{
    let id=args["sessionId"].as_str().ok_or_else(||error("登录会话无效"))?;let session=self.session(owner,id).await?;let _poll=session.poll.try_lock().map_err(|_|error("授权正在检查，请稍候"))?;
    if Instant::now()>=*session.expires.lock().await{self.cancel_session(owner,id).await?;return Err(error("授权已过期，请重新登录"))}
    let code=session.code.lock().await.clone().ok_or_else(||error("授权尚未初始化"))?;
    let _operation=self.operations.lock().await;if session.cancel.is_cancelled(){return Err(error("登录已取消"))}
    let manager=self.manager().await?;
    let outcome=manager.poll_for_token_with_cancel(&code,None,Some((&session.cancel,&session.commit))).await;
    if session.cancel.is_cancelled(){return Err(error("登录已取消"))}
    match outcome{Err(CopilotAuthError::AuthorizationPending)|Ok(None)=>Ok(json!({"status":"pending"})),Ok(Some(account))=>{self.sessions.lock().await.remove(id);Ok(json!({"status":"authorized","account":account}))},Err(failure)=>{self.cancel_session(owner,id).await?;Err(public_error(failure))}}
   },
   "cancel"=>{let id=args["sessionId"].as_str().ok_or_else(||error("登录会话无效"))?;self.cancel_session(owner,id).await?;Ok(Value::Null)},
   "remove"=>{
    let id=args["accountId"].as_str().filter(|id|!id.is_empty()&&id.len()<1024).ok_or_else(||error("账号标识无效"))?;
    let pending:Vec<_>=self.sessions.lock().await.iter().map(|(id,session)|(id.clone(),session.owner.clone())).collect();for(id,owner)in pending{self.cancel_session(&owner,&id).await?;}
    let _operation=self.operations.lock().await;
    self.manager().await?.remove_account(id).await.map_err(public_error)?;if let Some(lease)=self.leases.lock().await.remove(id){lease.cancel()}Ok(Value::Null)
   },_=>Err(error("供应商账号操作无效"))
  }
 }
 pub async fn models(&self,provider:&Value)->Result<Value,AppError>{
  let id=binding(provider)?;let _operation=self.operations.lock().await;let manager=self.manager().await?;
  if manager.get_account(id).await.is_none(){return Err(error("供应商账号已移除"))}
  let models=manager.fetch_models_for_account(id).await.map_err(public_error)?;
  Ok(json!(models.into_iter().map(|model|json!({"id":model.id,"name":model.name})).collect::<Vec<_>>()))
 }
 pub async fn authorize(&self,provider:&Value)->Result<(Value,Option<CancellationToken>),AppError>{
  use crate::{provider::CodexCopilotApiFormat,proxy::providers::copilot_model_map::CopilotProtocol};
  let id=binding(provider)?;let _operation=self.operations.lock().await;let manager=self.manager().await?;
  let account=manager.get_account(id).await.ok_or_else(||error("供应商账号已移除"))?;
  if account.github_domain!="github.com"{return Err(error("GitHub Enterprise账号授权仍在迁移中"))}
  let model=provider["modelId"].as_str().filter(|id|!id.is_empty()).ok_or_else(||error("请填写模型ID"))?;
  let resolved=manager.resolve_model_for_account(id,model,CodexCopilotApiFormat::Auto).await.map_err(public_error)?.ok_or_else(||error("此账号没有匹配的Copilot模型"))?;
  let transport=resolved.transport.ok_or_else(||error("此模型不支持Chat或Responses协议"))?;
  let base=manager.get_api_endpoint(id).await;if !trusted_endpoint(&base){return Err(error("Copilot返回了不受信任的API地址"))}
  let token=manager.get_valid_token_for_account(id).await.map_err(public_error)?;
  let lease=self.leases.lock().await.entry(id.into()).or_default().clone();
  let mut value=provider.clone();value["apiKey"]=json!(token);value["baseUrl"]=json!(base);value["modelId"]=json!(resolved.id);value["apiFormat"]=json!(match transport.protocol{CopilotProtocol::Chat=>"openai_chat",CopilotProtocol::Responses=>"openai_responses"});value["copilotEndpoint"]=json!(transport.endpoint);value["copilotNativeIdentity"]=json!(true);
  Ok((value,Some(lease)))
 }
}

#[cfg(test)]mod tests{
 use super::*;
 #[tokio::test]async fn refuses_corrupt_or_future_stores_without_reporting_an_empty_list(){
  let dir=tempfile::tempdir().unwrap();let service=Service::new(dir.path());std::fs::create_dir_all(&service.directory).unwrap();let path=service.directory.join("copilot_auth.json");
  for body in ["corrupt",r#"{"version":4,"accounts":{}}"#,r#"{"version":3,"accounts":{"bad":{}}}"#]{std::fs::write(&path,body).unwrap();assert!(service.request("settings","list",json!({})).await.is_err());assert_eq!(std::fs::read_to_string(&path).unwrap(),body);assert!(service.manager.lock().await.is_none());}
 }
 #[tokio::test]async fn cancel_and_close_are_owner_scoped_and_idempotent(){
  let dir=tempfile::tempdir().unwrap();let service=Service::new(dir.path());let session=Arc::new(Session{owner:"settings".into(),code:Mutex::new(None),expires:Mutex::new(Instant::now()+Duration::from_secs(60)),cancel:CancellationToken::new(),commit:Mutex::new(()),poll:Mutex::new(()),created:Instant::now()});service.sessions.lock().await.insert("fixture".into(),session.clone());
  assert!(service.cancel_session("main","fixture").await.is_err());assert!(!session.cancel.is_cancelled());service.close_owner("main").await;assert!(!session.cancel.is_cancelled());service.close_owner("settings").await;assert!(session.cancel.is_cancelled());assert!(service.sessions.lock().await.is_empty());service.cancel_session("settings","fixture").await.unwrap();
 }
 #[tokio::test]async fn stale_bindings_and_non_official_origins_fail_before_token_requests(){
  let dir=tempfile::tempdir().unwrap();let service=Service::new(dir.path());
  for base in ["http://api.githubcopilot.com","https://api.githubcopilot.com.attacker.invalid","https://api.githubcopilot.com:8443","https://user@api.githubcopilot.com"]{let provider=json!({"baseUrl":base,"authBinding":{"providerType":"github_copilot","accountId":"fixture"}});assert!(service.authorize(&provider).await.is_err());assert!(service.models(&provider).await.is_err());}
  assert!(service.manager.lock().await.is_none());let provider=json!({"baseUrl":"https://api.githubcopilot.com","authBinding":{"providerType":"github_copilot","accountId":"removed"}});assert!(service.authorize(&provider).await.is_err());assert!(service.models(&provider).await.is_err());
 }
}
