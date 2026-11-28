use super::*;
use super::super::sandbox::HandleIssueItem;
use std::{cell::{Cell, RefCell}, time::Duration};

struct Backend {
    file: RefCell<LiveItemStat>,
    directory: RefCell<Option<LiveItemStat>>,
    empty: Cell<bool>,
    unreadable: Cell<bool>,
    empty_checks: Cell<usize>,
    writes: RefCell<Vec<String>>,
}
impl DriveOpBackend for Backend {
    fn stat_item(&self, handle: &AgentResourceHandle) -> Result<Option<LiveItemStat>, AppError> {
        if handle.file_id == "fixture-file" { Ok(Some(self.file.borrow().clone())) }
        else { Ok(self.directory.borrow().clone()) }
    }
    fn directory_is_empty(&self, _: &AgentResourceHandle) -> Result<bool, AppError> {
        self.empty_checks.set(self.empty_checks.get() + 1);
        if self.unreadable.get() { return Err(AppError::new("LIST_FAILED", "fixture listing unavailable", true)); }
        Ok(self.empty.get())
    }
    fn execute_action(&self, action: &AgentPlanAction, handle: Option<&AgentResourceHandle>) -> Result<ExecOutcome, AppError> {
        self.writes.borrow_mut().push(action.kind.clone());
        match action.kind.as_str() {
            "mkdir" => {
                *self.directory.borrow_mut() = Some(LiveItemStat { file_id: "fixture-dir".into(), parent_id: "".into(), name: "Season 01".into(), is_dir: true, size: 4096 });
                Ok(ExecOutcome::Succeeded { verification_json: Some(json!({"ok":true,"createdId":"fixture-dir"}).to_string()), created_id: Some("fixture-dir".into()), relocated_id: None })
            }
            "trash" => {
                let h = handle.expect("mkdir Undo must receive a scoped handle");
                assert_eq!(h.file_id, "fixture-dir");
                assert_eq!(h.name, "Season 01");
                assert!(h.is_dir);
                *self.directory.borrow_mut() = None;
                Ok(ExecOutcome::Succeeded { verification_json: Some(json!({"ok":true}).to_string()), created_id: None, relocated_id: None })
            }
            "rename" => {
                self.file.borrow_mut().name = serde_json::from_str::<Value>(&action.params_json).unwrap()["newName"].as_str().unwrap().into();
                Ok(ExecOutcome::Succeeded { verification_json: Some(json!({"ok":true}).to_string()), created_id: None, relocated_id: None })
            }
            _ => panic!("a failed forward action must not run during Undo"),
        }
    }
    fn verify_action_landed(&self, _: &AgentPlanAction, _: Option<&AgentResourceHandle>) -> Result<bool, AppError> { Ok(true) }
}

struct Fixture {
    _dir: tempfile::TempDir,
    ledger: AgentLedger,
    accounts: Accounts,
    library: Library,
    run_id: String,
    plan_id: String,
    source_id: String,
    actions: Vec<AgentPlanAction>,
    backend: Backend,
}
impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let root = dir.path().join("fixture-source"); std::fs::create_dir(&root).unwrap();
        let source = library.add_source(&root).unwrap();
        let session = ledger.create_session("Undo fixture", "workspace", None, false).unwrap();
        let locked = sandbox::snapshot_account_identities(&accounts, &library, &[source.id.clone()]).unwrap();
        let run = ledger.begin_run(&session.id, None, "organize_diff", &serde_json::to_string(&locked).unwrap()).unwrap();
        let handle = sandbox::issue_handles(&ledger, &accounts, &library, &run.id, &[HandleIssueItem {
            source_id: source.id.clone(), drive_id: "local".into(), file_id: "fixture-file".into(), parent_id: "".into(), name: "raw.S01E01.mkv".into(), is_dir: false, size: 64, modified: None, content_hash: None,
        }]).unwrap().remove(0);
        let scope = json!({"sourceId":source.id,"providerId":"local","driveId":"local","parentId":""}).to_string();
        let action = |seq, kind: &str, hid, params: Value| AgentPlanAction {
            id: String::new(), plan_id: String::new(), seq, kind: kind.into(), permission_level: "L2".into(), selected_by_user: true,
            source_handle_id: hid, target_scope_json: Some(scope.clone()), params_json: params.to_string(), inverse_op_json: None, idempotency_key: format!("{}:{seq}",run.id),
        };
        let (plan, actions) = ledger.save_plan(&run.id, "fixture-hash", "mkdir then stale move", "fixture", "L2", &[
            action(1,"mkdir",None,json!({"parentId":"","name":"Season 01","dirKey":"season"})),
            action(2,"move",Some(handle.handle_id),json!({"targetDirRef":"season"})),
        ]).unwrap();
        let backend = Backend {
            file: RefCell::new(LiveItemStat { file_id: "fixture-file".into(), parent_id: "".into(), name: "raw.S01E01.mkv".into(), is_dir: false, size: 0 }),
            directory: RefCell::new(None), empty: Cell::new(true), unreadable: Cell::new(false), empty_checks: Cell::new(0), writes: RefCell::new(Vec::new()),
        };
        let error = execute_approved_plan(&ledger, &accounts, &library, &RunBudgetTracker::new(10,Duration::ZERO), &backend, &plan.id, "fixture-hash", &actions.iter().map(|a|a.id.clone()).collect::<Vec<_>>()).unwrap_err();
        assert_eq!(error.code,"AGENT_PREFLIGHT_STALE");
        assert_eq!(&*backend.writes.borrow(), &["mkdir"]);
        Self { _dir: dir, ledger, accounts, library, run_id: run.id, plan_id: plan.id, source_id: source.id, actions, backend }
    }
    fn undo(&self) -> Result<PlanExecutionReport, AppError> {
        undo_plan_execution(&self.ledger,&self.accounts,&self.library,&self.backend,&self.plan_id)
    }
    fn no_undo_write(&self) { assert_eq!(&*self.backend.writes.borrow(), &["mkdir"]); }
    fn change_live_source_root(&self, changed: bool) {
        let root=self._dir.path().join(if changed {"replacement-source"} else {"fixture-source"});
        std::fs::create_dir_all(&root).unwrap();
        self.library.connect().unwrap().execute("UPDATE sources SET path=?1 WHERE id=?2",rusqlite::params![root.to_string_lossy(),self.source_id]).unwrap();
    }
}

#[test]
fn file_stale_allows_only_successful_mkdir_undo_and_keeps_forward_run_stale_gate() {
    let f=Fixture::new();
    assert_eq!(sandbox::verify_run_identities(&f.ledger,&f.accounts,&f.library,&f.run_id).unwrap_err().code,"AGENT_RUN_STALE");
    let report=f.undo().unwrap();
    assert_eq!(report.run_status,"undone");
    assert_eq!(report.receipts.iter().find(|r|r.action_id==f.actions[0].id).unwrap().status,"reverted");
    assert_eq!(report.receipts.iter().find(|r|r.action_id==f.actions[1].id).unwrap().status,"failed");
    assert_eq!(&*f.backend.writes.borrow(), &["mkdir","trash"]);
    assert!(f.backend.directory.borrow().is_none());
    f.undo().unwrap(); // Already reverted receipt is never executed again.
    assert_eq!(f.backend.writes.borrow().len(),2);
}

#[test]
fn identity_change_is_compared_live_and_sticky_identity_invalidation_stays_blocked() {
    let f=Fixture::new();
    f.change_live_source_root(true);
    assert_eq!(f.undo().unwrap_err().code,"AGENT_IDENTITY_STALE"); f.no_undo_write();
    f.change_live_source_root(false);
    assert_eq!(f.undo().unwrap_err().code,"AGENT_IDENTITY_STALE"); f.no_undo_write();
}

#[test]
fn unknown_stale_reason_remains_fail_closed() {
    let f=Fixture::new();
    f.ledger.update_run_status(&f.run_id,"stale",None,None).unwrap();
    assert_eq!(f.undo().unwrap_err().code,"AGENT_RUN_STALE"); f.no_undo_write();
}

#[test]
fn nonempty_directory_is_not_trashed_and_can_be_rechecked_after_user_removes_new_contents() {
    let f=Fixture::new(); f.backend.empty.set(false);
    assert_eq!(f.undo().unwrap_err().code,"AGENT_UNDO_STALE"); f.no_undo_write();
    assert!(f.backend.directory.borrow().is_some());
    assert_eq!(f.ledger.find_receipt_by_idempotency(&f.actions[0].idempotency_key).unwrap().unwrap().status,"succeeded");
    f.backend.empty.set(true); assert_eq!(f.undo().unwrap().run_status,"undone");
}

#[test]
fn directory_listing_error_never_counts_as_empty() {
    let f=Fixture::new(); f.backend.unreadable.set(true);
    assert_eq!(f.undo().unwrap_err().code,"LIST_FAILED"); f.no_undo_write();
}

#[test]
fn renamed_moved_replaced_or_missing_created_directory_is_not_trashed() {
    for change in ["name","parent","type","id","missing"] {
        let f=Fixture::new();
        {
            let mut slot=f.backend.directory.borrow_mut();
            if change=="missing" { *slot=None; }
            else { let dir=slot.as_mut().unwrap(); match change {
                "name"=>dir.name="externally-renamed".into(),"parent"=>dir.parent_id="outside".into(),"type"=>dir.is_dir=false,"id"=>dir.file_id="replacement".into(),_=>unreachable!(),
            }}
        }
        assert_eq!(f.undo().unwrap_err().code,"AGENT_UNDO_STALE","{change}");
        f.no_undo_write(); assert_eq!(f.backend.empty_checks.get(),0);
    }
}

#[test]
fn inverse_id_scope_receipt_and_preexisting_directory_are_bound_to_the_successful_action() {
    for change in ["inverse","scope","receipt","preexisting","missing-verification"] {
        let f=Fixture::new();
        match change {
            "inverse"=>f.ledger.update_action_inverse_op(&f.actions[0].id,&json!({"kind":"trash","fileId":"another-dir"}).to_string()).unwrap(),
            "scope"=>{let scope=json!({"sourceId":"another-source","providerId":"local","driveId":"local","parentId":""});f.ledger.connect().unwrap().execute("UPDATE agent_plan_actions SET target_scope_json=?1 WHERE id=?2",rusqlite::params![scope.to_string(),f.actions[0].id]).unwrap();},
            "receipt"=>{f.ledger.upsert_receipt(&f.actions[0].id,&f.run_id,&f.actions[0].idempotency_key,"succeeded",None,Some("{\"createdId\":\"other-dir\"}"),None).unwrap();},
            "preexisting"=>{f.ledger.upsert_receipt(&f.actions[0].id,&f.run_id,&f.actions[0].idempotency_key,"succeeded",None,Some("{\"path\":\"fixture-dir\",\"existed\":true}"),None).unwrap();},
            "missing-verification"=>{f.ledger.connect().unwrap().execute("UPDATE agent_action_receipts SET verification_json=NULL WHERE action_id=?1",[&f.actions[0].id]).unwrap();},
            _=>unreachable!(),
        }
        assert!(f.undo().is_err(),"{change}"); f.no_undo_write();
    }
}

#[test]
fn stale_run_handle_resolution_is_limited_to_undo_and_still_checks_identity() {
    let f=Fixture::new();let hid=f.actions[1].source_handle_id.as_ref().unwrap();
    assert_eq!(sandbox::resolve_handle(&f.ledger,&f.accounts,&f.library,&f.run_id,hid).unwrap_err().code,"AGENT_RUN_STALE");
    assert!(sandbox::resolve_handle_for_undo(&f.ledger,&f.accounts,&f.library,&f.run_id,hid).is_ok());
    assert_eq!(sandbox::resolve_handle_for_undo(&f.ledger,&f.accounts,&f.library,&f.run_id,"forged-handle").unwrap_err().code,"AGENT_HANDLE_FORBIDDEN");
}

#[test]
fn removed_live_source_blocks_before_any_inverse_write() {
    let f=Fixture::new();
    f.library.connect().unwrap().execute("DELETE FROM sources WHERE id=?1",[&f.source_id]).unwrap();
    assert_eq!(f.undo().unwrap_err().code,"AGENT_IDENTITY_STALE");f.no_undo_write();
}

#[test]
fn default_backend_must_not_assume_unknown_directory_empty() {
    struct NoEmpty<'a>(&'a Backend);
    impl DriveOpBackend for NoEmpty<'_> {
        fn stat_item(&self,h:&AgentResourceHandle)->Result<Option<LiveItemStat>,AppError>{self.0.stat_item(h)}
        fn execute_action(&self,a:&AgentPlanAction,h:Option<&AgentResourceHandle>)->Result<ExecOutcome,AppError>{self.0.execute_action(a,h)}
        fn verify_action_landed(&self,_:&AgentPlanAction,_:Option<&AgentResourceHandle>)->Result<bool,AppError>{Ok(true)}
    }
    let f=Fixture::new();
    assert_eq!(undo_plan_execution(&f.ledger,&f.accounts,&f.library,&NoEmpty(&f.backend),&f.plan_id).unwrap_err().code,"AGENT_UNDO_VERIFY_UNAVAILABLE");
    f.no_undo_write();
}

#[test]
fn live_account_change_during_empty_listing_is_rechecked_before_trash() {
    struct Switch<'a>(&'a Fixture);
    impl DriveOpBackend for Switch<'_> {
        fn stat_item(&self,h:&AgentResourceHandle)->Result<Option<LiveItemStat>,AppError>{self.0.backend.stat_item(h)}
        fn directory_is_empty(&self,_:&AgentResourceHandle)->Result<bool,AppError>{
            self.0.change_live_source_root(true);
            Ok(true)
        }
        fn execute_action(&self,a:&AgentPlanAction,h:Option<&AgentResourceHandle>)->Result<ExecOutcome,AppError>{self.0.backend.execute_action(a,h)}
        fn verify_action_landed(&self,_:&AgentPlanAction,_:Option<&AgentResourceHandle>)->Result<bool,AppError>{Ok(true)}
    }
    let f=Fixture::new();
    assert_eq!(undo_plan_execution(&f.ledger,&f.accounts,&f.library,&Switch(&f),&f.plan_id).unwrap_err().code,"AGENT_IDENTITY_STALE");f.no_undo_write();
}

#[test]
fn created_directory_inverse_cannot_override_original_parent_or_name_with_expected_fields() {
    let f=Fixture::new();
    f.backend.directory.borrow_mut().as_mut().unwrap().name="externally-renamed".into();
    f.ledger.update_action_inverse_op(&f.actions[0].id,&json!({"kind":"trash","fileId":"fixture-dir","expected":{"name":"externally-renamed","parentId":"","isDir":true}}).to_string()).unwrap();
    assert_eq!(f.undo().unwrap_err().code,"AGENT_UNDO_STALE");f.no_undo_write();
}
