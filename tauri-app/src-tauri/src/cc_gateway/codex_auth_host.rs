//! BoxPlayer owns only its isolated OAuth store. CC Switch's optional external
//! Codex CLI synchronization ports are deliberately detached: no CLI auth.json,
//! account marker, model catalog or config is read, written or removed here.
use crate::settings::AppError;
use serde_json::Value;
#[path="../../../native/cc-switch/integrated/codex_identity.rs"]
mod identity;
pub(crate) use identity::*;
pub(crate) struct CodexManagedLiveRefresh{pub refresh_token:String,pub id_token:Option<String>,pub last_refresh_ms:Option<i64>,pub chatgpt_account_id:String}
pub(crate) fn read_codex_live_auth_refresh_for_managed_account(_account:&str,_id:Option<&str>)->Result<Option<CodexManagedLiveRefresh>,AppError>{Ok(None)}
pub(crate) fn ensure_codex_live_auth_unchanged_for_managed_account(_account:&str,_token:&str)->Result<(),AppError>{Ok(())}
pub(crate) fn prepare_codex_live_auth_for_managed_account_removal(_account:&str,_id:Option<&str>)->Result<(),AppError>{Ok(())}
pub(crate) fn clear_codex_live_auth_for_managed_account(_account:&str)->Result<(),AppError>{Ok(())}
pub(crate) fn sync_codex_managed_oauth_live_auth_after_refresh(_account:&str,_token:&str,_auth:&Value)->Result<bool,AppError>{Ok(false)}
