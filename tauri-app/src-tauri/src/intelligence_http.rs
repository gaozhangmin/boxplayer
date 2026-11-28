//! M8 streaming HTTP: one bounded stream per owner/request, no ambient cookies.
use crate::settings::AppError;
use futures_util::StreamExt;
use serde::Serialize;
use std::{collections::{BTreeMap,HashMap},sync::{Mutex,OnceLock},time::Duration};
use tauri::{ipc::Channel,State};
use tokio_util::sync::CancellationToken;
fn requests()->&'static Mutex<HashMap<String,(String,CancellationToken)>>{static MAP:OnceLock<Mutex<HashMap<String,(String,CancellationToken)>>>=OnceLock::new();MAP.get_or_init(Default::default)}
fn error(message:&str)->AppError{AppError::new("INTELLIGENCE_HTTP",message,true)}
struct Guard(String);impl Drop for Guard{fn drop(&mut self){if let Ok(mut map)=requests().lock(){map.remove(&self.0);}}}
#[derive(Clone,Serialize)]
#[serde(tag="type",rename_all="camelCase")]
pub enum StreamEvent{Head{status:u16,headers:BTreeMap<String,String>},Chunk{data:Vec<u8>},End}
fn validate(url:&str,method:&str,body:&Option<String>)->Result<url::Url,AppError>{
 let target=url::Url::parse(url).map_err(|_|error("请求地址无效"))?;
 if !matches!(target.scheme(),"http"|"https")||!target.username().is_empty()||target.password().is_some()||!matches!(method,"GET"|"POST")||body.as_ref().is_some_and(|s|s.len()>8*1024*1024){return Err(error("请求参数无效"))}Ok(target)
}
#[tauri::command]
pub async fn intelligence_fetch(window:tauri::WebviewWindow,state:State<'_,crate::commands::Backend>,request_id:String,url:String,method:String,headers:BTreeMap<String,String>,body:Option<String>,on_event:Channel<StreamEvent>)->Result<(),AppError>{
 if !matches!(window.label(),"main"|"settings"|"reader")||request_id.is_empty()||request_id.len()>128{return Err(error("请求窗口无效"))}
 let target=validate(&url,&method,&body)?;let token=CancellationToken::new();
 {let mut map=requests().lock().map_err(|_|error("请求状态不可用"))?;if map.contains_key(&request_id)||map.len()>=16{return Err(error("请求重复或并发超过限制"))}map.insert(request_id.clone(),(window.label().into(),token.clone()));}
 let _guard=Guard(request_id);
 let work=async{
  if target.host_str()==Some("boxplayer-ai.local"){return crate::ai_gateway::fetch_request(&state,target.path(),&method,body,&headers,&on_event).await;}
  // Do not automatically forward a BYOK Authorization header on redirects.
  let client=reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(180)).build().map_err(|_|error("无法初始化请求"))?;
  let mut request=client.request(method.parse().map_err(|_|error("请求方式无效"))?,target.clone());
  for (key,mut value) in headers{
   if key.eq_ignore_ascii_case("authorization")&&value.starts_with("Bearer native-account:"){
    if target.scheme()!="https"||!matches!(target.host_str(),Some("api.boxplayer.cc"|"api.xbyvideohub.com")){return Err(error("账号凭据不能发送到此服务"))}
    let id=url::form_urlencoded::parse(value.trim_start_matches("Bearer native-account:").as_bytes()).map(|(k,_)|k.into_owned()).next().ok_or_else(||error("账号标识无效"))?;
    if !state.accounts.list()?.iter().any(|a|a.id==id&&a.provider_id=="boxplayer"){return Err(error("BoxPlayer账号已移除"))}
    value=state.accounts.credentials(&id)?.headers.into_iter().find(|(k,_)|k.eq_ignore_ascii_case("authorization")).map(|(_,v)|v).ok_or_else(||error("BoxPlayer账号已失效"))?;
   }
if matches!(key.to_ascii_lowercase().as_str(),"host"|"cookie"|"content-length"|"connection"|"proxy-authorization"){continue}request=request.header(&key,value);}
  if let Some(body)=body{request=request.body(body)}
  let response=request.send().await.map_err(|_|error("连接失败或请求超时，请检查服务地址与网络"))?;
  let headers=response.headers().iter().filter_map(|(k,v)|v.to_str().ok().map(|v|(k.to_string(),v.to_string()))).collect();
  on_event.send(StreamEvent::Head{status:response.status().as_u16(),headers}).map_err(|_|error("请求窗口已关闭"))?;
  let mut stream=response.bytes_stream();let mut total=0usize;
  while let Some(chunk)=stream.next().await{let bytes=chunk.map_err(|_|error("响应流中断"))?;total+=bytes.len();if total>32*1024*1024{return Err(error("响应超过32MB限制"))}for data in bytes.chunks(65536){on_event.send(StreamEvent::Chunk{data:data.to_vec()}).map_err(|_|error("请求窗口已关闭"))?;}}
  on_event.send(StreamEvent::End).map_err(|_|error("请求窗口已关闭"))?;Ok(())
 };
 tokio::select!{_ = token.cancelled()=>Err(AppError::new("CANCELLED","请求已取消",false)),result=work=>result}
}
#[tauri::command]
pub fn intelligence_fetch_cancel(window:tauri::WebviewWindow,request_id:String)->Result<(),AppError>{let map=requests().lock().map_err(|_|error("请求状态不可用"))?;if let Some((owner,token))=map.get(&request_id){if owner!=window.label(){return Err(error("请求不属于当前窗口"))}token.cancel()}Ok(())}
#[cfg(test)]mod tests{use super::*;#[test]fn rejects_local_files_credentials_and_large_bodies(){assert!(validate("file:///tmp/a","GET",&None).is_err());assert!(validate("https://user:pass@example.com","GET",&None).is_err());assert!(validate("http://localhost:11434/v1/chat/completions","POST",&Some("{}".into())).is_ok());assert!(validate("https://example.com","DELETE",&None).is_err());}}

#[tauri::command]
pub async fn intelligence_probe(window:tauri::WebviewWindow,state:State<'_,crate::commands::Backend>,request_id:String,provider:serde_json::Value,operation:String)->Result<serde_json::Value,AppError>{
 if !matches!(window.label(),"main"|"settings")||request_id.is_empty()||request_id.len()>128||!provider.is_object()||serde_json::to_vec(&provider).map_err(|_|error("供应商配置无效"))?.len()>128*1024{return Err(error("供应商检查请求无效"))}
 let token=CancellationToken::new();
 {let mut map=requests().lock().map_err(|_|error("请求状态不可用"))?;if map.contains_key(&request_id)||map.len()>=16{return Err(error("请求重复或并发超过限制"))}map.insert(request_id.clone(),(window.label().into(),token.clone()));}
 let _guard=Guard(request_id);
 tokio::select!{_=token.cancelled()=>Err(AppError::new("CANCELLED","请求已取消",false)),result=crate::ai_gateway::probe_native(&state,provider,&operation)=>result}
}
