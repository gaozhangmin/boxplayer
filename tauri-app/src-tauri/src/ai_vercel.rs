//! Raw transport for the original Vercel Gateway SDK's V3 wire format.
//! Model bodies/SSE remain SDK-owned; Rust selects and injects the saved key.
use crate::{commands::Backend,intelligence_http::StreamEvent,settings::AppError};
use futures_util::StreamExt;use serde_json::{json,Value};use std::{collections::BTreeMap,time::Duration};use tauri::ipc::Channel;
fn error(message:&str)->AppError{AppError::new("AI_GATEWAY_SDK",message,true)}
fn route(path:&str,method:&str)->Result<&'static str,AppError>{match(path,method){("/gateway/v3/ai/language-model","POST")=>Ok("/v3/ai/language-model"),("/gateway/v3/ai/embedding-model","POST")=>Ok("/v3/ai/embedding-model"),("/gateway/v3/ai/config","GET")=>Ok("/v3/ai/config"),_=>Err(error("AI Gateway SDK请求路径或方法无效"))}}
fn provider(config:&Value)->Result<Value,AppError>{provider_for(config,None)}
fn provider_for(config:&Value,override_id:Option<&str>)->Result<Value,AppError>{let provider=crate::ai_gateway::selected_for(config,override_id)?;if provider["apiFormat"]!="vercel_gateway"{return Err(error("当前模型未使用Vercel AI Gateway SDK协议"))}if provider["baseUrl"]!="https://ai-gateway.vercel.sh/v3/ai"{return Err(error("Vercel Gateway SDK地址必须为官方服务"))}if provider["apiKey"].as_str().unwrap_or("").is_empty(){return Err(error("请填写Vercel AI Gateway Key"))}Ok(provider)}
pub(crate) async fn probe(draft:&Value,operation:&str)->Result<Value,AppError>{
 if draft["baseUrl"]!="https://ai-gateway.vercel.sh/v3/ai"{return Err(error("Vercel Gateway SDK地址必须为官方服务"))}
 let key=draft["apiKey"].as_str().filter(|key|!key.is_empty()).ok_or_else(||error("请填写Vercel AI Gateway Key"))?;
 let client=reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(180)).build().map_err(|_|error("Gateway连接初始化失败"))?;
 probe_at(&client,"https://ai-gateway.vercel.sh/v3/ai",key,draft["modelId"].as_str().unwrap_or(""),operation).await
}
async fn probe_at(client:&reqwest::Client,base:&str,key:&str,model:&str,operation:&str)->Result<Value,AppError>{
 let (method,path,input,body)=match operation{
  "models"=>("GET","/config",BTreeMap::new(),None),
  "test"=>{if model.trim().is_empty(){return Err(error("请填写或选择模型 ID"))} ("POST","/language-model",BTreeMap::from([("ai-language-model-id".into(),model.into()),("ai-language-model-specification-version".into(),"3".into()),("ai-language-model-streaming".into(),"false".into())]),Some(json!({"prompt":[{"role":"user","content":[{"type":"text","text":"Reply OK."}]}],"maxOutputTokens":16}).to_string()))},
  _=>return Err(error("供应商检查操作无效")),
 };
 let status=std::sync::Arc::new(std::sync::Mutex::new(None));let output=status.clone();let content=std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));let received=content.clone();
 let channel=Channel::new(move|body|{if let tauri::ipc::InvokeResponseBody::Json(body)=body{let event:Value=serde_json::from_str(&body)?;if event["type"]=="head"{*output.lock().unwrap()=event["status"].as_u64()}else if event["type"]=="chunk"{if let Some(bytes)=event["data"].as_array(){received.lock().unwrap().extend(bytes.iter().filter_map(|byte|byte.as_u64().map(|byte|byte as u8)))}}}Ok(())});
 let started=std::time::Instant::now();
 forward(client,&format!("{base}{path}"),method,headers(&input,method,path)?,key,body,&channel).await?;
 if !status.lock().unwrap().is_some_and(|status|(200..300).contains(&status)){return Err(error("Vercel Gateway请求失败，请检查Key、模型或额度"))}
 let value:Value=serde_json::from_slice(&content.lock().unwrap()).map_err(|_|error("Gateway响应不是有效 JSON"))?;
 if operation=="models"{return model_rows(&value)}
 if value.get("error").is_some_and(|error|!error.is_null())||!value["content"].as_array().is_some_and(|parts|parts.iter().any(|part|part["type"]=="text"&&part["text"].as_str().is_some_and(|text|!text.is_empty()))){return Err(error("供应商未返回有效模型回复"))}
 Ok(json!({"ok":true,"modelId":model,"elapsedMs":started.elapsed().as_millis() as u64}))
}
fn model_rows(value:&Value)->Result<Value,AppError>{
 let models=value["models"].as_array().filter(|models|!models.is_empty()&&models.len()<=10000).ok_or_else(||error("Gateway模型列表为空或无效"))?;
 let mut rows=Vec::new();
 for model in models{
  let id=model["id"].as_str().filter(|id|!id.is_empty()).ok_or_else(||error("Gateway模型ID无效"))?;
  if model["specification"]["specificationVersion"]!="v3"||!model["name"].is_string()||!model["specification"]["provider"].is_string()||!model["specification"]["modelId"].is_string(){return Err(error("Gateway模型协议无效"))}
  // The model picker is for language/embedding models; other SDK modalities cannot run here.
  if model["modelType"].is_null()||matches!(model["modelType"].as_str(),Some("language"|"embedding")){rows.push(json!({"id":id,"name":model["name"],"ownedBy":model["specification"]["provider"]}));}
 }
 rows.sort_by(|a,b|a["id"].as_str().cmp(&b["id"].as_str()));rows.dedup_by(|a,b|a["id"]==b["id"]);
 if rows.is_empty(){return Err(error("Gateway没有可用的文本或Embedding模型"))}Ok(Value::Array(rows))
}
fn headers(input:&BTreeMap<String,String>,method:&str,path:&str)->Result<reqwest::header::HeaderMap,AppError>{
 let mut result=reqwest::header::HeaderMap::new();
 for(name,value)in input{let name=name.to_ascii_lowercase();if matches!(name.as_str(),"ai-language-model-id"|"ai-language-model-specification-version"|"ai-language-model-streaming"|"ai-embedding-model-specification-version"|"ai-model-id"){if value.len()>4096{return Err(error("Gateway模型请求头无效"))}result.insert(reqwest::header::HeaderName::from_bytes(name.as_bytes()).map_err(|_|error("Gateway请求头无效"))?,reqwest::header::HeaderValue::from_str(value).map_err(|_|error("Gateway请求头无效"))?);}}
 if method=="POST"{let id=if path.ends_with("embedding-model"){"ai-model-id"}else{"ai-language-model-id"};if result.get(id).is_none_or(|value|value.is_empty()){return Err(error("Gateway请求缺少模型ID"))}}
 result.insert("ai-gateway-protocol-version",reqwest::header::HeaderValue::from_static("0.0.1"));result.insert("ai-gateway-auth-method",reqwest::header::HeaderValue::from_static("api-key"));Ok(result)
}
#[allow(dead_code)]
pub async fn fetch(backend:&Backend,path:&str,method:&str,input:&BTreeMap<String,String>,body:Option<String>,events:&Channel<StreamEvent>)->Result<(),AppError>{
 fetch_with_override(backend,path,method,input,body,None,events).await
}
pub async fn fetch_with_override(backend:&Backend,path:&str,method:&str,input:&BTreeMap<String,String>,body:Option<String>,override_id:Option<&str>,events:&Channel<StreamEvent>)->Result<(),AppError>{
 let suffix=route(path,method)?;let provider=provider_for(&crate::ai_gateway::load_config(backend)?,override_id)?;let headers=headers(input,method,suffix)?;
 let client=reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(180)).build().map_err(|_|error("Gateway连接初始化失败"))?;
 forward(&client,&format!("https://ai-gateway.vercel.sh{suffix}"),method,headers,provider["apiKey"].as_str().unwrap_or(""),body,events).await
}
async fn forward(client:&reqwest::Client,url:&str,method:&str,headers:reqwest::header::HeaderMap,key:&str,body:Option<String>,events:&Channel<StreamEvent>)->Result<(),AppError>{
 let mut request=client.request(method.parse().map_err(|_|error("Gateway方法无效"))?,url).headers(headers).bearer_auth(key);
 if let Some(body)=body{if body.len()>8*1024*1024{return Err(error("Gateway请求过大"))}let _:Value=serde_json::from_str(&body).map_err(|_|error("Gateway请求正文无效"))?;request=request.header("content-type","application/json").body(body);}
 let response=request.send().await.map_err(|_|error("Gateway连接失败或超时"))?;let status=response.status();let output_headers=response.headers().iter().filter(|(name,_)|matches!(name.as_str(),"content-type"|"retry-after"|"ai-gateway-auth-method"|"ai-gateway-request-id")).filter_map(|(name,value)|value.to_str().ok().map(|value|(name.to_string(),value.to_string()))).collect();
 events.send(StreamEvent::Head{status:status.as_u16(),headers:output_headers}).map_err(|_|error("AI窗口已关闭"))?;
 if !status.is_success(){events.send(StreamEvent::Chunk{data:json!({"error":{"message":"Vercel Gateway请求失败，请检查Key、模型或额度"}}).to_string().into_bytes()}).map_err(|_|error("AI窗口已关闭"))?;}else{let mut stream=response.bytes_stream();let mut total=0;while let Some(chunk)=stream.next().await{let chunk=chunk.map_err(|_|error("Gateway响应流中断"))?;total+=chunk.len();if total>32*1024*1024{return Err(error("Gateway响应过大"))}for data in chunk.chunks(65536){events.send(StreamEvent::Chunk{data:data.to_vec()}).map_err(|_|error("AI窗口已关闭"))?;}}}
 events.send(StreamEvent::End).map_err(|_|error("AI窗口已关闭"))?;Ok(())
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn routes_only_the_sdk_protocol_and_overrides_auth_headers(){
  assert!(route("/gateway/v3/ai/language-model","GET").is_err());assert!(route("/gateway/../../other","POST").is_err());assert!(route("/gateway/v3/ai/config","GET").is_ok());
  let input=BTreeMap::from([("Authorization".into(),"Bearer fake".into()),("ai-language-model-id".into(),"fixture/model".into()),("ai-language-model-streaming".into(),"true".into()),("cookie".into(),"private".into())]);let headers=headers(&input,"POST","/v3/ai/language-model").unwrap();assert!(!headers.contains_key("authorization"));assert!(!headers.contains_key("cookie"));assert_eq!(headers["ai-language-model-id"],"fixture/model");assert_eq!(headers["ai-gateway-protocol-version"],"0.0.1");assert_eq!(headers["ai-gateway-auth-method"],"api-key");
 }
 #[test]fn reads_legacy_key_or_migrated_protocol_without_guessing_openai_compatibility(){let legacy=json!({"settings":{"apiAIModelProvider":"ai-gateway","apiAIModelId":"fixture/model","apiAIModelKey":"synthetic-key"}});assert_eq!(provider(&legacy).unwrap()["apiKey"],"synthetic-key");assert!(provider(&json!({"settings":{"apiAIModelProvider":"deepseek","apiAIModelId":"fixture","apiAIModelKey":"fixture"}})).is_err());}
 async fn serve(status:u16,content_type:&str,body:&str)->(String,tokio::task::JoinHandle<String>){
  use tokio::io::{AsyncReadExt,AsyncWriteExt};
  let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let base=format!("http://{}/v3/ai",listener.local_addr().unwrap());let body=body.to_string();let content_type=content_type.to_string();
  let worker=tokio::spawn(async move{let(mut socket,_)=listener.accept().await.unwrap();let mut input=Vec::new();loop{let mut buf=[0;4096];let n=socket.read(&mut buf).await.unwrap();if n==0{break}input.extend_from_slice(&buf[..n]);if let Some(end)=input.windows(4).position(|part|part==b"\r\n\r\n"){let head=String::from_utf8_lossy(&input[..end]);let size=head.lines().find_map(|line|line.to_lowercase().strip_prefix("content-length:").map(|n|n.trim().parse::<usize>().unwrap())).unwrap_or(0);if input.len()>=end+4+size{break}}}socket.write_all(format!("HTTP/1.1 {status} Fixture\r\nContent-Type: {content_type}\r\nSet-Cookie: private=secret\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();String::from_utf8(input).unwrap()});(base,worker)
 }
 fn request_header<'a>(request:&'a str,name:&str)->Option<&'a str>{
  request.split("\r\n\r\n").next()?.lines().skip(1).filter_map(|line|line.split_once(':')).find_map(|(key,value)|key.eq_ignore_ascii_case(name).then_some(value.trim()))
 }
 #[tokio::test]async fn forwards_v3_prompt_tools_and_sse_without_chat_conversion(){
  let sse="data: {\"type\":\"text-delta\",\"id\":\"a\",\"delta\":\"中文✓\"}\n\ndata: [DONE]\n\n";
  let(base,worker)=serve(200,"text/event-stream",sse).await;
  let events=std::sync::Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));let output=events.clone();let channel=Channel::new(move|body|{if let tauri::ipc::InvokeResponseBody::Json(body)=body{output.lock().unwrap().push(serde_json::from_str(&body)?)}Ok(())});
  let body=json!({"prompt":[{"role":"user","content":[{"type":"text","text":"question"}]}],"tools":[{"type":"function","name":"lookup","inputSchema":{"type":"object"}}]});
  let input=BTreeMap::from([("Authorization".into(),"Bearer native-gateway".into()),("ai-language-model-id".into(),"fixture/model".into()),("ai-language-model-specification-version".into(),"3".into()),("ai-language-model-streaming".into(),"true".into())]);
  forward(&reqwest::Client::new(),&format!("{base}/language-model"),"POST",headers(&input,"POST","/language-model").unwrap(),"fixture-secret",Some(body.to_string()),&channel).await.unwrap();
  let request=worker.await.unwrap();assert!(request.starts_with("POST /v3/ai/language-model "));assert_eq!(request_header(&request,"authorization"),Some("Bearer fixture-secret"));assert!(!request.contains("native-gateway"));assert_eq!(request_header(&request,"ai-language-model-id"),Some("fixture/model"));assert_eq!(request_header(&request,"ai-gateway-protocol-version"),Some("0.0.1"));assert_eq!(serde_json::from_str::<Value>(request.split_once("\r\n\r\n").unwrap().1).unwrap(),body);
  let events=events.lock().unwrap();assert!(events[0]["headers"].get("set-cookie").is_none());let bytes:Vec<u8>=events.iter().filter_map(|event|event["data"].as_array()).flatten().map(|n|n.as_u64().unwrap() as u8).collect();assert_eq!(String::from_utf8(bytes).unwrap(),sse);assert_eq!(events.last().unwrap()["type"],"end");
 }
 #[tokio::test]async fn draft_probe_reads_v3_metadata_and_tests_v3_reply_without_saving(){
  let metadata=json!({"models":[{"id":"fixture/model","name":"Fixture","specification":{"specificationVersion":"v3","provider":"fixture","modelId":"fixture/model"},"modelType":"language"}]});
  let(base,worker)=serve(200,"application/json",&metadata.to_string()).await;let rows=probe_at(&reqwest::Client::new(),&base,"fixture-key","","models").await.unwrap();assert_eq!(rows[0]["id"],"fixture/model");let request=worker.await.unwrap();assert!(request.starts_with("GET /v3/ai/config "));assert_eq!(request_header(&request,"authorization"),Some("Bearer fixture-key"));
  let(base,worker)=serve(200,"application/json",&json!({"content":[{"type":"text","text":"OK"}],"finishReason":{"unified":"stop","raw":"stop"},"warnings":[]}).to_string()).await;assert_eq!(probe_at(&reqwest::Client::new(),&base,"fixture-key","fixture/model","test").await.unwrap()["ok"],true);let request=worker.await.unwrap();assert!(request.starts_with("POST /v3/ai/language-model "));assert_eq!(request_header(&request,"ai-language-model-streaming"),Some("false"));let value:Value=serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap();assert_eq!(value["prompt"][0]["content"][0]["text"],"Reply OK.");assert!(value.get("messages").is_none());
  let(base,worker)=serve(401,"application/json","{\"error\":\"fixture-key private upstream\"}").await;let error=probe_at(&reqwest::Client::new(),&base,"fixture-key","","models").await.unwrap_err();assert!(!error.message.contains("fixture-key"));assert!(!error.message.contains("private upstream"));worker.await.unwrap();
 }
 #[tokio::test]async fn rejects_nonofficial_drafts_and_invalid_success_payloads(){
  assert!(probe(&json!({"baseUrl":"http://127.0.0.1:1","apiKey":"fixture-key"}),"models").await.is_err());
  assert!(model_rows(&json!({"models":[{"id":"bad","name":"Bad","specification":{"specificationVersion":"v2"}}]})).is_err());
  let(base,worker)=serve(200,"application/json","{\"choices\":[]}").await;assert!(probe_at(&reqwest::Client::new(),&base,"fixture-key","fixture/model","test").await.is_err());worker.await.unwrap();
 }
}
