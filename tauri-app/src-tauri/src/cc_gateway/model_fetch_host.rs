//! Native HTTP/logging host ports for the copied CC Switch model discovery.
pub fn client(_url:&str)->reqwest::Client{
 static CLIENT:std::sync::OnceLock<reqwest::Client>=std::sync::OnceLock::new();
 CLIENT.get_or_init(||reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().expect("Rustls HTTP client initialization")).clone()
}
pub fn url_for_log(value:&str,_secrets:&[String])->String{url::Url::parse(value).map(|url|url.origin().ascii_serialization()).unwrap_or_else(|_|"[invalid URL]".into())}
pub fn redact(value:&str,secrets:&[String])->String{let mut value=value.to_string();for secret in secrets{if !secret.is_empty(){value=value.replace(secret,"[REDACTED]")}}value}

pub async fn bounded_json<T:serde::de::DeserializeOwned>(response:reqwest::Response)->Result<T,String>{
 use futures_util::StreamExt;
 if response.content_length().is_some_and(|size|size>2*1024*1024){return Err("Model list exceeds size limit".into())}
 let mut stream=response.bytes_stream();let mut bytes=Vec::new();while let Some(chunk)=stream.next().await{let chunk=chunk.map_err(|_|"Model list response interrupted")?;if bytes.len()+chunk.len()>2*1024*1024{return Err("Model list exceeds size limit".into())}bytes.extend_from_slice(&chunk)}
 serde_json::from_slice(&bytes).map_err(|_|"Model list is not valid JSON".into())
}
