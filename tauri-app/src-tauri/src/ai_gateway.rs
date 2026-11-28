//! BoxPlayer host adapter around CC Switch's unchanged protocol converters.
//! Provider secrets are loaded from the existing native vault per request.
use crate::{accounts::Vault,commands::Backend,intelligence_http::StreamEvent,settings::AppError};
use crate::proxy::providers::{transform_codex_anthropic as anthropic,transform_gemini as gemini};
use futures_util::{Stream,StreamExt};
use serde_json::{json,Value};
use std::{collections::{BTreeMap,HashMap},pin::Pin,time::Duration};
use tauri::ipc::Channel;
use crate::proxy::providers::{transform_codex_responses_namespace as namespaces,transform_codex_responses_xai_sanitize as xai};
fn error(message:&str)->AppError{AppError::new("AI_GATEWAY",message,true)}
async fn collect_codex_response(response:reqwest::Response)->Result<Value,AppError>{
 let mut bytes=response.bytes_stream();let mut buffer=crate::proxy::sse::SseBuffer::new();let mut total=0usize;let mut terminal=None;
 while let Some(chunk)=bytes.next().await{let chunk=chunk.map_err(|_|error("Codex响应流中断"))?;total+=chunk.len();if total>32*1024*1024{return Err(error("Codex响应超过32MB"))}buffer.push_bytes(&chunk);
  while let Some(block)=buffer.next_block(){let data=block.lines().filter_map(|line|line.strip_prefix("data:").map(str::trim)).collect::<Vec<_>>().join("\n");if data.is_empty()||data=="[DONE]"{continue}let event:Value=serde_json::from_str(&data).map_err(|_|error("Codex响应事件无效"))?;
   match event["type"].as_str(){Some("response.completed")|Some("response.incomplete")=>terminal=Some(event["response"].clone()),Some("error")|Some("response.failed")=>return Err(error("Codex响应失败")),_=>{}}
  }
 }
 terminal.filter(|value|value["output"].is_array()).ok_or_else(||error("Codex响应提前结束"))
}
fn xai_compat(provider:&Value,request:&mut Value)->Result<Option<HashMap<String,namespaces::NamespacedName>>,AppError>{
 if provider["apiFormat"]!="openai_responses"||!url::Url::parse(provider["baseUrl"].as_str().unwrap_or("")).is_ok_and(|url|url.origin().ascii_serialization()=="https://api.x.ai"){return Ok(None)}
 let restore=namespaces::namespace_restore_map(request);
 namespaces::flatten_request_namespaces(request).map_err(|_|error("xAI工具名称转换失败"))?;
 xai::apply_xai_native_responses_request_compat(request,"boxplayer",None,&json!({}));Ok(Some(restore))
}
pub fn load_config(backend:&Backend)->Result<Value,AppError>{
 if crate::intelligence_store::value(&backend.library,"ai_config_present",None,false)?!=json!(true){return Ok(json!({}))}
 let vault=crate::vault::SystemVault::new(backend.library.path.parent().ok_or_else(||error("AI配置目录不可用"))?)?;
 serde_json::from_str(&vault.get("intelligence.ai-config.v1")?).map_err(|_|error("AI配置无法读取，原配置已保留"))
}
pub(crate) fn extract_provider_override(headers:&BTreeMap<String,String>)->Option<&str>{
 headers.iter().find_map(|(name,value)|{
  if name.eq_ignore_ascii_case("x-boxplayer-provider-id"){
   let trimmed=value.trim();
   if !trimmed.is_empty(){Some(trimmed)}else{None}
  }else{None}
 })
}
pub(crate) fn selected(config:&Value)->Result<Value,AppError>{selected_for(config,None)}
pub(crate) fn selected_for(config:&Value,override_id:Option<&str>)->Result<Value,AppError>{
 if let Some(raw)=override_id.map(str::trim).filter(|id|!id.is_empty()){
  if raw.len()>128||raw.chars().any(|ch|ch.is_control()){return Err(error("指定的 AI 供应商标识无效"))}
  if raw=="boxplayer-cloud"{return Err(error("内置模型使用原生账号通道"))}
  let id=raw.strip_prefix("cc-switch:").unwrap_or(raw);
  return config["cc-switch:providers"].as_array().and_then(|items|items.iter().find(|item|item["id"].as_str()==Some(id))).cloned().ok_or_else(||error("指定的 AI 供应商不存在或已移除"));
 }
 let settings=&config["settings"];let provider=settings["apiAIModelProvider"].as_str().filter(|id|!id.is_empty()).ok_or_else(||error("请先选择 AI 供应商"))?;
 if let Some(id)=provider.strip_prefix("cc-switch:"){return config["cc-switch:providers"].as_array().and_then(|items|items.iter().find(|item|item["id"].as_str()==Some(id))).cloned().ok_or_else(||error("AI供应商已移除，请重新选择"))}
 if provider=="boxplayer-cloud"{return Err(error("内置模型使用原生账号通道"))}
 let saved=&config[format!("provider:{provider}")];let text=|key:&str,saved_key:&str|settings[key].as_str().filter(|s|!s.is_empty()).or_else(||saved[saved_key].as_str()).unwrap_or("").to_string();
 let model=text("apiAIModelId","modelId");if model.is_empty(){return Err(error("请先选择 AI 模型"))}
 let mut base=text("apiAIBaseUrl","baseUrl");if base.is_empty(){base=match provider{"ai-gateway"=>"https://ai-gateway.vercel.sh/v3/ai","openai"=>"https://api.openai.com/v1","deepseek"=>"https://api.deepseek.com/v1","qwen"=>"https://dashscope.aliyuncs.com/compatible-mode/v1","zhipu"=>"https://open.bigmodel.cn/api/paas/v4","moonshot"=>"https://api.moonshot.cn/v1","siliconflow"=>"https://api.siliconflow.cn/v1","openrouter"=>"https://openrouter.ai/api/v1","ollama"=>"http://127.0.0.1:11434/v1",_=>return Err(error("请为此供应商配置 API 地址"))}.into()}
 Ok(json!({"id":format!("legacy:{provider}"),"baseUrl":base,"modelId":model,"apiKey":text("apiAIModelKey","apiKey"),"embeddingModelId":text("apiAIEmbeddingModelId","embeddingModelId"),"apiFormat":if provider=="ai-gateway"{"vercel_gateway"}else{"openai_chat"}}))
}
pub(crate) fn runtime_model(config:&Value)->Result<Option<Value>,AppError>{
 if config["settings"]["apiAIModelProvider"]=="boxplayer-cloud"{return Ok(Some(json!({"baseURL":"https://boxplayer-ai.local/v1","apiKey":"native-gateway","providerName":"boxplayer-cloud","modelId":config["settings"]["apiAIModelId"].as_str().filter(|id|!id.is_empty()).unwrap_or("deepseek/deepseek-v4-pro")})))}
 if config["settings"]["apiAIModelProvider"].as_str().unwrap_or("").is_empty(){return Ok(None)}
 let provider=selected(config)?;if provider["modelId"].as_str().unwrap_or("").is_empty(){return Ok(None)}
 Ok(Some(json!({"baseURL":"https://boxplayer-ai.local/v1","apiKey":"native-gateway","providerName":config["settings"]["apiAIModelProvider"],"modelId":provider["modelId"],"apiFormat":provider["apiFormat"]})))
}
fn endpoint(base:&str,path:&str)->Result<url::Url,AppError>{
 let base=base.trim_end_matches('/');let path=if base.ends_with("/v1")&&path.starts_with("/v1/"){&path[3..]}else{path};
 let url=url::Url::parse(&format!("{base}{path}")).map_err(|_|error("供应商 API 地址无效"))?;
 if !matches!(url.scheme(),"http"|"https")||!url.username().is_empty()||url.password().is_some(){return Err(error("供应商 API 地址无效"))}Ok(url)
}
/** Chat is BoxPlayer's public client contract; the canonical Responses envelope
 * carries tool calls separately so the original CC converters keep their strict
 * tool-history, reasoning and media behavior. */
fn chat_to_responses(chat:Value)->Result<Value,AppError>{
 let mut result=chat.clone();let mut input=Vec::new();let mut instructions=Vec::new();
 for message in chat["messages"].as_array().ok_or_else(||error("AI消息格式无效"))?{
  let role=message["role"].as_str().unwrap_or("user");
  if matches!(role,"system"|"developer"){if let Some(text)=message["content"].as_str(){instructions.push(text.to_string())}else if let Some(parts)=message["content"].as_array(){for part in parts{if let Some(text)=part["text"].as_str(){instructions.push(text.into())}}}continue}
  if role=="tool"{input.push(json!({"type":"function_call_output","call_id":message["tool_call_id"],"output":message["content"]}));continue}
  let content=if let Some(text)=message["content"].as_str(){json!(text)}else if let Some(parts)=message["content"].as_array(){json!(parts.iter().map(|part|match part["type"].as_str(){Some("text")=>json!({"type":if role=="assistant"{"output_text"}else{"input_text"},"text":part["text"]}),Some("image_url")=>json!({"type":"input_image","image_url":part["image_url"]["url"],"detail":part["image_url"]["detail"]}),_=>part.clone()}).collect::<Vec<_>>())}else{Value::Null};
  if !content.is_null(){input.push(json!({"role":role,"content":content}))}
  if let Some(calls)=message["tool_calls"].as_array(){for call in calls{input.push(json!({"type":"function_call","call_id":call["id"],"name":call["function"]["name"],"arguments":call["function"]["arguments"]}))}}
 }
 result.as_object_mut().ok_or_else(||error("AI请求无效"))?.remove("messages");result["input"]=json!(input);
 if !instructions.is_empty(){result["instructions"]=json!(instructions.join("\n\n"))}
 if let Some(max)=chat.get("max_completion_tokens").or_else(||chat.get("max_tokens")){result["max_output_tokens"]=max.clone();}
 result.as_object_mut().unwrap().remove("max_tokens");result.as_object_mut().unwrap().remove("max_completion_tokens");
 if let Some(tools)=chat["tools"].as_array(){result["tools"]=json!(tools.iter().map(|tool|if tool["type"]=="function"{let mut function=tool["function"].clone();function["type"]=json!("function");function}else{tool.clone()}).collect::<Vec<_>>())}
 if chat["tool_choice"]["type"]=="function"{result["tool_choice"]=json!({"type":"function","name":chat["tool_choice"]["function"]["name"]})}
 Ok(result)
}
fn responses_to_chat(response:Value)->Result<Value,AppError>{
 if response["status"]=="failed"||response.get("error").is_some_and(|v|!v.is_null()){return Err(error("AI供应商返回失败响应"))}
 let mut content=String::new();let mut calls=Vec::new();let mut reasoning=String::new();
 for item in response["output"].as_array().ok_or_else(||error("AI响应缺少输出"))?{
  match item["type"].as_str(){Some("message")=>{if let Some(parts)=item["content"].as_array(){for part in parts{if let Some(text)=part["text"].as_str(){content.push_str(text)}}}},Some("function_call")=>calls.push(json!({"id":item["call_id"],"type":"function","function":{"name":item["name"],"arguments":item["arguments"]}})),Some("reasoning")=>{if let Some(parts)=item["summary"].as_array(){for part in parts{if let Some(text)=part["text"].as_str(){reasoning.push_str(text)}}}},_=>{}}
 }
 let mut message=json!({"role":"assistant","content":content});if !calls.is_empty(){message["tool_calls"]=json!(calls)}if !reasoning.is_empty(){message["reasoning_content"]=json!(reasoning)}
 Ok(json!({"id":response["id"],"object":"chat.completion","model":response["model"],"choices":[{"index":0,"message":message,"finish_reason":if !calls.is_empty(){"tool_calls"}else if response["status"]=="incomplete"{"length"}else{"stop"}}],"usage":{"prompt_tokens":response["usage"]["input_tokens"],"completion_tokens":response["usage"]["output_tokens"],"total_tokens":response["usage"]["total_tokens"]}}))
}
type ByteStream=Pin<Box<dyn Stream<Item=Result<bytes::Bytes,std::io::Error>>+Send>>;
#[derive(Default)]struct ChatEvents{tools:HashMap<String,usize>,model:String,id:String,finished:bool}
impl ChatEvents{
 fn event(&mut self,event:Value)->Result<Option<Value>,AppError>{
  let mut delta=json!({});let mut finish=Value::Null;let mut usage=Value::Null;
  match event["type"].as_str(){
   Some("response.created")=>{self.id=event["response"]["id"].as_str().unwrap_or("gateway").into();self.model=event["response"]["model"].as_str().unwrap_or("").into();delta["role"]=json!("assistant")},
   Some("response.output_text.delta")=>delta["content"]=event["delta"].clone(),
   Some("response.reasoning_summary_text.delta")|Some("response.reasoning_text.delta")=>delta["reasoning_content"]=event["delta"].clone(),
   Some("response.output_item.added") if event["item"]["type"]=="function_call"=>{let item=&event["item"];let index=self.tools.len();self.tools.insert(item["id"].as_str().unwrap_or("").into(),index);delta["tool_calls"]=json!([{"index":index,"id":item["call_id"],"type":"function","function":{"name":item["name"],"arguments":""}}])},
   Some("response.function_call_arguments.delta")=>{let id=event["item_id"].as_str().unwrap_or("");let index=*self.tools.get(id).ok_or_else(||error("AI工具参数缺少对应调用"))?;delta["tool_calls"]=json!([{"index":index,"function":{"arguments":event["delta"]}}])},
   Some("response.completed")|Some("response.incomplete")=>{self.finished=true;finish=json!(if !self.tools.is_empty(){"tool_calls"}else if event["type"]=="response.incomplete"{"length"}else{"stop"});let data=&event["response"]["usage"];usage=json!({"prompt_tokens":data["input_tokens"],"completion_tokens":data["output_tokens"],"total_tokens":data["total_tokens"]})},
   Some("error")|Some("response.failed")=>return Err(error("AI响应流失败")),_=>return Ok(None)
  }
  let mut result=json!({"id":self.id,"model":self.model,"object":"chat.completion.chunk","choices":[{"index":0,"delta":delta,"finish_reason":finish}]});if !usage.is_null(){result["usage"]=usage}Ok(Some(result))
 }
}
pub async fn fetch_request(backend:&Backend,path:&str,method:&str,body:Option<String>,headers:&BTreeMap<String,String>,on_event:&Channel<StreamEvent>)->Result<(),AppError>{
 let override_id=extract_provider_override(headers);
 if path.starts_with("/gateway/"){return crate::ai_vercel::fetch_with_override(backend,path,method,headers,body,override_id,on_event).await}
 fetch_with_override(backend,path,body,override_id,on_event).await
}
#[allow(dead_code)]
pub async fn fetch(backend:&Backend,path:&str,body:Option<String>,on_event:&Channel<StreamEvent>)->Result<(),AppError>{
 fetch_with_override(backend,path,body,None,on_event).await
}
pub async fn fetch_with_override(backend:&Backend,path:&str,body:Option<String>,override_id:Option<&str>,on_event:&Channel<StreamEvent>)->Result<(),AppError>{
 let mut config=load_config(backend)?;
 let use_cloud=match override_id{Some("boxplayer-cloud")=>true,Some(_)=>false,None=>config["settings"]["apiAIModelProvider"]=="boxplayer-cloud"};
 if use_cloud{return crate::ai_cloud::fetch(backend,&config,path,body,on_event).await}
 let mut provider=selected_for(&config,override_id)?;let mut body=body;
 if provider["providerType"]=="codex_oauth"&&path.ends_with("/embeddings"){return Err(error("Codex不提供Embedding，请选择兼容供应商"))}
 let copilot=provider["providerType"]=="github_copilot";
 if copilot{if path.ends_with("/embeddings"){return Err(error("Copilot不提供Embedding，请选择兼容供应商"))}if let Some(raw)=body.as_ref(){let request:Value=serde_json::from_str(raw).map_err(|_|error("AI请求格式无效"))?;if let Some(model)=request["model"].as_str().filter(|id|!id.is_empty()){provider["modelId"]=json!(model)}}}
 let (provider,cancel)=backend.ai_auth.authorize(&provider).await?;
 if copilot{let mut request:Value=serde_json::from_str(body.as_deref().unwrap_or("{}")).map_err(|_|error("AI请求格式无效"))?;request["model"]=provider["modelId"].clone();body=Some(request.to_string());}
 let id=provider["id"].clone();if let Some(items)=config["cc-switch:providers"].as_array_mut(){if let Some(item)=items.iter_mut().find(|item|item["id"]==id){*item=provider;}}
 if let Some(cancel)=cancel{tokio::select!{_=cancel.cancelled()=>Err(error("供应商授权账号已移除")),result=fetch_config_for(&config,path,body,override_id,on_event)=>result}}else{fetch_config_for(&config,path,body,override_id,on_event).await}
}
async fn fetch_config(config:&Value,path:&str,body:Option<String>,on_event:&Channel<StreamEvent>)->Result<(),AppError>{
 fetch_config_for(config,path,body,None,on_event).await
}
async fn fetch_config_for(config:&Value,path:&str,body:Option<String>,override_id:Option<&str>,on_event:&Channel<StreamEvent>)->Result<(),AppError>{
 let provider=selected_for(config,override_id)?;
 let format=provider["apiFormat"].as_str().unwrap_or("openai_chat");let base=provider["baseUrl"].as_str().ok_or_else(||error("供应商缺少 API 地址"))?;
 let mut request:Value=serde_json::from_str(body.as_deref().unwrap_or("{}")).map_err(|_|error("AI请求格式无效"))?;
 let (chat,responses,embedding)=(path.ends_with("/chat/completions"),path.ends_with("/responses"),path.ends_with("/embeddings"));
 if !chat&&!responses&&!embedding{return Err(error("AI Gateway 不支持该入口"))}
 let stream=request["stream"]==json!(true);let model=request["model"].as_str().filter(|id|!id.is_empty()).unwrap_or(provider["modelId"].as_str().unwrap_or("")).to_string();request["model"]=json!(model);
 let client=reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(180)).build().map_err(|_|error("无法创建 AI 连接"))?;
 let canonical=if chat{chat_to_responses(request.clone())?}else{request.clone()};
 let mut upstream=request;
 let endpoint_path=if embedding{if format!="openai_chat"&&format!="openai_responses"{return Err(error("该 API 格式不支持 Embedding，请选择兼容供应商"))}"/v1/embeddings".to_string()}else{match format{
  "openai_chat"=>{if responses{upstream=crate::proxy::providers::transform_codex_chat::responses_to_chat_completions(canonical.clone()).map_err(|_|error("Chat协议转换失败"))?;}"/v1/chat/completions".into()},
  "openai_responses"=>{upstream=canonical.clone();"/v1/responses".into()},
  "anthropic"=>{upstream=anthropic::responses_request_to_anthropic(canonical.clone(),8192).map_err(|_|error("Anthropic协议转换失败"))?;"/v1/messages".into()},
  "gemini_native"=>{let messages=anthropic::responses_request_to_anthropic(canonical.clone(),8192).map_err(|_|error("Gemini消息转换失败"))?;upstream=gemini::anthropic_to_gemini(messages).map_err(|_|error("Gemini协议转换失败"))?;format!("/v1beta/models/{}:{}{}",url::form_urlencoded::byte_serialize(model.as_bytes()).collect::<String>(),if stream{"streamGenerateContent"}else{"generateContent"},if stream{"?alt=sse"}else{""})},_=>return Err(error("供应商 API 格式无效"))}};
 let xai_restore=if embedding{None}else{xai_compat(&provider,&mut upstream)?};
 let codex=provider["codexNativeIdentity"]==true;if codex{upstream=crate::proxy::codex_request_compat::apply(upstream);}
 let endpoint_path=if provider["copilotNativeIdentity"]==true{provider["copilotEndpoint"].as_str().filter(|path|matches!(*path,"/chat/completions"|"/v1/chat/completions"|"/responses"|"/v1/responses")).ok_or_else(||error("Copilot模型端点无效"))?}else{&endpoint_path};
 let endpoint_path=if codex{"/responses"}else{endpoint_path};
 let url=endpoint(base,endpoint_path)?;let key=provider["apiKey"].as_str().unwrap_or("");
 let mut send=client.post(url).json(&upstream);
 if provider["copilotNativeIdentity"]==true{for(name,value)in crate::proxy::providers::copilot_auth::build_copilot_request_headers(key).map_err(|_|error("Copilot请求身份无效"))?{send=send.header(name,value)}}else if !key.is_empty(){send=if format=="anthropic"{send.header("x-api-key",key).header("anthropic-version","2023-06-01")}else if format=="gemini_native"{send.header("x-goog-api-key",key)}else{send.bearer_auth(key)}}
 if codex{use crate::proxy::providers::codex_oauth_auth::{CODEX_OAUTH_CLIENT_VERSION,CODEX_OAUTH_ORIGINATOR};send=send.header("chatgpt-account-id",provider["codexWorkspace"].as_str().ok_or_else(||error("Codex workspace无效"))?).header("originator",CODEX_OAUTH_ORIGINATOR).header("version",CODEX_OAUTH_CLIENT_VERSION).header("accept","text/event-stream");}
 let response=send.send().await.map_err(|_|error("AI Gateway 连接失败或超时"))?;
 let status=response.status().as_u16();let success=response.status().is_success();
 let passthrough=embedding||(chat&&format=="openai_chat")||(responses&&format=="openai_responses"&&xai_restore.is_none());
 let headers=BTreeMap::from([("content-type".into(),if stream{"text/event-stream"}else{"application/json"}.into())]);
 on_event.send(StreamEvent::Head{status,headers}).map_err(|_|error("AI窗口已关闭"))?;
 if success&&codex&&!stream{let value=collect_codex_response(response).await?;let output=if chat{responses_to_chat(value)?}else{value};on_event.send(StreamEvent::Chunk{data:serde_json::to_vec(&output).map_err(|_|error("Codex响应转换失败"))?}).map_err(|_|error("AI窗口已关闭"))?;on_event.send(StreamEvent::End).map_err(|_|error("AI窗口已关闭"))?;return Ok(())}
 if !success||passthrough{
  let mut bytes=response.bytes_stream();let mut total=0usize;while let Some(chunk)=bytes.next().await{let chunk=chunk.map_err(|_|error("AI响应中断"))?;total+=chunk.len();if total>32*1024*1024{return Err(error("AI响应超过32MB"))}for data in chunk.chunks(65536){on_event.send(StreamEvent::Chunk{data:data.to_vec()}).map_err(|_|error("AI窗口已关闭"))?;}}
 }else if stream{
  let bytes=response.bytes_stream().map(|result|result.map_err(std::io::Error::other));
  let mut canonical_stream:ByteStream=match format{
   "anthropic"=>Box::pin(crate::proxy::providers::streaming_codex_anthropic::create_responses_sse_stream_from_anthropic(bytes)),
   "gemini_native"=>{let anthropic=crate::proxy::providers::streaming_gemini::create_anthropic_sse_stream_from_gemini(bytes,None,None,None,None);Box::pin(crate::proxy::providers::streaming_codex_anthropic::create_responses_sse_stream_from_anthropic(anthropic))},
   "openai_chat"=>return Err(error("Responses入口尚不能使用Chat格式流")),
   _=>if let Some(restore)=xai_restore{Box::pin(xai::create_xai_native_responses_sse_stream(bytes,restore))}else{Box::pin(bytes)}
  };
  let mut buffer=crate::proxy::sse::SseBuffer::new();let mut state=ChatEvents::default();let mut total=0usize;
  while let Some(chunk)=canonical_stream.next().await{let chunk=chunk.map_err(|_|error("AI协议响应流中断"))?;total+=chunk.len();if total>32*1024*1024{return Err(error("AI响应超过32MB"))}
   if !chat{on_event.send(StreamEvent::Chunk{data:chunk.to_vec()}).map_err(|_|error("AI窗口已关闭"))?;continue}
   // CC Switch's SSE parser retains fragmented UTF-8 and CR/LF boundaries.
   buffer.push_bytes(&chunk);while let Some(block)=buffer.next_block(){let data=block.lines().filter_map(|line|line.strip_prefix("data:").map(str::trim)).collect::<Vec<_>>().join("\n");if data.is_empty()||data=="[DONE]"{continue}let event:Value=serde_json::from_str(&data).map_err(|_|error("AI响应事件无效"))?;if let Some(event)=state.event(event)?{let data=format!("data: {}\n\n",event).into_bytes();on_event.send(StreamEvent::Chunk{data}).map_err(|_|error("AI窗口已关闭"))?;}}
  }
  if chat{if !state.finished{return Err(error("AI响应提前结束"))}on_event.send(StreamEvent::Chunk{data:b"data: [DONE]\n\n".to_vec()}).map_err(|_|error("AI窗口已关闭"))?;}
 }else{
  let bytes=response.bytes().await.map_err(|_|error("AI响应读取失败"))?;if bytes.len()>32*1024*1024{return Err(error("AI响应超过32MB"))}let value:Value=serde_json::from_slice(&bytes).map_err(|_|error("AI响应不是有效JSON"))?;
  let canonical=match format{"anthropic"=>anthropic::anthropic_response_to_responses(value).map_err(|_|error("Anthropic响应转换失败"))?,"gemini_native"=>{let value=gemini::gemini_to_anthropic(value).map_err(|_|error("Gemini响应转换失败"))?;anthropic::anthropic_response_to_responses(value).map_err(|_|error("Gemini响应转换失败"))?},"openai_chat"=>crate::proxy::providers::transform_codex_chat::chat_completion_to_response(value).map_err(|_|error("Chat响应转换失败"))?,_=>value};
  let mut canonical=canonical;if let Some(restore)=xai_restore{xai::normalize_xai_function_call_integer_arguments(&mut canonical);namespaces::restore_response_namespaces(&mut canonical,&restore);}
  let output=if chat{responses_to_chat(canonical)?}else{canonical};on_event.send(StreamEvent::Chunk{data:serde_json::to_vec(&output).map_err(|_|error("AI响应转换失败"))?}).map_err(|_|error("AI窗口已关闭"))?;
 }
 on_event.send(StreamEvent::End).map_err(|_|error("AI窗口已关闭"))?;Ok(())
}

/// Same gateway for the native acquisition process. It does not need a WebView.
pub async fn native_response(backend:&Backend,path:&str,method:&str,body:Option<String>,headers:&BTreeMap<String,String>)->Result<Value,AppError>{
 let events=std::sync::Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));let output=events.clone();
 let channel=Channel::new(move|body|{if let tauri::ipc::InvokeResponseBody::Json(body)=body{let value:Value=serde_json::from_str(&body)?;output.lock().unwrap().push(value)}Ok(())});
 fetch_request(backend,path,method,body,headers,&channel).await?;
 let events=events.lock().unwrap();let head=events.iter().find(|event|event["type"]=="head").ok_or_else(||error("AI网关缺少响应头"))?;
 let mut bytes=Vec::new();for event in events.iter().filter(|event|event["type"]=="chunk"){if let Some(data)=event["data"].as_array(){bytes.extend(data.iter().filter_map(|byte|byte.as_u64().map(|byte|byte as u8)));if bytes.len()>900_000{return Err(error("后台AI响应过大"))}}}
 Ok(json!({"status":head["status"],"headers":head["headers"],"body":String::from_utf8(bytes).map_err(|_|error("AI响应编码无效"))?}))
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn runtime_models_resolve_legacy_and_builtin_settings_without_exporting_keys(){
  let config=json!({"settings":{"apiAIModelProvider":"deepseek","apiAIModelId":"legacy-model","apiAIModelKey":"synthetic-private-key"}});let provider=selected(&config).unwrap();assert_eq!(provider["baseUrl"],"https://api.deepseek.com/v1");let runtime=runtime_model(&config).unwrap().unwrap();assert_eq!(runtime["baseURL"],"https://boxplayer-ai.local/v1");assert!(!runtime.to_string().contains("synthetic-private-key"));assert_eq!(runtime["modelId"],"legacy-model");
  let cloud=runtime_model(&json!({"settings":{"apiAIModelProvider":"boxplayer-cloud"}})).unwrap().unwrap();assert_eq!(cloud["modelId"],"deepseek/deepseek-v4-pro");assert_eq!(cloud["apiKey"],"native-gateway");
  assert!(runtime_model(&json!({})).unwrap().is_none());assert!(runtime_model(&json!({"settings":{"apiAIModelProvider":"cc-switch:removed"}})).is_err());
  let local=selected(&json!({"settings":{"apiAIModelProvider":"ollama","apiAIModelId":"local"}})).unwrap();assert_eq!(local["baseUrl"],"http://127.0.0.1:11434/v1");assert_eq!(local["apiKey"],"");
 }
 #[test]fn xai_compatibility_is_origin_gated_and_preserves_namespaced_tools(){
  let request=json!({"model":"grok-4.5","prompt_cache_retention":"24h","tools":[{"type":"namespace","name":"files","tools":[{"type":"function","name":"read","parameters":{"type":"object","properties":{}}}]}],"input":[{"role":"user","content":"fixture"}]});
  for base in ["https://other.invalid/v1","https://api.x.ai.attacker.invalid/v1","http://api.x.ai/v1"]{let mut copy=request.clone();assert!(xai_compat(&json!({"baseUrl":base,"apiFormat":"openai_responses"}),&mut copy).unwrap().is_none());assert_eq!(copy,request);}
  let mut copy=request;let restore=xai_compat(&json!({"baseUrl":"https://api.x.ai/v1","apiFormat":"openai_responses"}),&mut copy).unwrap().unwrap();
  assert!(copy.get("prompt_cache_retention").is_none());assert_eq!(copy["tools"][0]["type"],"function");assert_eq!(restore.len(),1);
  let mut response=json!({"output":[{"type":"function_call","name":copy["tools"][0]["name"],"arguments":"{}"}]});namespaces::restore_response_namespaces(&mut response,&restore);assert_eq!(response["output"][0]["name"],"read");assert_eq!(response["output"][0]["namespace"],"files");
 }
 use std::sync::{Arc,Mutex};use tokio::io::{AsyncReadExt,AsyncWriteExt};
 async fn server(content:&str,kind:&str)->(String,tokio::task::JoinHandle<String>){
  let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());let content=content.to_string();let kind=kind.to_string();
  let handle=tokio::spawn(async move{let(mut socket,_)=listener.accept().await.unwrap();let mut data=Vec::new();loop{let mut chunk=[0u8;4096];let size=socket.read(&mut chunk).await.unwrap();if size==0{break}data.extend_from_slice(&chunk[..size]);if let Some(end)=data.windows(4).position(|part|part==b"\r\n\r\n"){let headers=String::from_utf8_lossy(&data[..end]);let length=headers.lines().find_map(|line|line.to_ascii_lowercase().strip_prefix("content-length:").map(|value|value.trim().parse::<usize>().unwrap())).unwrap_or(0);if data.len()>=end+4+length{break}}}
   let response=format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{content}",content.len());for bytes in response.as_bytes().chunks(7){socket.write_all(bytes).await.unwrap();}String::from_utf8(data).unwrap()
  });(origin,handle)
 }
 fn config(base:&str,format:&str)->Value{json!({"settings":{"apiAIModelProvider":"cc-switch:fixture"},"cc-switch:providers":[{"id":"fixture","baseUrl":base,"apiKey":"fixture-key","modelId":"fixture-model","apiFormat":format}]})}
 fn channel()->(Channel<StreamEvent>,Arc<Mutex<Vec<Value>>>){let events=Arc::new(Mutex::new(Vec::new()));let output=events.clone();(Channel::new(move|body|{if let tauri::ipc::InvokeResponseBody::Json(body)=body{output.lock().unwrap().push(serde_json::from_str(&body)?)}Ok(())}),events)}
 fn body(events:&[Value])->String{String::from_utf8(events.iter().filter(|event|event["type"]=="chunk").flat_map(|event|event["data"].as_array().unwrap().iter().map(|byte|byte.as_u64().unwrap() as u8)).collect()).unwrap()}
 #[tokio::test]async fn codex_backend_contract_converts_required_sse_back_to_nonstream_chat(){
  let payload=json!({"type":"response.completed","response":{"id":"resp_fixture","model":"fixture-model","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"fixture answer"}]},{"type":"function_call","call_id":"call_fixture","name":"lookup","arguments":"{\"q\":\"fixture\"}"}],"usage":{"input_tokens":2,"output_tokens":3}}});
  let sse=format!("event: response.completed\r\ndata: {payload}\r\n\r\ndata: [DONE]\r\n\r\n");
  let(base,server)=server(&sse,"text/event-stream").await;let mut config=config(&format!("{base}/backend-api/codex"),"openai_responses");config["cc-switch:providers"][0]["codexNativeIdentity"]=json!(true);config["cc-switch:providers"][0]["codexWorkspace"]=json!("workspace-fixture");let(channel,events)=channel();
  fetch_config(&config,"/v1/chat/completions",Some(json!({"stream":false,"temperature":0.7,"max_tokens":16,"messages":[{"role":"user","content":"fixture"}],"tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object","properties":{"q":{"type":"string"}}}}}]}).to_string()),&channel).await.unwrap();
  let request=server.await.unwrap();assert!(request.starts_with("POST /backend-api/codex/responses "));let headers=request.to_ascii_lowercase();for header in ["chatgpt-account-id: workspace-fixture","originator: codex_cli_rs","version:","authorization: bearer fixture-key"]{assert!(headers.contains(header),"missing {header}")}
  let upstream:Value=serde_json::from_str(request.split("\r\n\r\n").nth(1).unwrap()).unwrap();assert_eq!(upstream["stream"],true);assert_eq!(upstream["store"],false);assert!(upstream.get("temperature").is_none());assert!(upstream.get("max_output_tokens").is_none());assert_eq!(upstream["include"][0],"reasoning.encrypted_content");assert_eq!(upstream["tools"][0]["name"],"lookup");
  let output:Value=serde_json::from_str(&body(&events.lock().unwrap())).unwrap();assert_eq!(output["choices"][0]["message"]["content"],"fixture answer");assert_eq!(output["choices"][0]["message"]["tool_calls"][0]["function"]["name"],"lookup");assert_eq!(events.lock().unwrap()[0]["headers"]["content-type"],"application/json");
 }
 #[tokio::test]async fn codex_backend_refuses_a_truncated_sse_response(){let(base,server)=server("data: {\"type\":\"response.created\"}\n\n","text/event-stream").await;let response=reqwest::Client::new().post(base).send().await.unwrap();assert!(collect_codex_response(response).await.is_err());server.await.unwrap();}
 #[tokio::test]async fn copilot_uses_resolved_transport_path_and_original_request_identity(){
  let payload=json!({"id":"resp_fixture","model":"fixture-model","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}],"usage":{"input_tokens":1,"output_tokens":1}});
  let(base,server)=server(&payload.to_string(),"application/json").await;let mut config=config(&base,"openai_responses");config["cc-switch:providers"][0]["copilotNativeIdentity"]=json!(true);config["cc-switch:providers"][0]["copilotEndpoint"]=json!("/responses");let(channel,events)=channel();
  fetch_config(&config,"/v1/chat/completions",Some(json!({"messages":[{"role":"user","content":"fixture"}]}).to_string()),&channel).await.unwrap();
  let request=server.await.unwrap();assert!(request.starts_with("POST /responses "));let headers=request.to_ascii_lowercase();for header in ["editor-version:","editor-plugin-version:","copilot-integration-id:","x-request-id:","x-initiator: user","authorization: bearer fixture-key"]{assert!(headers.contains(header),"missing {header}")}
  let value:Value=serde_json::from_str(&body(&events.lock().unwrap())).unwrap();assert_eq!(value["choices"][0]["message"]["content"],"OK");
 }
 #[tokio::test]async fn native_anthropic_gateway_preserves_tools_and_injects_native_key(){
  let payload=json!({"id":"msg_fixture","type":"message","role":"assistant","model":"fixture-model","content":[{"type":"text","text":"回答"},{"type":"tool_use","id":"call_fixture","name":"lookup","input":{"q":"fixture"}}],"stop_reason":"tool_use","usage":{"input_tokens":12,"output_tokens":6}});
  let(base,server)=server(&payload.to_string(),"application/json").await;let(channel,events)=channel();
  fetch_config(&config(&base,"anthropic"),"/v1/chat/completions",Some(json!({"model":"fixture-model","messages":[{"role":"system","content":"fixture system"},{"role":"user","content":"question"}],"tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object","properties":{"q":{"type":"string"}}}}}]}).to_string()),&channel).await.unwrap();
  let request=server.await.unwrap();assert!(request.starts_with("POST /v1/messages "));assert!(request.to_ascii_lowercase().contains("x-api-key: fixture-key"));let request:Value=serde_json::from_str(request.split("\r\n\r\n").nth(1).unwrap()).unwrap();assert_eq!(request["tools"][0]["name"],"lookup");assert_eq!(request["messages"][0]["role"],"user");
  let result:Value=serde_json::from_str(&body(&events.lock().unwrap())).unwrap();assert_eq!(result["choices"][0]["message"]["content"],"回答");assert_eq!(result["choices"][0]["message"]["tool_calls"][0]["function"]["name"],"lookup");assert_eq!(result["choices"][0]["finish_reason"],"tool_calls");
 }
 #[tokio::test]async fn responses_stream_handles_fragmented_unicode_and_requires_completion(){
  let sse="event: response.created\r\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_fixture\",\"model\":\"fixture\"}}\r\n\r\nevent: response.output_text.delta\r\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"中文✓\"}\r\n\r\nevent: response.completed\r\ndata: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":2,\"output_tokens\":3,\"total_tokens\":5}}}\r\n\r\n";
  let(base,server)=server(sse,"text/event-stream").await;let(channel,events)=channel();fetch_config(&config(&base,"openai_responses"),"/v1/chat/completions",Some(json!({"stream":true,"messages":[{"role":"user","content":"question"}]}).to_string()),&channel).await.unwrap();let request=server.await.unwrap();assert!(request.starts_with("POST /v1/responses "));assert!(request.to_ascii_lowercase().contains("authorization: bearer fixture-key"));let output=body(&events.lock().unwrap());assert!(output.contains("中文✓"));assert!(output.contains("[DONE]"));assert_eq!(events.lock().unwrap().last().unwrap()["type"],"end");
 }
 #[test]fn refuses_removed_providers_bad_endpoints_and_orphan_tool_events(){assert!(selected(&json!({})).is_err());assert!(endpoint("file:///tmp","/v1/messages").is_err());assert!(endpoint("https://user:key@example.com","/v1/messages").is_err());assert_eq!(endpoint("https://fixture.invalid/v1","/v1/messages").unwrap().path(),"/v1/messages");let mut events=ChatEvents::default();assert!(events.event(json!({"type":"response.function_call_arguments.delta","item_id":"missing","delta":"{}"})).is_err());assert!(responses_to_chat(json!({"status":"failed","output":[]})).is_err());}
 #[test]fn provider_override_header_is_case_insensitive_and_rejects_unregistered_ids(){
  let headers=BTreeMap::from([("X-BoxPlayer-Provider-Id".into(),"  cc-switch:fast-id  ".into())]);
  assert_eq!(extract_provider_override(&headers),Some("cc-switch:fast-id"));
  assert_eq!(extract_provider_override(&BTreeMap::from([("x-boxplayer-provider-id".into(),"   ".into())])),None);
  let multi=json!({
   "settings":{"apiAIModelProvider":"cc-switch:default-id"},
   "cc-switch:providers":[
    {"id":"default-id","baseUrl":"https://default.invalid/v1","apiKey":"default-secret","modelId":"default-m","apiFormat":"openai_chat"},
    {"id":"fast-id","baseUrl":"https://fast.invalid/v1","apiKey":"fast-secret","modelId":"fast-m","apiFormat":"openai_chat"}
   ]
  });
  assert_eq!(selected_for(&multi,None).unwrap()["id"],"default-id");
  assert_eq!(selected_for(&multi,Some("fast-id")).unwrap()["apiKey"],"fast-secret");
  assert_eq!(selected_for(&multi,Some("cc-switch:fast-id")).unwrap()["modelId"],"fast-m");
  assert!(selected_for(&multi,Some("unknown-id")).is_err());
  assert!(selected_for(&multi,Some("https://attacker.invalid/v1")).is_err());
  assert!(selected_for(&multi,Some("fast-id\r\nEvil: 1")).is_err());
 }
 #[tokio::test]async fn provider_override_routes_to_alternate_saved_byok_without_changing_global_default(){
  let ok_reply=json!({"choices":[{"message":{"role":"assistant","content":"FAST_OK"}}]}).to_string();
  let(fast_base,fast_server)=server(&ok_reply,"application/json").await;
  let multi=json!({
   "settings":{"apiAIModelProvider":"cc-switch:default-id"},
   "cc-switch:providers":[
    {"id":"default-id","baseUrl":"http://127.0.0.1:1","apiKey":"default-key","modelId":"strong-model","apiFormat":"openai_chat"},
    {"id":"fast-id","baseUrl":fast_base,"apiKey":"fast-key-only","modelId":"fast-model","apiFormat":"openai_chat"}
   ]
  });
  let(channel,events)=channel();
  fetch_config_for(&multi,"/v1/chat/completions",Some(json!({"stream":false,"messages":[{"role":"user","content":"ping"}]}).to_string()),Some("fast-id"),&channel).await.unwrap();
  let req=fast_server.await.unwrap();
  assert!(req.to_ascii_lowercase().contains("authorization: bearer fast-key-only"));
  assert!(!req.contains("default-key"));
  let upstream:Value=serde_json::from_str(req.split("\r\n\r\n").nth(1).unwrap()).unwrap();
  assert_eq!(upstream["model"],"fast-model");
  let output:Value=serde_json::from_str(&body(&events.lock().unwrap())).unwrap();
  assert_eq!(output["choices"][0]["message"]["content"],"FAST_OK");
 }
}

pub(crate) async fn probe(provider:Value,operation:&str)->Result<Value,AppError>{
 let base=provider["baseUrl"].as_str().ok_or_else(||error("请填写 API 地址"))?;
 let parsed=url::Url::parse(base).map_err(|_|error("API 地址无效"))?;
 if !matches!(parsed.scheme(),"http"|"https")||!parsed.username().is_empty()||parsed.password().is_some()||parsed.query().is_some()||parsed.fragment().is_some(){return Err(error("API 地址无效"))}
 if provider["providerType"].as_str().is_some_and(|kind|!kind.is_empty()){return Err(error("请先完成供应商账号授权"))}
 if provider["apiFormat"]=="vercel_gateway"{return crate::ai_vercel::probe(&provider,operation).await}
 if operation=="models"{
  let format=match provider["apiFormat"].as_str(){Some("gemini_native")=>"google-generative-ai",Some("anthropic")=>"anthropic-messages",_=>"openai"};
  let result=crate::proxy::model_fetch::fetch_models(base,provider["apiKey"].as_str().unwrap_or(""),false,None,None,Some(format),Some(&std::collections::BTreeMap::from([("User-Agent".into(),"BoxPlayer".into())]))).await.map_err(|message|{
   // Keep provider body, header values and request URLs out of public errors.
   if message.contains("401")||message.contains("403"){error("供应商鉴权失败，请检查 Key 或账号权限")}else if message.contains("404")||message.contains("405"){error("供应商不提供模型列表，可手动填写模型 ID")}else{error("无法获取模型列表，请检查 API 地址和网络")}
  })?;
  if result.is_empty(){return Err(error("供应商返回空模型列表，可手动填写模型 ID"))}
  if result.len()>10000{return Err(error("供应商模型列表超过数量限制"))}
  return serde_json::to_value(result).map_err(|_|error("模型列表无效"))
 }
 if operation!="test"{return Err(error("供应商检查操作无效"))}
 let model=provider["modelId"].as_str().filter(|s|!s.trim().is_empty()).ok_or_else(||error("请填写或选择模型 ID"))?;
 let model=model.to_string();let mut provider=provider;provider["id"]=json!("probe");
 let config=json!({"settings":{"apiAIModelProvider":"cc-switch:probe"},"cc-switch:providers":[provider]});
 let status=std::sync::Arc::new(std::sync::Mutex::new(None));let output=status.clone();let content=std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));let received=content.clone();
 let channel=Channel::new(move|body|{if let tauri::ipc::InvokeResponseBody::Json(body)=body{let event:Value=serde_json::from_str(&body)?;if event["type"]=="head"{*output.lock().unwrap()=event["status"].as_u64()}else if event["type"]=="chunk"{if let Some(bytes)=event["data"].as_array(){received.lock().unwrap().extend(bytes.iter().filter_map(|byte|byte.as_u64().map(|byte|byte as u8)))}}}Ok(())});
 let started=std::time::Instant::now();
 fetch_config(&config,"/v1/chat/completions",Some(json!({"model":model,"messages":[{"role":"user","content":"Reply OK."}],"max_tokens":16,"stream":false}).to_string()),&channel).await?;
 if !status.lock().unwrap().is_some_and(|status|(200..300).contains(&status)){return Err(error("供应商连接失败，请检查 Key、模型和 API 地址"))}
 let value:Value=serde_json::from_slice(&content.lock().unwrap()).map_err(|_|error("供应商响应不是有效 JSON"))?;if value.get("error").is_some_and(|error|!error.is_null())||!value["choices"].is_array(){return Err(error("供应商未返回有效模型回复"))}
 Ok(json!({"ok":true,"modelId":model,"elapsedMs":started.elapsed().as_millis() as u64}))
}
#[cfg(test)]mod probe_tests{
 use super::*;use tokio::io::{AsyncReadExt,AsyncWriteExt};
 async fn serve(replies:Vec<(u16,Value)>)->(String,tokio::task::JoinHandle<Vec<String>>){
  let socket=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let base=format!("http://{}",socket.local_addr().unwrap());
  let worker=tokio::spawn(async move{let mut requests=Vec::new();for(status,value)in replies{let(mut client,_)=socket.accept().await.unwrap();let mut input=Vec::new();loop{let mut buf=[0;4096];let size=client.read(&mut buf).await.unwrap();if size==0{break}input.extend_from_slice(&buf[..size]);if let Some(end)=input.windows(4).position(|bytes|bytes==b"\r\n\r\n"){let head=String::from_utf8_lossy(&input[..end]);let size=head.lines().find_map(|line|line.to_lowercase().strip_prefix("content-length:").map(|value|value.trim().parse::<usize>().unwrap())).unwrap_or(0);if input.len()>=end+4+size{break}}}requests.push(String::from_utf8(input).unwrap());let body=value.to_string();let response=format!("HTTP/1.1 {status} status\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());client.write_all(response.as_bytes()).await.unwrap();}requests});(base,worker)
 }
 fn draft(base:&str,format:&str)->Value{json!({"name":"Fixture","baseUrl":base,"apiKey":"fixture-key","modelId":"fixture-model","apiFormat":format})}
 #[tokio::test]async fn original_model_discovery_falls_back_from_compat_path_and_sorts_catalog(){
  let(base,worker)=serve(vec![(404,json!({"error":"not here"})),(404,json!({"error":"not here"})),(200,json!({"data":[{"id":"z-model","owned_by":"fixture"},{"id":"a-model"}]}))]).await;
  let rows=probe(draft(&format!("{base}/anthropic"),"openai_chat"),"models").await.unwrap();assert_eq!(rows[0]["id"],"a-model");assert_eq!(rows[1]["ownedBy"],"fixture");let requests=worker.await.unwrap();assert!(requests[0].starts_with("GET /anthropic/v1/models "));assert!(requests[1].starts_with("GET /v1/models "));assert!(requests[2].starts_with("GET /models "));for request in requests{assert!(request.to_lowercase().contains("authorization: bearer fixture-key"));}
 }
 #[tokio::test]async fn local_keyless_models_and_gemini_native_auth_are_supported(){
  let(base,worker)=serve(vec![(200,json!({"models":[{"name":"models/gemini-fixture"}]}))]).await;
  let rows=probe(draft(&base,"gemini_native"),"models").await.unwrap();assert_eq!(rows[0]["id"],"gemini-fixture");let requests=worker.await.unwrap();assert!(requests[0].starts_with("GET /v1beta/models "));assert!(requests[0].to_lowercase().contains("x-goog-api-key: fixture-key"));
  let(base,worker)=serve(vec![(200,json!({"data":[{"id":"local-fixture"}]}))]).await;let mut provider=draft(&base,"openai_chat");provider["apiKey"]=json!("");assert_eq!(probe(provider,"models").await.unwrap()[0]["id"],"local-fixture");assert!(!worker.await.unwrap()[0].to_lowercase().contains("authorization:"));
 }
 #[tokio::test]async fn checks_model_reply_and_does_not_expose_provider_error_secrets(){
  let(base,worker)=serve(vec![(200,json!({"choices":[{"message":{"role":"assistant","content":"OK"}}]}))]).await;assert_eq!(probe(draft(&base,"openai_chat"),"test").await.unwrap()["ok"],true);let request=&worker.await.unwrap()[0];assert!(request.starts_with("POST /v1/chat/completions "));let body:Value=serde_json::from_str(request.split("\r\n\r\n").nth(1).unwrap()).unwrap();assert_eq!(body["model"],"fixture-model");
  let(base,worker)=serve(vec![(200,json!({"error":{"message":"fixture-key"}}))]).await;assert!(probe(draft(&base,"openai_chat"),"test").await.is_err());worker.await.unwrap();
  let(base,worker)=serve(vec![(401,json!({"error":"fixture-key private provider message"}))]).await;let error=probe(draft(&base,"openai_chat"),"models").await.unwrap_err();assert!(!error.message.contains("fixture-key"));assert!(error.message.contains("鉴权"));worker.await.unwrap();
 }
}

pub(crate) async fn probe_native(backend:&Backend,provider:Value,operation:&str)->Result<Value,AppError>{
 if provider["providerType"]=="github_copilot"&&operation=="models"{return backend.ai_auth.copilot_models(&provider).await}
 let (mut provider,cancel)=backend.ai_auth.authorize(&provider).await?;provider["providerType"]=Value::Null;
 if provider["codexNativeIdentity"]==true&&operation=="models"{
  let fetch=async {let models=crate::proxy::codex_oauth_models::fetch_models_with_token(provider["apiKey"].as_str().unwrap_or(""),provider["codexWorkspace"].as_str().unwrap_or("")).await.map_err(|_|error("Codex模型列表读取失败，请检查账号状态"))?;serde_json::to_value(models).map_err(|_|error("Codex模型列表无效"))};
  if let Some(cancel)=cancel{return tokio::select!{_=cancel.cancelled()=>Err(error("供应商授权账号已移除")),result=fetch=>result}}return fetch.await
 }
 if let Some(cancel)=cancel{tokio::select!{_=cancel.cancelled()=>Err(error("供应商授权账号已移除")),result=probe(provider,operation)=>result}}else{probe(provider,operation).await}
}
