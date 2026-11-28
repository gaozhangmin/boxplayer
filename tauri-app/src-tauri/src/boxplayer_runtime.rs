//! Private sidecar ports, never callable by WebViews. Account authorization and
//! refresh stay in Backend; sidecar requests carry stable native identities.
use crate::{commands::Backend,settings::AppError,accounts::Vault,gateway::HttpRequest};
use serde_json::{Value,json};
use tauri::Manager;
const RESOURCE_ORIGIN:&str="https://api.boxplayer.cc";
#[cfg(test)]
mod resource_origin_tests{
 use super::*;
 #[test]
 fn managed_assrt_is_opt_in_and_private_tokens_are_not_sent_to_the_service(){
  assert_eq!(scout_assrt_token(&json!({})),Value::Null);
  assert_eq!(scout_assrt_token(&json!({"mediaAcquisitionAssrtEnabled":true})),json!("boxplayer-managed-assrt"));
  assert_eq!(scout_assrt_token(&json!({"mediaAcquisitionAssrtEnabled":true,"mediaAcquisitionAssrtToken":" synthetic-private "})),json!("synthetic-private"));
  assert_eq!(scout_assrt_token(&json!({"mediaAcquisitionAssrtEnabled":false,"mediaAcquisitionAssrtToken":"synthetic-private"})),Value::Null);
 }
 #[test]
 fn native_scout_uses_the_visible_agents_current_resource_service(){
  let frontend=include_str!(concat!(env!("CARGO_MANIFEST_DIR"),"/../src/features/media/electron/config.ts"));
  assert!(frontend.contains(&format!("BOXPLAYER_API_URL:'{RESOURCE_ORIGIN}'")));
  for path in ["/api/search","/api/search/stream","/api/tmdb/proxy/search/movie","/api/subtitles/assrt/search","/api/subtitles/assrt/detail"]{assert!(resource_url_allowed(&url::Url::parse(&format!("{RESOURCE_ORIGIN}{path}")).unwrap()));}
  for raw in ["https://api.xbyvideohub.com/api/search","https://api.boxplayer.cc.evil.test/api/search","https://user@api.boxplayer.cc/api/search","https://api.boxplayer.cc/api/search#fragment","https://api.boxplayer.cc/api/account","https://api.boxplayer.cc/api/search/stream/other","https://api.boxplayer.cc/api/subtitles/assrt/search/extra"]{assert!(!resource_url_allowed(&url::Url::parse(raw).unwrap()));}
 }
 #[test]
 fn managed_assrt_diagnostic_allows_only_bounded_enums_and_counts(){
  assert_eq!(parse_assrt_diagnostic(&json!({"kind":"detail","status":"http_error","httpStatus":429,"totalCount":0,"eligibleCount":0,"checkedCount":0,"failureCount":1})).unwrap(),("detail","http_error",Some(429),0,0,0,1));
  assert!(parse_assrt_diagnostic(&json!({"kind":"other","status":"ok","httpStatus":null,"totalCount":0,"eligibleCount":0,"checkedCount":0,"failureCount":0})).is_err());
  assert!(parse_assrt_diagnostic(&json!({"kind":"detail","status":"ok","httpStatus":99,"totalCount":0,"eligibleCount":0,"checkedCount":0,"failureCount":0})).is_err());
  assert!(parse_assrt_diagnostic(&json!({"kind":"detail","status":"ok","httpStatus":null,"totalCount":101,"eligibleCount":0,"checkedCount":0,"failureCount":0})).is_err());
 }
 #[test]
 fn assrt_probe_url_is_strictly_bounded_and_rejects_error_redirects(){
  assert!(assrt_probe_url_allowed(&url::Url::parse("http://file0.assrt.net/onthefly/603581/-/1/sub.srt?api=1").unwrap()));
  assert!(assrt_probe_url_allowed(&url::Url::parse("https://assrt.net/download/123.ass").unwrap()));
  assert!(!assrt_probe_url_allowed(&url::Url::parse("https://assrt.net.evil.test/sub.srt").unwrap()));
  assert!(!assrt_probe_url_allowed(&url::Url::parse("file:///etc/passwd").unwrap()));
  assert!(!assrt_probe_url_allowed(&url::Url::parse("http://user@file0.assrt.net/sub.srt").unwrap()));
  assert!(assrt_probe_alive(200,"http://file0.assrt.net/onthefly/603581/-/1/sub.srt",Some("application/octet-stream")));
  assert!(!assrt_probe_alive(493,"http://assrt.net/download/error/abc",Some("text/xml")));
  assert!(!assrt_probe_alive(200,"http://assrt.net/download/error/abc",Some("application/octet-stream")));
  assert!(!assrt_probe_alive(200,"http://file0.assrt.net/onthefly/1/-/1/sub.srt",Some("text/html; charset=utf-8")));
 }
}
fn assrt_probe_url_allowed(url:&url::Url)->bool{
 matches!(url.scheme(),"http"|"https")&&url.username().is_empty()&&url.password().is_none()&&url.fragment().is_none()
 &&url.host_str().is_some_and(|host|host=="assrt.net"||host.ends_with(".assrt.net"))
}
fn assrt_probe_alive(status:u16,final_url:&str,content_type:Option<&str>)->bool{
 if !(200..=299).contains(&status){return false}
 if final_url.contains("/download/error/"){return false}
 if content_type.is_some_and(|ct|{let lower=ct.to_ascii_lowercase();lower.contains("text/html")||lower.contains("application/xml")||lower.contains("text/xml")}){return false}
 true
}
fn parse_assrt_diagnostic<'a>(args:&'a Value)->Result<(&'a str,&'a str,Option<u64>,u64,u64,u64,u64),AppError>{
 let kind=text(args,"kind")?;let status=text(args,"status")?;
 if !matches!(kind,"search"|"detail")||!matches!(status,"ok"|"http_error"|"empty"|"thrown"){return Err(invalid())}
 let http=if args["httpStatus"].is_null(){None}else{Some(args["httpStatus"].as_u64().filter(|n|(100..=599).contains(n)).ok_or_else(invalid)?)};
 let total=args["totalCount"].as_u64().filter(|n|*n<=100).ok_or_else(invalid)?;
 let eligible=args["eligibleCount"].as_u64().filter(|n|*n<=100).ok_or_else(invalid)?;
 let checked=args["checkedCount"].as_u64().filter(|n|*n<=100).ok_or_else(invalid)?;
 let failures=args["failureCount"].as_u64().filter(|n|*n<=100).ok_or_else(invalid)?;
 Ok((kind,status,http,total,eligible,checked,failures))
}
fn resource_url_allowed(url:&url::Url)->bool{
 url.origin().ascii_serialization()==RESOURCE_ORIGIN&&url.username().is_empty()&&url.password().is_none()&&url.fragment().is_none()
 &&(matches!(url.path(),"/api/search"|"/api/search/stream"|"/api/subtitles/assrt/search"|"/api/subtitles/assrt/detail")||url.path().starts_with("/api/tmdb/proxy/"))
}
fn scout_assrt_token(settings: &Value) -> Value {
 if settings["mediaAcquisitionAssrtEnabled"] != json!(true) { return Value::Null; }
 match settings["mediaAcquisitionAssrtToken"].as_str().map(str::trim).filter(|token| !token.is_empty()) {
  Some(token) => json!(token),
  None => json!("boxplayer-managed-assrt"),
 }
}
fn invalid()->AppError{AppError::new("BOXPLAYER_RUNTIME","媒体获取账号或请求无效",false)}
fn text<'a>(value:&'a Value,key:&str)->Result<&'a str,AppError>{value.get(key).and_then(Value::as_str).filter(|s|s.len()<=8192).ok_or_else(invalid)}
fn canonical_provider(platform:&str)->&str{
 match platform{
  "cloud123"|"123pan"|"123"=>"123",
  "drive115"|"115"=>"115",
  "alipan"|"ali"|"aliyun"=>"aliyun",
  other=>other,
 }
}
fn account(backend:&Backend,args:&Value)->Result<crate::accounts::Account,AppError>{
 let target=&args["target"];let platform=text(target,"platform")?;
 let provider=canonical_provider(platform);
 let id=text(target,"userId")?;
 let accounts=backend.accounts.list()?;
 // UI adapters use the native account id. Do not silently fall back to another
 // login with the same remote user id, or across Open/web Ali channels.
 let account=accounts.into_iter().find(|a|a.id==id&&a.provider_id==provider).ok_or_else(invalid)?;
 if let Some(identity)=target.get("accountIdentity"){if !crate::transfer::identity_matches(identity.as_str().ok_or_else(invalid)?,&account){return Err(invalid())}}else{return Err(invalid())}
 if let Some(identity)=args.get("identity"){if !crate::transfer::identity_matches(identity.as_str().ok_or_else(invalid)?,&account){return Err(invalid())}}
 Ok(account)
}
fn config(app:&tauri::AppHandle,backend:&Backend)->Result<Value,AppError>{
 let present=crate::intelligence_store::value(&backend.library,"ai_config_present",None,false)?==json!(true);
 let data=if present{let vault=crate::vault::SystemVault::new(backend.library.path.parent().ok_or_else(invalid)?)?;serde_json::from_str::<Value>(&vault.get("intelligence.ai-config.v1")?).map_err(|_|invalid())?}else{json!({})};
 let settings=&data["settings"];let model=crate::ai_gateway::runtime_model(&data)?.unwrap_or(Value::Null);
 let metadata_language=crate::commands::catalog_metadata_language::current(app,None)?;
 Ok(json!({"metadataLanguage":metadata_language,"model":model,"boxplayerApiBaseURL":RESOURCE_ORIGIN,"patrolTimes":settings["mediaAcquisitionPatrolTimes"],"assrtToken":scout_assrt_token(settings)}))
}
pub async fn dispatch(app:&tauri::AppHandle,method:&str,args:Value)->Result<Value,AppError>{
 let backend=app.state::<Backend>();
 match method{
 "subtitleAssrtDiagnostic"=>{
  let (kind,status,http,total,eligible,checked,failures)=parse_assrt_diagnostic(&args)?;
  log::info!("scout_subtitle_assrt kind={} status={} http_status={:?} total={} eligible={} checked={} failures={}",kind,status,http,total,eligible,checked,failures);
  Ok(Value::Null)
 },
 "subtitleDiagnostic"=>{
  let run=uuid::Uuid::parse_str(text(&args,"runId")?).map_err(|_|invalid())?;
  let status=text(&args,"status")?;let reason=text(&args,"reason")?;
  if !matches!(status,"succeeded"|"failed"|"no_target_change"|"thrown")||!matches!(reason,"provider_error"|"not_landed"|"invalid_filename"|"landed"|"unknown"){return Err(invalid())}
  let count=args["landedCount"].as_u64().filter(|n|*n<=100).ok_or_else(invalid)?;
  let http=if args["httpStatus"].is_null(){None}else{Some(args["httpStatus"].as_u64().filter(|n|(100..=599).contains(n)).ok_or_else(invalid)?)};
  let code=if args["providerCode"].is_null(){None}else{Some(args["providerCode"].as_i64().filter(|n|(-9999999999..=9999999999).contains(n)).ok_or_else(invalid)?)};
  let polls=args["polls"].as_u64().filter(|n|*n<=100).unwrap_or(0);
  let task_status=args["taskStatus"].as_u64().filter(|n|*n<=99);
  let file_seen=args["fileSeen"].as_bool().unwrap_or(false);
  log::info!("scout_subtitle run={} status={} reason={} landed_count={} http_status={:?} provider_code={:?} polls={} task_status={:?} file_seen={}",run,status,reason,count,http,code,polls,task_status,file_seen);
  Ok(Value::Null)
 },
 "agentSharePort"=>crate::agent::share_import::private_port(app,args).await,
 "runtimeConfig"=>config(app,&backend),
 "modelHttp"=>{let url=url::Url::parse(text(&args,"url")?).map_err(|_|invalid())?;if url.origin().ascii_serialization()!="https://boxplayer-ai.local"{return Err(invalid())}crate::ai_gateway::native_response(&backend,url.path(),args["method"].as_str().unwrap_or("POST"),args["body"].as_str().map(str::to_owned),&serde_json::from_value(args["headers"].clone()).unwrap_or_default()).await},
 "targetIdentity"=>Ok(json!(crate::transfer::account_identity(&account(&backend,&args)?)?)),
 "checkTarget"=>{account(&backend,&args)?;Ok(Value::Null)},
 "storageHttp"=>{
  let account=account(&backend,&args)?;let headers:crate::gateway::Headers=serde_json::from_value(args["headers"].clone()).map_err(|_|invalid())?;
  let headers=headers.into_iter().filter(|(k,_)|!matches!(k.to_ascii_lowercase().as_str(),"authorization"|"cookie"|"host"|"content-length"|"x-device-id"|"x-signature"|"did"|"dt")).collect();
  let request=HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:account.provider_id,account_id:account.id,method:text(&args,"method")?.into(),url:text(&args,"url")?.into(),headers,body:args["body"].as_str().map(|s|s.as_bytes().to_vec()),timeout_ms:Some(90000),proxy:None};
  if request.body.as_ref().is_some_and(|b|b.len()>8*1024*1024){return Err(invalid())}
  let response=backend.request(request).await?;account_check_after(&backend,&args)?;
  Ok(json!({"status":response.status,"headers":response.headers,"body":String::from_utf8(response.body).map_err(|_|invalid())?}))
 },
 "probeAssrtSubtitleUrl"=>{
  let url=url::Url::parse(text(&args,"url")?).map_err(|_|invalid())?;
  if !assrt_probe_url_allowed(&url){return Err(invalid())}
  let client=crate::network_proxy::client()?;
  let response=tokio::time::timeout(std::time::Duration::from_secs(5),client.head(url.clone()).header(reqwest::header::USER_AGENT,"BoxPlayer/2.0").send()).await
   .map_err(|_|AppError::new("TIMEOUT","字幕探测超时",true))?
   .map_err(|_|AppError::new("HTTP_NETWORK","字幕探测网络失败",true))?;
  let status=response.status().as_u16();
  let location=response.headers().get(reqwest::header::LOCATION).and_then(|v|v.to_str().ok()).unwrap_or("");
  let ct=response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v|v.to_str().ok());
  Ok(json!({"alive":assrt_probe_alive(status,location,ct),"httpStatus":status}))
 },
 "resourceHttp"=>{
  let url=url::Url::parse(text(&args,"url")?).map_err(|_|invalid())?;
  if !resource_url_allowed(&url){return Err(invalid())}
  let method=text(&args,"method")?;if !matches!(method,"GET"|"POST"){return Err(invalid())}
  if url.path().starts_with("/api/subtitles/assrt/") && method!="GET" {return Err(invalid())}
  let response=backend.gateway.request(HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:String::new(),account_id:String::new(),method:method.into(),url:url.to_string(),headers:std::collections::BTreeMap::from([("content-type".into(),"application/json".into()),("accept".into(),"application/json".into()),("user-agent".into(),"BoxPlayer/2.0".into())]),body:args["body"].as_str().map(|s|s.as_bytes().to_vec()),timeout_ms:Some(90000),proxy:None}).await?;
  Ok(json!({"status":response.status,"headers":response.headers,"body":String::from_utf8(response.body).map_err(|_|invalid())?}))
 },_=>Err(invalid())
 }
}
fn account_check_after(backend:&Backend,args:&Value)->Result<(),AppError>{account(backend,args).map(|_|())}

pub fn prepare_create(backend:&Backend,args:&mut Value)->Result<(),AppError>{
 let input=args.get_mut("input").filter(|v|v.is_object()).ok_or_else(invalid)?;
 let accounts=backend.accounts.list()?;
 stamp_target_identity(&accounts,input)?;
 if let Some(secondary)=input.get_mut("secondaryTargets"){
  let items=secondary.as_array_mut().filter(|list|list.len()<=5).ok_or_else(invalid)?;
  for item in items.iter_mut(){
   if !item.is_object(){return Err(invalid())}
   stamp_target_identity(&accounts,item)?;
  }
 }
 Ok(())
}
fn stamp_target_identity(accounts:&[crate::accounts::Account],target:&mut Value)->Result<(),AppError>{
 let platform=text(target,"targetPlatform")?;let provider=canonical_provider(platform);
 let id=text(target,"targetUserId")?;
 let account=accounts.iter().find(|a|a.id==id&&a.provider_id==provider).ok_or_else(invalid)?;
 target["accountIdentity"]=json!(crate::transfer::account_identity(account)?);
 Ok(())
}
pub fn prepare_drive_op(backend:&Backend,args:&mut Value)->Result<(),AppError>{
 let platform=text(args,"platform")?;
 let provider=canonical_provider(platform);
 let id=text(args,"userId")?;
 let accounts=backend.accounts.list()?;
 let account=accounts.iter().find(|a|a.id==id&&a.provider_id==provider).ok_or_else(invalid)?;
 if let Some(obj)=args.as_object_mut(){
  obj.insert("accountIdentity".into(),json!(crate::transfer::account_identity(account)?));
 }
 Ok(())
}
