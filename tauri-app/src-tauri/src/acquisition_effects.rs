//! Durable notification deduplication owned by the native app, not a WebView.
//! Workflow notifications remain in the sidecar repository for the original UI.
use crate::{settings::AppError,storage::Library};
use serde::Deserialize;
use tauri::{Emitter,Manager};
use tauri_plugin_notification::NotificationExt;
fn error()->AppError{AppError::new("ACQUISITION_NOTIFICATION","媒体获取通知记录不可用，请稍后重试",true)}
#[derive(Clone,Deserialize)]struct Notice{id:String,status:String}
fn claim(lib:&Library,items:&[Notice])->Result<Vec<Notice>,AppError>{
 if items.len()>200||items.iter().any(|item|item.id.is_empty()||item.id.len()>4096||!matches!(item.status.as_str(),"completed"|"partial"|"no_coverage"|"failed"|"cancelled")){return Err(error())}
 let mut db=lib.connect()?;db.execute_batch("CREATE TABLE IF NOT EXISTS acquisition_delivery(kind TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(kind,id))").map_err(|_|error())?;
 let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|_|error())?;
 let bootstrapped=tx.query_row("SELECT EXISTS(SELECT 1 FROM acquisition_delivery WHERE kind='meta' AND id='initialized')",[],|row|row.get::<_,bool>(0)).map_err(|_|error())?;
 let now=chrono::Utc::now().timestamp_millis();let mut pending=Vec::new();
 for item in items{let inserted=tx.execute("INSERT OR IGNORE INTO acquisition_delivery(kind,id,created_at) VALUES('notice',?1,?2)",rusqlite::params![item.id,now]).map_err(|_|error())?;if bootstrapped&&inserted==1{pending.push(item.clone())}}
 tx.execute("INSERT OR IGNORE INTO acquisition_delivery(kind,id,created_at) VALUES('meta','initialized',?1)",[now]).map_err(|_|error())?;
 tx.execute("DELETE FROM acquisition_delivery WHERE kind='notice' AND rowid NOT IN (SELECT rowid FROM acquisition_delivery WHERE kind='notice' ORDER BY created_at DESC,rowid DESC LIMIT 4096)",[]).map_err(|_|error())?;
 tx.commit().map_err(|_|error())?;Ok(pending)
}
fn summary(status:&str)->&'static str{match status{"completed"=>"媒体获取已完成","partial"=>"媒体获取部分完成","no_coverage"=>"本次媒体获取暂无可用资源","cancelled"=>"媒体获取已取消",_=>"媒体获取失败，请在获取任务中查看"}}
pub async fn poll(app:&tauri::AppHandle)->Result<(),AppError>{
 let service=app.state::<crate::boxplayer::BoxPlayer>();service.call_native(Some(app),"status",serde_json::json!({})).await?;
 let raw=service.call_native(Some(app),"listNotifications",serde_json::json!({"limit":200})).await?;
 let items:Vec<Notice>=serde_json::from_value(raw).map_err(|_|error())?;
 let pending=claim(&app.state::<crate::commands::Backend>().library,&items)?;
 // The claim commits before delivery: OS failures cannot cause repeated popups.
 // Full task/notification details stay available in the original in-app pages.
 for item in pending{if app.notification().builder().title("BoxPlayer").body(summary(&item.status)).show().is_err(){let _=app.emit_to("main","acquisition:notification-error",AppError::new("ACQUISITION_NOTIFICATION","无法显示媒体获取系统通知，请检查系统通知设置",true));}}
 Ok(())
}
#[cfg(test)]mod tests{
 use super::*;
 fn notice(id:&str)->Notice{Notice{id:id.into(),status:"completed".into()}}
 #[test]fn ignores_upgrade_history_then_claims_new_records_once_across_restart(){
  let dir=tempfile::tempdir().unwrap();let lib=Library::open(dir.path()).unwrap();assert!(claim(&lib,&[notice("old")]).unwrap().is_empty());
  let items=vec![notice("new"),notice("old"),notice("new")];let pending=claim(&lib,&items).unwrap();assert_eq!(pending.len(),1);assert_eq!(pending[0].id,"new");
  let reopened=Library::open(dir.path()).unwrap();assert!(claim(&reopened,&items).unwrap().is_empty());assert_eq!(claim(&reopened,&[notice("later")]).unwrap().len(),1);
 }
 #[test]fn empty_initial_history_still_allows_the_first_new_notification(){let dir=tempfile::tempdir().unwrap();let lib=Library::open(dir.path()).unwrap();assert!(claim(&lib,&[]).unwrap().is_empty());assert_eq!(claim(&lib,&[notice("first")]).unwrap().len(),1);}
 #[test]fn malformed_batch_does_not_consume_valid_notification_ids(){let dir=tempfile::tempdir().unwrap();let lib=Library::open(dir.path()).unwrap();claim(&lib,&[]).unwrap();assert!(claim(&lib,&[notice("valid"),Notice{id:"bad".into(),status:"running".into()}]).is_err());assert_eq!(claim(&lib,&[notice("valid")]).unwrap().len(),1);}
}
