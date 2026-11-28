//! M8 typed local persistence boundary. Provider secrets never enter SQLite.
use crate::{accounts::Vault,commands::Backend,settings::AppError,storage::Library};
use rusqlite::{Connection,OptionalExtension};use serde_json::{json,Value};use tauri::State;
fn err()->AppError{AppError::new("INTELLIGENCE_STORE","AI数据无效或存储不可用，原数据已保留",false)}
fn prepare(db:&Connection)->Result<(),AppError>{db.execute_batch("CREATE TABLE IF NOT EXISTS intelligence_values(key TEXT PRIMARY KEY,body TEXT NOT NULL)").map_err(|_|err())}
fn valid_key(key:&str)->bool{key.len()<=1024&&["ai_","reedy_","agent_","document_","global_search_"].iter().any(|prefix|key.starts_with(prefix))}
pub fn value(lib:&Library,key:&str,data:Option<Value>,remove:bool)->Result<Value,AppError>{if !valid_key(key){return Err(err())}let db=lib.connect()?;prepare(&db)?;if remove{db.execute("DELETE FROM intelligence_values WHERE key=?1",[key]).map_err(|_|err())?;return Ok(Value::Null)}if let Some(data)=data{let body=serde_json::to_string(&data).map_err(|_|err())?;if body.len()>16*1024*1024{return Err(err())}db.execute("INSERT INTO intelligence_values(key,body) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",rusqlite::params![key,body]).map_err(|_|err())?;return Ok(Value::Null)}let body:Option<String>=db.query_row("SELECT body FROM intelligence_values WHERE key=?1",[key],|r|r.get(0)).optional().map_err(|_|err())?;body.map(|s|serde_json::from_str(&s).map_err(|_|err())).unwrap_or(Ok(Value::Null))}
#[tauri::command]
pub fn intelligence_value(window:tauri::WebviewWindow,state:State<'_,Backend>,key:String,operation:String,data:Option<Value>)->Result<Value,AppError>{if !matches!(window.label(),"main"|"settings"|"reader"){return Err(err())}match operation.as_str(){"get"=>value(&state.library,&key,None,false),"put"=>value(&state.library,&key,Some(data.ok_or_else(err)?),false),"delete"=>value(&state.library,&key,None,true),_=>Err(err())}}
#[tauri::command]
pub fn intelligence_config(window:tauri::WebviewWindow,state:State<'_,Backend>,operation:String,data:Option<Value>)->Result<Value,AppError>{
 static LOCK:std::sync::Mutex<()>=std::sync::Mutex::new(());let _guard=LOCK.lock().map_err(|_|err())?;
 if !matches!(window.label(),"main"|"settings"|"reader"){return Err(err())}
 let directory=state.library.path.parent().ok_or_else(err)?;let vault=crate::vault::SystemVault::new(directory)?;let key="intelligence.ai-config.v1";
 match operation.as_str(){
 "get"=>{if value(&state.library,"ai_config_present",None,false)?!=json!(true){return Ok(json!({}))}serde_json::from_str(&vault.get(key)?).map_err(|_|err())},
 "put"=>{if window.label()!="settings"&&window.label()!="main"{return Err(err())}let data=data.filter(Value::is_object).ok_or_else(err)?;let mut data=data;let previous=if value(&state.library,"ai_config_present",None,false)?==json!(true){serde_json::from_str::<Value>(&vault.get(key)?).map_err(|_|err())?}else{json!({})};
 if data.get("_revision").and_then(Value::as_u64).unwrap_or(0)!=previous.get("_revision").and_then(Value::as_u64).unwrap_or(0){return Err(AppError::new("INTELLIGENCE_CONFIG_CONFLICT","AI配置已在其他窗口更新，请重试",true))}
 data["_revision"]=json!(previous.get("_revision").and_then(Value::as_u64).unwrap_or(0)+1);
 let body=serde_json::to_string(&data).map_err(|_|err())?;if body.len()>128*1024{return Err(err())}vault.put(key,&body)?;value(&state.library,"ai_config_present",Some(json!(true)),false)?;Ok(data)},_=>Err(err())}
}
#[cfg(test)]mod tests{use super::*;#[test]fn isolates_keys_and_preserves_persisted_records(){let dir=tempfile::tempdir().unwrap();let lib=Library::open(dir.path()).unwrap();assert!(value(&lib,"accounts",None,false).is_err());value(&lib,"ai_conversation_1",Some(json!({"text":"fixture"})),false).unwrap();let reopened=Library::open(dir.path()).unwrap();assert_eq!(value(&reopened,"ai_conversation_1",None,false).unwrap()["text"],"fixture");value(&reopened,"ai_conversation_1",None,true).unwrap();assert!(value(&lib,"ai_conversation_1",None,false).unwrap().is_null());}}
