use super::*;
use super::super::sandbox::HandleIssueItem;
use crate::accounts::{Account, Credentials, Vault};
use std::{cell::{Cell, RefCell}, time::Duration};

#[test]
fn reconcile_cloud_move_uses_approved_directory_dependency_and_verified_rename_snapshot() {
    for external_change in [None, Some("parent"), Some("name"), Some("size"), Some("type")] {
        let f=Fixture::new(); f.execute(&[0,1,2]).unwrap();
        let action=&f.actions[2];
        let previous=f.ledger.find_receipt_by_idempotency(&action.idempotency_key).unwrap().unwrap();
        f.ledger.upsert_receipt(&action.id,&f.run_id,&action.idempotency_key,"reconciling",previous.preflight_snapshot_json.as_deref(),previous.verification_json.as_deref(),None).unwrap();
        f.ledger.update_run_status(&f.run_id,"reconciling",None,None).unwrap();
        if let Some(field)=external_change { f.backend.alter(field); }
        // This backend returns true for verify_action_landed even in the wrong
        // parent. Reconciliation must independently verify the full post-state.
        let report=reconcile_plan_actions(&f.ledger,&f.accounts,&f.library,&f.backend,&f.plan_id).unwrap();
        let receipt=f.ledger.find_receipt_by_idempotency(&action.idempotency_key).unwrap().unwrap();
        assert_eq!(f.backend.writes.borrow().len(),3);
        if external_change.is_none() {
            assert_eq!(report.run_status,"completed");assert_eq!(receipt.status,"succeeded");
            let verified:Value=serde_json::from_str(receipt.verification_json.as_deref().unwrap()).unwrap();
            assert_eq!(verified["agentVerifiedSnapshot"]["parentId"],"season-id");
            f.undo().unwrap();assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"root");
        } else { assert_eq!(report.run_status,"reconciling");assert_eq!(receipt.status,"reconciling"); }
    }
}

#[derive(Default)]
struct FixtureVault;
impl Vault for FixtureVault {
    fn put(&self, _: &str, _: &str) -> Result<(), AppError> { Ok(()) }
    fn get(&self, _: &str) -> Result<String, AppError> { Err(AppError::new("MISSING", "fixture has no secrets", false)) }
    fn remove(&self, _: &str) -> Result<(), AppError> { Ok(()) }
}

struct StableCloud {
    items: RefCell<HashMap<String, LiveItemStat>>,
    writes: RefCell<Vec<(String, String)>>,
    race: Cell<Option<&'static str>>,
    after_rename_reads: Cell<usize>,
    race_at_read: Cell<usize>,
    stat_failure_at: Cell<Option<usize>>,
    undo_move_race: Cell<Option<&'static str>>,
    stale_move_reads: Cell<usize>,
    stale_undo_reads: Cell<usize>,
}
impl StableCloud {
    fn alter(&self, field: &str) {
        let mut items = self.items.borrow_mut();
        let file = items.get_mut("video-id").unwrap();
        match field {
            "name" => file.name = "external.mp4".into(),
            "parent" => file.parent_id = "outside".into(),
            "size" => file.size += 1,
            "type" => file.is_dir = true,
            _ => panic!("unknown race"),
        }
    }
}
impl DriveOpBackend for StableCloud {
    fn stat_item(&self, handle: &AgentResourceHandle) -> Result<Option<LiveItemStat>, AppError> {
        if handle.file_id == "video-id" && self.writes.borrow().iter().any(|(kind, _)| kind == "rename") {
            let count = self.after_rename_reads.get() + 1;
            self.after_rename_reads.set(count);
            if self.stat_failure_at.get() == Some(count) { return Err(AppError::new("FIXTURE_STAT_UNAVAILABLE","live fixture read unavailable",true)); }
            if count == self.race_at_read.get() {
                if let Some(field) = self.race.take() { self.alter(field); }
            }
        }
        let mut live = self.items.borrow().get(&handle.file_id).cloned();
        if handle.file_id == "video-id" && self.writes.borrow().iter().any(|(kind, _)| kind == "move") && self.stale_move_reads.get() > 0 {
            self.stale_move_reads.set(self.stale_move_reads.get() - 1);
            if let Some(item) = &mut live { item.parent_id = "root".into(); }
        }
        if handle.file_id == "video-id" && self.writes.borrow().iter().filter(|(kind, _)| kind == "move").count() > 1 && self.stale_undo_reads.get() > 0 {
            self.stale_undo_reads.set(self.stale_undo_reads.get() - 1);
            if let Some(item) = &mut live { item.parent_id = "season-id".into(); }
        }
        Ok(live)
    }
    fn directory_is_empty(&self, handle: &AgentResourceHandle) -> Result<bool, AppError> {
        Ok(!self.items.borrow().values().any(|item| item.parent_id == handle.file_id))
    }
    fn execute_action(&self, action: &AgentPlanAction, handle: Option<&AgentResourceHandle>) -> Result<ExecOutcome, AppError> {
        let params: Value = serde_json::from_str(&action.params_json).unwrap();
        let id = params["fileId"].as_str().or_else(|| handle.map(|h| h.file_id.as_str())).unwrap_or("season-id").to_string();
        self.writes.borrow_mut().push((action.kind.clone(), id.clone()));
        let mut items = self.items.borrow_mut();
        if action.kind == "mkdir" {
            items.insert(id.clone(), LiveItemStat { file_id: id.clone(), parent_id: "root".into(), name: "Season 01".into(), is_dir: true, size: 0 });
        } else if action.kind == "trash" {
            items.remove(&id);
        } else {
            let live = items.get_mut(&id).unwrap();
            if action.kind == "rename" { live.name = params["newName"].as_str().unwrap().into(); }
            if action.kind == "move" { live.parent_id = params["targetParentId"].as_str().unwrap().into(); }
        }
        drop(items);
        if action.id.ends_with("_undo") && action.kind == "move" {
            if let Some(field) = self.undo_move_race.take() { self.alter(field); }
        }
        Ok(ExecOutcome::Succeeded {
            verification_json: Some(json!({"ok":true,"createdId":if action.kind == "mkdir" {Some(id.clone())} else {None}}).to_string()),
            created_id: if action.kind == "mkdir" { Some(id) } else { None }, relocated_id: None,
        })
    }
    fn verify_action_landed(&self, _: &AgentPlanAction, _: Option<&AgentResourceHandle>) -> Result<bool, AppError> { Ok(true) }
}

struct Fixture {
    _dir: tempfile::TempDir, ledger: AgentLedger, accounts: Accounts, library: Library,
    plan_id: String, run_id: String, actions: Vec<AgentPlanAction>, backend: StableCloud,
}
impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::with_vault(dir.path(), Box::<FixtureVault>::default()).unwrap();
        let source = accounts.save(Account { id: String::new(), provider_id: "quark".into(), name: "Synthetic QuarkQA".into(), base_url: "https://drive-pc.quark.cn".into(), user_id: "synthetic-user".into(), device_id: String::new(), auth_origins: vec!["https://drive-pc.quark.cn".into()] }, Credentials::default()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let session = ledger.create_session("stable cloud chain", "workspace", None, false).unwrap();
        let locked = sandbox::snapshot_account_identities(&accounts, &library, &[source.id.clone()]).unwrap();
        let run = ledger.begin_run(&session.id, None, "organize_diff", &serde_json::to_string(&locked).unwrap()).unwrap();
        let items = vec![
            LiveItemStat { file_id: "video-id".into(), parent_id: "root".into(), name: "raw.S01E01.mp4".into(), is_dir: false, size: 11 * 1024 * 1024 },
            LiveItemStat { file_id: "subtitle-id".into(), parent_id: "root".into(), name: "raw.S01E01.srt".into(), is_dir: false, size: 123 },
        ];
        let handles = sandbox::issue_handles(&ledger, &accounts, &library, &run.id, &items.iter().map(|item| HandleIssueItem { source_id: source.id.clone(), drive_id: "quark".into(), file_id: item.file_id.clone(), parent_id: item.parent_id.clone(), name: item.name.clone(), is_dir: item.is_dir, size: item.size, modified: Some(1), content_hash: None }).collect::<Vec<_>>()).unwrap();
        let scope = json!({"sourceId":source.id,"providerId":"quark","driveId":"quark","parentId":"root"}).to_string();
        let action = |seq, kind: &str, hid, params: Value| AgentPlanAction { id: String::new(), plan_id: String::new(), seq, kind: kind.into(), permission_level: "L2".into(), selected_by_user: true, source_handle_id: hid, target_scope_json: Some(scope.clone()), params_json: params.to_string(), inverse_op_json: None, idempotency_key: format!("{}:{seq}",run.id) };
        let (plan, actions) = ledger.save_plan(&run.id,"chain-hash","mkdir rename move","synthetic stable remote IDs","L2", &[
            action(1,"mkdir",None,json!({"parentId":"root","name":"Season 01","dirKey":"season"})),
            action(2,"rename",Some(handles[0].handle_id.clone()),json!({"newName":"Show - S01E01.mp4"})),
            action(3,"move",Some(handles[0].handle_id.clone()),json!({"targetDirRef":"season"})),
            action(4,"rename",Some(handles[1].handle_id.clone()),json!({"newName":"Show - S01E01.srt"})),
            action(5,"move",Some(handles[1].handle_id.clone()),json!({"targetDirRef":"season"})),
        ]).unwrap();
        Self { _dir:dir, ledger, accounts, library, plan_id:plan.id, run_id:run.id, actions, backend:StableCloud { items:RefCell::new(items.into_iter().map(|i|(i.file_id.clone(),i)).collect()),writes:RefCell::new(vec![]),race:Cell::new(None),after_rename_reads:Cell::new(0),race_at_read:Cell::new(2),stat_failure_at:Cell::new(None),undo_move_race:Cell::new(None),stale_move_reads:Cell::new(0),stale_undo_reads:Cell::new(0) } }
    }
    fn execute(&self, selected: &[usize]) -> Result<PlanExecutionReport, AppError> {
        execute_approved_plan(&self.ledger,&self.accounts,&self.library,&RunBudgetTracker::new(20,Duration::ZERO),&self.backend,&self.plan_id,"chain-hash",&selected.iter().map(|i|self.actions[*i].id.clone()).collect::<Vec<_>>())
    }
    fn undo(&self) -> Result<PlanExecutionReport, AppError> { undo_plan_execution(&self.ledger,&self.accounts,&self.library,&self.backend,&self.plan_id) }
}

#[test]
fn remote_stable_id_rename_move_selected_video_only_and_undo() {
    let f=Fixture::new();
    let report=f.execute(&[0,1,2]).expect("a verified remote rename must advance the next move snapshot");
    assert_eq!(report.run_status,"completed");
    assert_eq!(report.receipts.len(),3);
    assert!(report.receipts.iter().all(|r|r.status=="succeeded"));
    let move_receipt=report.receipts.iter().find(|r|r.action_id==f.actions[2].id).unwrap();
    let preflight:Value=serde_json::from_str(move_receipt.preflight_snapshot_json.as_deref().unwrap()).unwrap();
    assert_eq!(preflight["name"],"Show - S01E01.mp4");
    assert_eq!(preflight["parentId"],"root");
    let original=sandbox::resolve_handle(&f.ledger,&f.accounts,&f.library,&f.run_id,f.actions[1].source_handle_id.as_deref().unwrap()).unwrap();
    assert_eq!(original.name,"raw.S01E01.mp4"); // Plan-local transitions never rewrite issued authority.
    assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"season-id");
    assert_eq!(f.backend.items.borrow()["video-id"].name,"Show - S01E01.mp4");
    assert_eq!(f.backend.items.borrow()["subtitle-id"].parent_id,"root");
    assert_eq!(f.backend.items.borrow()["subtitle-id"].name,"raw.S01E01.srt");
    let undone=f.undo().unwrap();
    assert_eq!(undone.run_status,"undone");
    assert!(undone.receipts.iter().all(|r|r.status=="reverted"));
    assert_eq!(f.backend.items.borrow()["video-id"].name,"raw.S01E01.mp4");
    assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"root");
    assert!(!f.backend.items.borrow().contains_key("season-id"));
    assert!(f.backend.writes.borrow().iter().all(|(_,id)|id!="subtitle-id"));
}

#[test]
fn previous_successful_receipts_rebuild_chain_when_resuming_only_move() {
    let f=Fixture::new();
    f.execute(&[0,1]).unwrap();
    let report=f.execute(&[2]).expect("success receipt chain must survive a new execution call and subset selection");
    assert_eq!(report.run_status,"completed");
    assert_eq!(f.backend.writes.borrow().len(),3);
    assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"season-id");
    f.undo().unwrap();
    assert_eq!(f.backend.items.borrow()["video-id"].name,"raw.S01E01.mp4");
}

#[test]
fn remote_chain_does_not_accept_external_name_parent_size_or_type_between_actions() {
    for field in ["name","parent","size","type"] {
        let f=Fixture::new(); f.backend.race.set(Some(field));
        let err=f.execute(&[0,1,2]).unwrap_err();
        assert_eq!(err.code,"AGENT_PREFLIGHT_STALE","{field}");
        assert_eq!(&*f.backend.writes.borrow(),&[("mkdir".into(),"season-id".into()),("rename".into(),"video-id".into())]);
    }
}

#[test]
fn remote_chain_all_selected_including_subtitles_and_full_undo() {
    let f=Fixture::new();
    let report=f.execute(&[0,1,2,3,4]).unwrap();
    assert_eq!(report.receipts.len(),5);
    assert!(report.receipts.iter().all(|r|r.status=="succeeded"));
    assert_eq!(f.backend.items.borrow()["subtitle-id"].name,"Show - S01E01.srt");
    assert_eq!(f.backend.items.borrow()["subtitle-id"].parent_id,"season-id");
    let undone=f.undo().unwrap();
    assert_eq!(undone.receipts.len(),5);
    assert!(undone.receipts.iter().all(|r|r.status=="reverted"));
    assert_eq!(f.backend.items.borrow()["video-id"].name,"raw.S01E01.mp4");
    assert_eq!(f.backend.items.borrow()["subtitle-id"].name,"raw.S01E01.srt");
    assert!(!f.backend.items.borrow().contains_key("season-id"));
}

#[test]
fn external_race_after_move_preflight_is_rechecked_before_dispatch() {
    for field in ["name","parent","size","type"] {
        let f=Fixture::new(); f.backend.race_at_read.set(3); f.backend.race.set(Some(field));
        assert_eq!(f.execute(&[0,1,2]).unwrap_err().code,"AGENT_PREFLIGHT_STALE","{field}");
        assert_eq!(f.backend.writes.borrow().len(),2);
    }
}

#[test]
fn unknown_postflight_stops_dependents_and_cannot_be_reexecuted_before_reconciliation() {
    let f=Fixture::new(); f.backend.race_at_read.set(1); f.backend.race.set(Some("name"));
    assert_eq!(f.execute(&[0,1,2]).unwrap_err().code,"AGENT_POSTFLIGHT_UNVERIFIED");
    assert_eq!(f.backend.writes.borrow().len(),2);
    assert_eq!(f.ledger.find_receipt_by_idempotency(&f.actions[1].idempotency_key).unwrap().unwrap().status,"reconciling");
    assert_eq!(f.execute(&[0,1,2]).unwrap_err().code,"AGENT_ACTION_UNSETTLED");
    assert_eq!(f.ledger.get_run(&f.run_id).unwrap().unwrap().status,"reconciling");
    assert_eq!(f.execute(&[2]).unwrap_err().code,"AGENT_ACTION_UNSETTLED");
    assert_eq!(f.backend.writes.borrow().len(),2);
}

#[test]
fn receipt_replay_still_compares_live_state_after_a_new_execution_call() {
    for field in ["name","parent","size","type"] {
        let f=Fixture::new(); f.execute(&[0,1]).unwrap(); f.backend.alter(field);
        assert_eq!(f.execute(&[2]).unwrap_err().code,"AGENT_PREFLIGHT_STALE","{field}");
        assert_eq!(f.backend.writes.borrow().len(),2);
    }
}

#[test]
fn receipt_chain_rejects_wrong_run_or_tampered_post_snapshot() {
    for changed in ["run","post","inverse"] {
        let f=Fixture::new(); f.execute(&[0,1]).unwrap();
        if changed=="run" {
            let session=f.ledger.create_session("other fixture run","workspace",None,false).unwrap();
            let other=f.ledger.begin_run(&session.id,None,"organize_diff","{}").unwrap();
            f.ledger.connect().unwrap().execute("UPDATE agent_action_receipts SET run_id=?1 WHERE action_id=?2",rusqlite::params![other.id,f.actions[1].id]).unwrap();
        } else if changed=="post" {
            let receipt=f.ledger.find_receipt_by_idempotency(&f.actions[1].idempotency_key).unwrap().unwrap();
            let mut data:Value=serde_json::from_str(receipt.verification_json.as_deref().unwrap()).unwrap();
            data["agentVerifiedSnapshot"]["size"]=json!(999);
            f.ledger.upsert_receipt(&f.actions[1].id,&f.run_id,&f.actions[1].idempotency_key,"succeeded",None,Some(&data.to_string()),None).unwrap();
        } else {
            f.ledger.update_action_inverse_op(&f.actions[1].id,"{}").unwrap();
        }
        assert_eq!(f.execute(&[2]).unwrap_err().code,"AGENT_RECEIPT_CHAIN_INVALID","{changed}");
        assert_eq!(f.backend.writes.borrow().len(),2);
    }
}

#[test]
fn unselected_mkdir_or_rename_does_not_authorize_a_dependency_or_fabricate_a_snapshot() {
    let f=Fixture::new();
    let report=f.execute(&[2]).unwrap();
    assert_eq!(report.run_status,"partial");
    assert_eq!(report.receipts.len(),1);
    assert_eq!(report.receipts[0].status,"failed");
    assert!(f.backend.writes.borrow().is_empty());
    let f=Fixture::new();
    f.execute(&[0,2]).unwrap();
    assert_eq!(f.backend.items.borrow()["video-id"].name,"raw.S01E01.mp4");
    assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"season-id");
    assert_eq!(f.backend.writes.borrow().len(),2);
    f.undo().unwrap();
    assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"root");
}

#[test]
fn undo_rejects_external_changes_before_or_between_inverse_steps() {
    for field in ["name","parent","size","type"] {
        let f=Fixture::new(); f.execute(&[0,1,2]).unwrap(); f.backend.alter(field);
        assert_eq!(f.undo().unwrap_err().code,"AGENT_UNDO_STALE","{field}");
        assert_eq!(f.backend.writes.borrow().len(),3);
        let f=Fixture::new(); f.execute(&[0,1,2]).unwrap(); f.backend.undo_move_race.set(Some(field));
        assert_eq!(f.undo().unwrap_err().code,"AGENT_UNDO_STALE","{field}");
        assert_eq!(f.backend.writes.borrow().len(),4); // Only inverse move; inverse rename/trash are stopped.
        assert!(f.backend.items.borrow().contains_key("season-id"));
    }
}

#[test]
fn unavailable_final_preflight_is_a_failure_not_a_match_or_an_executing_run() {
    let f=Fixture::new(); f.backend.stat_failure_at.set(Some(3));
    assert_eq!(f.execute(&[0,1,2]).unwrap_err().code,"FIXTURE_STAT_UNAVAILABLE");
    assert_eq!(f.backend.writes.borrow().len(),2);
    let run=f.ledger.get_run(&f.run_id).unwrap().unwrap();
    assert_eq!(run.status,"failed");
    assert_eq!(run.error_code.as_deref(),Some("FIXTURE_STAT_UNAVAILABLE"));
    assert_eq!(f.ledger.find_receipt_by_idempotency(&f.actions[2].idempotency_key).unwrap().unwrap().status,"failed");
}

#[test]
fn acknowledged_move_waits_for_exact_postflight_without_resubmitting_write() {
    let f=Fixture::new();
    f.backend.stale_move_reads.set(2);
    let result=f.execute(&[0,1,2]).unwrap();
    assert_eq!(result.run_status,"completed");
    assert_eq!(f.backend.writes.borrow().len(),3);
    assert!(result.receipts.iter().all(|receipt|receipt.status=="succeeded"));
    f.undo().unwrap();
    assert_eq!(f.backend.items.borrow()["video-id"].name,"raw.S01E01.mp4");
    assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"root");
}

#[test]
fn move_postflight_still_unavailable_after_bound_remains_reconciling() {
    let f=Fixture::new();
    f.backend.stale_move_reads.set(20);
    assert_eq!(f.execute(&[0,1,2]).unwrap_err().code,"AGENT_POSTFLIGHT_UNVERIFIED");
    assert_eq!(f.backend.writes.borrow().len(),3);
    assert_eq!(f.ledger.find_receipt_by_idempotency(&f.actions[2].idempotency_key).unwrap().unwrap().status,"reconciling");
}

#[test]
fn inverse_move_waits_for_expected_parent_before_undo_rename() {
    let f=Fixture::new();
    f.execute(&[0,1,2]).unwrap();
    f.backend.stale_undo_reads.set(2);
    assert_eq!(f.undo().unwrap().run_status,"undone");
    assert_eq!(f.backend.items.borrow()["video-id"].name,"raw.S01E01.mp4");
    assert_eq!(f.backend.items.borrow()["video-id"].parent_id,"root");
    assert_eq!(f.backend.writes.borrow().iter().filter(|(kind,_)|kind=="move").count(),2);
}
