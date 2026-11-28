//! Adapter for CC Switch's atomic credential-store port. Production disk files
//! hold only a random vault slot; refresh tokens never enter plaintext JSON.
use std::{path::Path,io};
use crate::accounts::Vault;
fn invalid()->io::Error{io::Error::other("AI credential storage unavailable; existing data preserved")}
fn key(path:&Path)->io::Result<Option<String>>{
 if !path.exists(){return Ok(None)}
 if std::fs::metadata(path)?.len()>65536{return Err(invalid())}
 let body=std::fs::read_to_string(path)?;
 let value:serde_json::Value=serde_json::from_str(&body).map_err(|_|invalid())?;
 let slot=value["slot"].as_str().filter(|slot|slot.strip_prefix("ai.oauth.").is_some_and(|id|uuid::Uuid::parse_str(id).is_ok())).ok_or_else(invalid)?;
 if value["schemaVersion"]!=serde_json::json!(1){return Err(invalid())}Ok(Some(slot.into()))
}
fn read_vault(path:&Path,vault:&dyn Vault)->io::Result<String>{let slot=key(path)?.ok_or_else(invalid)?;vault.get(&slot).map_err(|_|invalid())}
#[cfg(not(test))]pub fn read(path:&Path)->io::Result<String>{let vault=crate::vault::SystemVault::new(path.parent().ok_or_else(invalid)?).map_err(|_|invalid())?;read_vault(path,&vault)}
fn write_vault(path:&Path,content:&str,vault:&dyn Vault)->io::Result<()>{
 let parent=path.parent().ok_or_else(invalid)?;std::fs::create_dir_all(parent)?;
 let previous=key(path)?;
 let slot=format!("ai.oauth.{}",uuid::Uuid::new_v4());vault.put(&slot,content).map_err(|_|invalid())?;
 let result=(||{use std::io::Write;let mut temp=tempfile::NamedTempFile::new_in(parent)?;temp.write_all(serde_json::json!({"schemaVersion":1,"slot":slot}).to_string().as_bytes())?;temp.as_file().sync_all()?;temp.persist(path).map_err(|_|invalid())?;Ok(())})();
 if result.is_err(){let _=vault.remove(&slot);}else if let Some(old)=previous{let _=vault.remove(&old);}result
}
#[cfg(not(test))]pub fn write(path:&Path,content:&str)->io::Result<()>{let vault=crate::vault::SystemVault::new(path.parent().ok_or_else(invalid)?).map_err(|_|invalid())?;write_vault(path,content,&vault)}
#[cfg(not(test))]pub fn remove(path:&Path)->io::Result<()>{
 let mut value:serde_json::Value=serde_json::from_str(&read(path)?).map_err(|_|invalid())?;
 let object=value.as_object_mut().ok_or_else(invalid)?;let version=object.get("version").cloned().ok_or_else(invalid)?;
 object.clear();object.insert("version".into(),version);object.insert("accounts".into(),serde_json::json!({}));object.insert("default_account_id".into(),serde_json::Value::Null);write(path,&value.to_string())
}
// Original manager regression fixtures stay entirely in temporary directories,
// without placing synthetic credentials in the developer's OS vault.
#[cfg(test)]pub fn read(path:&Path)->io::Result<String>{std::fs::read_to_string(path)}
#[cfg(test)]pub fn write(path:&Path,content:&str)->io::Result<()>{
 use std::io::Write;let parent=path.parent().ok_or_else(invalid)?;std::fs::create_dir_all(parent)?;let mut temp=tempfile::NamedTempFile::new_in(parent)?;temp.write_all(content.as_bytes())?;temp.as_file().sync_all()?;temp.persist(path).map_err(|_|invalid())?;Ok(())
}
#[cfg(test)]pub fn remove(path:&Path)->io::Result<()>{std::fs::remove_file(path)}

#[cfg(test)]mod tests{
 use super::*;use crate::settings::AppError;
 #[derive(Default)]struct Memory(std::sync::Mutex<std::collections::HashMap<String,String>>);
 impl Vault for Memory{fn get(&self,id:&str)->Result<String,AppError>{self.0.lock().unwrap().get(id).cloned().ok_or_else(||AppError::new("MISSING","fixture",false))}fn put(&self,id:&str,value:&str)->Result<(),AppError>{self.0.lock().unwrap().insert(id.into(),value.into());Ok(())}fn remove(&self,id:&str)->Result<(),AppError>{self.0.lock().unwrap().remove(id);Ok(())}}
 #[test]fn disk_contains_only_a_slot_and_replacements_retire_the_old_credential(){
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("auth.json");let vault=Memory::default();
  write_vault(&path,r#"{"refresh_token":"synthetic-refresh"}"#,&vault).unwrap();let marker=std::fs::read_to_string(&path).unwrap();assert!(!marker.contains("synthetic-refresh"));assert_eq!(read_vault(&path,&vault).unwrap(),r#"{"refresh_token":"synthetic-refresh"}"#);
  write_vault(&path,r#"{"accounts":{}}"#,&vault).unwrap();assert_eq!(vault.0.lock().unwrap().len(),1);assert!(!vault.0.lock().unwrap().values().any(|value|value.contains("synthetic-refresh")));assert_ne!(std::fs::read_to_string(&path).unwrap(),marker);
 }
 #[test]fn refuses_corrupt_or_foreign_markers_without_overwriting_existing_data(){
  let dir=tempfile::tempdir().unwrap();let path=dir.path().join("auth.json");let vault=Memory::default();
  for body in ["corrupt",r#"{"schemaVersion":1,"slot":"another-provider"}"#,r#"{"schemaVersion":2,"slot":"ai.oauth.00000000-0000-0000-0000-000000000000"}"#]{std::fs::write(&path,body).unwrap();assert!(write_vault(&path,"replacement",&vault).is_err());assert_eq!(std::fs::read_to_string(&path).unwrap(),body);assert!(vault.0.lock().unwrap().is_empty());}
 }
}
