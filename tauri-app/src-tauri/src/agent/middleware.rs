use crate::settings::AppError;
use std::{
    collections::HashMap,
    fs,
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

const DEFAULT_MAX_WRITE_OPS_PER_RUN: usize = 100;
const MIN_OP_INTERVAL: Duration = Duration::from_millis(50);

const READONLY_PROVIDERS: &[&str] = &["webdav", "alist", "jellyfin", "emby", "plex"];
const WRITE_ACTION_KINDS: &[&str] = &["mkdir", "move", "rename", "trash", "import_share"];

pub fn check_provider_capability(provider_id: &str, action_kind: &str) -> Result<(), AppError> {
    let p = provider_id.trim().to_ascii_lowercase();
    if READONLY_PROVIDERS.contains(&p.as_str()) && WRITE_ACTION_KINDS.contains(&action_kind) {
        return Err(AppError::new(
            "AGENT_CAPABILITY_DENIED",
            &format!("{provider_id} 为只读来源，禁止执行 {action_kind} 写入操作"),
            false,
        ));
    }
    Ok(())
}

pub struct RunBudgetTracker {
    max_ops: usize,
    min_interval: Duration,
    counts: Mutex<HashMap<String, usize>>,
    last_op_at: Mutex<HashMap<String, Instant>>,
}

impl Default for RunBudgetTracker {
    fn default() -> Self {
        Self::new(DEFAULT_MAX_WRITE_OPS_PER_RUN, MIN_OP_INTERVAL)
    }
}

impl RunBudgetTracker {
    pub fn new(max_ops: usize, min_interval: Duration) -> Self {
        Self {
            max_ops,
            min_interval,
            counts: Mutex::new(HashMap::new()),
            last_op_at: Mutex::new(HashMap::new()),
        }
    }

    pub fn consume_write_budget(&self, run_id: &str) -> Result<usize, AppError> {
        let mut counts = self
            .counts
            .lock()
            .map_err(|_| AppError::new("AGENT_INTERNAL", "预算锁不可用", true))?;
        let current = counts.get(run_id).copied().unwrap_or(0);
        if current >= self.max_ops {
            return Err(AppError::new(
                "AGENT_BUDGET_EXCEEDED",
                &format!("单次任务写操作已达上限（{} 次），已自动拦截", self.max_ops),
                false,
            ));
        }
        let next = current + 1;
        counts.insert(run_id.to_string(), next);
        drop(counts);

        if !self.min_interval.is_zero() {
            let mut last = self
                .last_op_at
                .lock()
                .map_err(|_| AppError::new("AGENT_INTERNAL", "限流锁不可用", true))?;
            if let Some(prev) = last.get(run_id).copied() {
                let elapsed = prev.elapsed();
                if elapsed < self.min_interval {
                    std::thread::sleep(self.min_interval - elapsed);
                }
            }
            last.insert(run_id.to_string(), Instant::now());
        }
        Ok(next)
    }
}

pub fn resolve_local_scoped_path(
    root: &Path,
    relative_path: &str,
    allow_root: bool,
) -> Result<PathBuf, AppError> {
    if (!allow_root && relative_path.is_empty())
        || relative_path.contains('\\')
        || relative_path.contains('\0')
    {
        return Err(AppError::new("AGENT_PATH_FORBIDDEN", "非法的本地相对路径", false));
    }
    let rel = Path::new(relative_path);
    if rel.components().any(|part| !matches!(part, Component::Normal(_))) {
        return Err(AppError::new(
            "AGENT_PATH_FORBIDDEN",
            "禁止目录穿越或绝对路径",
            false,
        ));
    }
    let canonical_root = root
        .canonicalize()
        .map_err(|_| AppError::new("AGENT_PATH_FORBIDDEN", "本地根目录不可用", false))?;
    let mut current = canonical_root.clone();
    for part in rel.components() {
        current.push(part);
        let meta = fs::symlink_metadata(&current)
            .map_err(|_| AppError::new("AGENT_PATH_MISSING", "目标本地路径不存在", false))?;
        if meta.file_type().is_symlink() {
            return Err(AppError::new(
                "AGENT_PATH_FORBIDDEN",
                "安全策略禁止跟随符号链接",
                false,
            ));
        }
    }
    let canonical_target = current
        .canonicalize()
        .map_err(|_| AppError::new("AGENT_PATH_FORBIDDEN", "无法解析目标本地路径", false))?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err(AppError::new(
            "AGENT_PATH_FORBIDDEN",
            "路径越界，已拦截",
            false,
        ));
    }
    Ok(canonical_target)
}

pub fn redact_secrets(raw: &str) -> String {
    let mut out = raw.to_string();
    for prefix in ["Bearer ", "bearer ", "token=", "cookie=", "authorization=", "secret=", "password="] {
        let mut cursor = 0;
        while cursor < out.len() {
            let Some(rel) = out[cursor..].find(prefix) else {
                break;
            };
            let start = cursor + rel + prefix.len();
            let end = out[start..]
                .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | '&'))
                .map(|o| start + o)
                .unwrap_or(out.len());
            out.replace_range(start..end, "[REDACTED]");
            cursor = start + "[REDACTED]".len();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn denies_writes_on_readonly_providers_and_allows_reads() {
        assert!(check_provider_capability("webdav", "rename").is_err());
        assert!(check_provider_capability("alist", "trash").is_err());
        assert!(check_provider_capability("quark", "rename").is_ok());
        assert!(check_provider_capability("webdav", "list").is_ok());
    }

    #[test]
    fn enforces_per_run_write_budget() {
        let tracker = RunBudgetTracker::new(2, Duration::ZERO);
        assert_eq!(tracker.consume_write_budget("r1").unwrap(), 1);
        assert_eq!(tracker.consume_write_budget("r1").unwrap(), 2);
        let err = tracker.consume_write_budget("r1").unwrap_err();
        assert_eq!(err.code, "AGENT_BUDGET_EXCEEDED");
    }

    #[test]
    fn blocks_local_path_traversal_and_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("movies");
        fs::create_dir_all(&sub).unwrap();
        assert!(resolve_local_scoped_path(dir.path(), "movies", false).is_ok());
        assert_eq!(
            resolve_local_scoped_path(dir.path(), "../etc/passwd", false)
                .unwrap_err()
                .code,
            "AGENT_PATH_FORBIDDEN"
        );
        assert_eq!(
            resolve_local_scoped_path(dir.path(), "a\\b", false)
                .unwrap_err()
                .code,
            "AGENT_PATH_FORBIDDEN"
        );
    }

    #[test]
    fn redacts_bearer_tokens_and_credentials_without_looping() {
        let masked = redact_secrets("timeout Bearer tok_secret_123&cookie=sess_xyz; ok");
        assert!(!masked.contains("tok_secret_123"));
        assert!(!masked.contains("sess_xyz"));
        assert!(masked.contains("Bearer [REDACTED]"));
        assert!(masked.contains("cookie=[REDACTED]"));
    }
}
