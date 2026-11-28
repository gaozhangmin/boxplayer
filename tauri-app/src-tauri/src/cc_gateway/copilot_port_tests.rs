use super::*;
use tokio_util::sync::CancellationToken;
fn user()->GitHubUser{serde_json::from_value(serde_json::json!({"id":123,"login":"fixture","avatar_url":null})).unwrap()}
#[tokio::test]
async fn cancelled_device_session_cannot_commit_an_account(){
 let dir=tempfile::tempdir().unwrap();let manager=CopilotAuthManager::new(dir.path().into());let cancel=CancellationToken::new();let commit=Mutex::new(());cancel.cancel();
 assert!(manager.commit_authorized_account("synthetic".into(),user(),"github.com".into(),Some((&cancel,&commit))).await.is_err());
 assert!(manager.list_accounts().await.is_empty());assert!(!manager.storage_path.exists());
}
#[tokio::test]
async fn failed_vault_persistence_rolls_back_added_and_removed_accounts(){
 let dir=tempfile::tempdir().unwrap();let manager=CopilotAuthManager::new(dir.path().into());std::fs::create_dir(&manager.storage_path).unwrap();
 assert!(manager.add_account_internal("synthetic".into(),user(),"github.com".into()).await.is_err());assert!(manager.list_accounts().await.is_empty());assert!(manager.default_account_id.read().await.is_none());
 std::fs::remove_dir(&manager.storage_path).unwrap();let account=manager.add_account_internal("synthetic".into(),user(),"github.com".into()).await.unwrap();
 std::fs::remove_file(&manager.storage_path).unwrap();std::fs::create_dir(&manager.storage_path).unwrap();
 assert!(manager.remove_account(&account.id).await.is_err());assert_eq!(manager.list_accounts().await.len(),1);assert_eq!(manager.default_account_id.read().await.as_deref(),Some(account.id.as_str()));
}
#[test]
fn typed_preflight_refuses_invalid_accounts_and_future_versions(){
 for body in ["corrupt",r#"{"version":4,"accounts":{}}"#,r#"{"version":3,"accounts":{"broken":{}}}"#]{assert!(CopilotAuthManager::validate_store(body).is_err());}
 assert!(CopilotAuthManager::validate_store(r#"{"version":3,"accounts":{}}"#).is_ok());
}
