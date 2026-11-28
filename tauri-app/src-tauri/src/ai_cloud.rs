//! Built-in AI for native background workflows. BoxPlayer credentials never
//! leave Rust, and the selected account is checked across refresh and streaming.
use crate::{accounts::Account,commands::Backend,intelligence_http::StreamEvent,settings::AppError};
use futures_util::StreamExt;
use serde_json::{json,Value};use std::{collections::BTreeMap,time::Duration};
use tauri::ipc::Channel;
fn error(message:&str)->AppError{AppError::new("AI_CLOUD",message,true)}
fn account<'a>(config:&Value,accounts:&'a[Account])->Result<&'a Account,AppError>{
 let configured=config["settings"]["apiAICloudAccountId"].as_str().filter(|id|!id.is_empty());
 if let Some(id)=configured{return accounts.iter().find(|account|account.provider_id=="boxplayer"&&account.id==id).ok_or_else(||error("内置AI绑定的BoxPlayer账号已移除，请重新选择模型"))}
 let mut available=accounts.iter().filter(|account|account.provider_id=="boxplayer");let first=available.next().ok_or_else(||error("请先登录BoxPlayer账号"))?;if available.next().is_some(){return Err(error("请在模型与供应商中重新选择内置模型，确认使用的BoxPlayer账号"))}Ok(first)
}
fn payload(config:&Value,path:&str,body:Option<String>)->Result<Value,AppError>{
 if !matches!(path,"/v1/chat/completions"|"/v1/embeddings"){return Err(error("内置AI不支持此请求入口"))}
 let mut value:Value=serde_json::from_str(body.as_deref().unwrap_or("{}")).map_err(|_|error("内置AI请求无效"))?;
 let object=value.as_object_mut().ok_or_else(||error("内置AI请求无效"))?;
 if path=="/v1/chat/completions"{object.entry("feature").or_insert(json!("ai_search"));if object.get("model").and_then(Value::as_str).is_none_or(str::is_empty){object.insert("model".into(),config["settings"]["apiAIModelId"].as_str().filter(|id|!id.is_empty()).map(|model|json!(model)).unwrap_or(json!("deepseek/deepseek-v4-pro")));}}
 Ok(value)
}
pub async fn fetch(backend:&Backend,config:&Value,path:&str,body:Option<String>,events:&Channel<StreamEvent>)->Result<(),AppError>{
 let request=payload(config,path,body)?;let selected=account(config,&backend.accounts.list()?)?.clone();let identity=crate::transfer::account_identity(&selected)?;
 let check=||{let accounts=backend.accounts.list()?;if accounts.iter().any(|account|crate::transfer::identity_matches(&identity,account)){Ok(())}else{Err(error("BoxPlayer账号已移除或更换，请重新选择模型"))}};
 let token={let _refresh=backend.token_refresh.lock().await;
  let subscription=crate::boxplayer_account::subscription(&backend.gateway,&backend.accounts,&selected.id).await?;if !subscription.allows_cloud_ai(){return Err(error("内置AI需要有效的BoxPlayer Pro"))}check()?;
  backend.accounts.credentials(&selected.id)?.headers.into_iter().find(|(key,_)|key.eq_ignore_ascii_case("authorization")).map(|(_,value)|value).ok_or_else(||error("BoxPlayer账号已失效，请重新登录"))?
 };
 check()?;let client=reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(180)).build().map_err(|_|error("内置AI连接初始化失败"))?;
 forward(&client,&format!("https://api.xbyvideohub.com{path}"),token,request,events,check).await
}
async fn forward(client:&reqwest::Client,url:&str,token:String,request:Value,events:&Channel<StreamEvent>,check:impl Fn()->Result<(),AppError>)->Result<(),AppError>{
 check()?;let response=client.post(url).header("authorization",token).json(&request).send().await.map_err(|_|error("内置AI连接失败或超时"))?;check()?;
 let stream=request["stream"]==true;let status=response.status();events.send(StreamEvent::Head{status:status.as_u16(),headers:BTreeMap::from([("content-type".into(),if stream{"text/event-stream"}else{"application/json"}.into())])}).map_err(|_|error("AI窗口已关闭"))?;
 if !status.is_success(){let message=match status.as_u16(){401=>"BoxPlayer登录已失效",403=>"当前账号不可使用内置AI",429=>"内置AI请求频繁或额度不足",_=>"内置AI请求失败，请稍后重试"};events.send(StreamEvent::Chunk{data:json!({"error":{"message":message}}).to_string().into_bytes()}).map_err(|_|error("AI窗口已关闭"))?;}else{
  let mut stream=response.bytes_stream();let mut total=0;while let Some(chunk)=stream.next().await{check()?;let chunk=chunk.map_err(|_|error("内置AI响应流中断"))?;total+=chunk.len();if total>32*1024*1024{return Err(error("内置AI响应过大"))}for data in chunk.chunks(65536){events.send(StreamEvent::Chunk{data:data.to_vec()}).map_err(|_|error("AI窗口已关闭"))?;}}
 }
 check()?;events.send(StreamEvent::End).map_err(|_|error("AI窗口已关闭"))?;Ok(())
}
#[cfg(test)]mod tests{
 use super::*;
 use tokio::io::{AsyncReadExt,AsyncWriteExt};use std::sync::{Arc,Mutex,atomic::{AtomicUsize,Ordering}};
 async fn server(status:u16,body:&str)->(String,tokio::task::JoinHandle<String>){
  let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());let body=body.to_string();let task=tokio::spawn(async move{let(mut socket,_)=listener.accept().await.unwrap();let mut bytes=Vec::new();loop{let mut chunk=[0u8;4096];let size=socket.read(&mut chunk).await.unwrap();if size==0{break}bytes.extend_from_slice(&chunk[..size]);if let Some(end)=bytes.windows(4).position(|part|part==b"\r\n\r\n"){let headers=String::from_utf8_lossy(&bytes[..end]).to_ascii_lowercase();let length=headers.lines().find_map(|line|line.strip_prefix("content-length:").and_then(|value|value.trim().parse::<usize>().ok())).unwrap_or(0);if bytes.len()>=end+4+length{break}}}let response=format!("HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());socket.write_all(response.as_bytes()).await.unwrap();String::from_utf8(bytes).unwrap()});(origin,task)
 }
 fn channel()->(Channel<StreamEvent>,Arc<Mutex<Vec<Value>>>){let events=Arc::new(Mutex::new(Vec::new()));let sink=events.clone();(Channel::new(move|body|{if let tauri::ipc::InvokeResponseBody::Json(body)=body{sink.lock().unwrap().push(serde_json::from_str(&body)?)}Ok(())}),events)}
 #[tokio::test]async fn native_forward_injects_only_the_selected_bearer_and_preserves_tool_payload(){
  let(origin,task)=server(200,r#"{"choices":[]}"#).await;let(events,output)=channel();let request=json!({"feature":"ai_search","model":"fixture-model","tools":[{"type":"function","function":{"name":"lookup"}}]});forward(&reqwest::Client::new(),&format!("{origin}/v1/chat/completions"),"Bearer synthetic-native-token".into(),request,&events,||Ok(())).await.unwrap();let sent=task.await.unwrap();assert!(sent.starts_with("POST /v1/chat/completions "));assert!(sent.to_ascii_lowercase().contains("authorization: bearer synthetic-native-token"));let body:Value=serde_json::from_str(sent.split("\r\n\r\n").nth(1).unwrap()).unwrap();assert_eq!(body["tools"][0]["function"]["name"],"lookup");assert_eq!(output.lock().unwrap().last().unwrap()["type"],"end");
 }
 #[tokio::test]async fn errors_are_redacted_and_changed_accounts_cannot_receive_the_model_reply(){
  let(origin,task)=server(403,"private synthetic upstream details").await;let(events,output)=channel();forward(&reqwest::Client::new(),&origin,"Bearer fixture".into(),json!({}),&events,||Ok(())).await.unwrap();task.await.unwrap();let output=output.lock().unwrap();assert_eq!(output[0]["status"],403);assert!(!serde_json::to_string(&*output).unwrap().contains("private synthetic"));drop(output);
  let(origin,task)=server(200,r#"{"answer":"private model reply"}"#).await;let(events,output)=channel();let checks=AtomicUsize::new(0);let result=forward(&reqwest::Client::new(),&origin,"Bearer fixture".into(),json!({}),&events,||if checks.fetch_add(1,Ordering::SeqCst)==0{Ok(())}else{Err(error("account replaced"))}).await;assert!(result.is_err());task.await.unwrap();assert!(output.lock().unwrap().is_empty());
 }
 fn user(id:&str)->Account{serde_json::from_value(json!({"id":id,"providerId":"boxplayer","name":"fixture","baseUrl":"https://boxplayer.app","authOrigins":["https://api.xbyvideohub.com"]})).unwrap()}
 #[test]fn binds_the_selected_account_and_never_falls_back_after_its_removal(){let users=vec![user("first"),user("second")];let config=json!({"settings":{"apiAICloudAccountId":"first"}});assert_eq!(account(&config,&users).unwrap().id,"first");assert!(account(&config,&users[1..]).is_err());assert!(account(&json!({}),&users).is_err());assert_eq!(account(&json!({}),&users[..1]).unwrap().id,"first");assert!(account(&json!({}),&[]).is_err());}
 #[test]fn preserves_explicit_feature_and_tools_and_uses_the_selected_builtin_model(){let config=json!({"settings":{"apiAIModelId":"fixture-model"}});let value=payload(&config,"/v1/chat/completions",Some(json!({"feature":"document_analysis","tools":[{"type":"function","function":{"name":"fixture"}}]}).to_string())).unwrap();assert_eq!(value["model"],"fixture-model");assert_eq!(value["feature"],"document_analysis");assert_eq!(value["tools"][0]["function"]["name"],"fixture");assert_eq!(payload(&config,"/v1/chat/completions",None).unwrap()["feature"],"ai_search");assert!(payload(&config,"/v1/responses",None).is_err());assert!(payload(&config,"/v1/chat/completions",Some("[]".into())).is_err());}
}
