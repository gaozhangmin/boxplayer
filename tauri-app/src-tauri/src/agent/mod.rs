//! NA-P1 Netdisk Agent authoritative control plane on SQLite (`agent_ledger.db`).
//! Credentials never enter this module; tokens remain strictly inside `accounts` / `vault`.

pub mod commands;
pub mod executor;
pub mod hashing;
pub mod indexer;
pub mod ledger;
pub mod mcp_server;
pub mod middleware;
pub mod operator;
pub mod relay;
pub mod sandbox;
pub mod scheduler;
pub mod share_import;

use crate::settings::AppError;
use std::{
    collections::HashMap,
    path::Path,
    sync::Mutex,
};
use tokio_util::sync::CancellationToken;

pub struct AgentState {
    pub ledger: ledger::AgentLedger,
    pub budget: middleware::RunBudgetTracker,
    pub mcp: mcp_server::McpServerController,
    active_runs: Mutex<HashMap<String, CancellationToken>>,
}

impl AgentState {
    pub fn open(directory: &Path) -> Result<Self, AppError> {
        let ledger = ledger::AgentLedger::open(directory)?;
        let _recovered = ledger.recover_interrupted_runs()?;
        Ok(Self {
            ledger,
            budget: middleware::RunBudgetTracker::default(),
            mcp: mcp_server::McpServerController::new(),
            active_runs: Mutex::new(HashMap::new()),
        })
    }

    pub fn register_run_token(&self, run_id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        if let Ok(mut guard) = self.active_runs.lock() {
            guard.insert(run_id.to_string(), token.clone());
        }
        token
    }

    pub fn cancel_run_token(&self, run_id: &str) {
        if let Ok(mut guard) = self.active_runs.lock() {
            if let Some(token) = guard.remove(run_id) {
                token.cancel();
            }
        }
    }

    pub fn clear_run_token(&self, run_id: &str) {
        if let Ok(mut guard) = self.active_runs.lock() {
            guard.remove(run_id);
        }
    }
}
