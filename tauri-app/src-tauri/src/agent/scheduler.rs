//! NA-P3.5 Beijing-time (UTC+8) declarative Recipe scheduler.
//! Strictly produces pending-approval Diff notifications (`diffOnly: true`) and NEVER executes writes unattended.

use super::{
    ledger::{now_ms, AgentLedger},
    AgentState,
};
use crate::settings::AppError;
use chrono::{DateTime, Duration, FixedOffset, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

const BEIJING_OFFSET_SECS: i32 = 8 * 3600;
const SLOT_GRACE_WINDOW_MS: i64 = 5 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentScheduleDueEvent {
    pub schedule_id: String,
    pub recipe_id: String,
    pub recipe_slug: String,
    pub recipe_title: String,
    pub provider_id: Option<String>,
    pub default_model_tier: String,
    pub scope_json: String,
    pub slot_key: String,
    pub triggered_at: i64,
    /// Hard safety guarantee: scheduled triggers ONLY generate pending-approval Diffs.
    pub diff_only: bool,
    pub manual: bool,
}

fn beijing_offset() -> FixedOffset {
    FixedOffset::east_opt(BEIJING_OFFSET_SECS).expect("UTC+8 fixed offset is valid")
}

/// Parse a JSON array of Beijing-time `"HH:MM"` slots (1..=24 slots, sorted & deduplicated).
pub fn parse_beijing_slots(cron_slots_json: &str) -> Result<Vec<(u32, u32)>, AppError> {
    let raw: Vec<String> = serde_json::from_str(cron_slots_json)
        .map_err(|_| AppError::new("AGENT_SCHEDULE", "定时槽位必须是 [\"HH:MM\"] 格式的 JSON 数组", false))?;
    if raw.is_empty() || raw.len() > 24 {
        return Err(AppError::new(
            "AGENT_SCHEDULE",
            "每个定时任务必须配置 1 至 24 个北京时间时点（HH:MM）",
            false,
        ));
    }
    let mut slots = Vec::with_capacity(raw.len());
    for entry in raw {
        let trimmed = entry.trim();
        let parts: Vec<&str> = trimmed.split(':').collect();
        if parts.len() != 2 || parts[0].len() != 2 || parts[1].len() != 2 {
            return Err(AppError::new(
                "AGENT_SCHEDULE",
                &format!("无效的北京时间时点：{trimmed}（需为 HH:MM）"),
                false,
            ));
        }
        let hour: u32 = parts[0]
            .parse()
            .map_err(|_| AppError::new("AGENT_SCHEDULE", "时点小时无效", false))?;
        let minute: u32 = parts[1]
            .parse()
            .map_err(|_| AppError::new("AGENT_SCHEDULE", "时点分钟无效", false))?;
        if hour > 23 || minute > 59 {
            return Err(AppError::new(
                "AGENT_SCHEDULE",
                &format!("北京时间时点超出范围：{trimmed}"),
                false,
            ));
        }
        slots.push((hour, minute));
    }
    slots.sort_unstable();
    slots.dedup();
    Ok(slots)
}

/// Normalize slots into canonical JSON array `["09:00","21:30"]`.
pub fn normalize_beijing_slots_json(cron_slots_json: &str) -> Result<(String, Vec<(u32, u32)>), AppError> {
    let slots = parse_beijing_slots(cron_slots_json)?;
    let formatted: Vec<String> = slots
        .iter()
        .map(|(h, m)| format!("{h:02}:{m:02}"))
        .collect();
    let json = serde_json::to_string(&formatted)
        .map_err(|_| AppError::new("AGENT_SCHEDULE", "定时槽位序列化失败", false))?;
    Ok((json, slots))
}

/// Compute the next Beijing-time trigger timestamp (Unix ms) strictly after `after_ms`.
pub fn compute_next_slot_ms(slots: &[(u32, u32)], after_ms: i64) -> Option<i64> {
    if slots.is_empty() {
        return None;
    }
    let tz = beijing_offset();
    let dt = DateTime::from_timestamp_millis(after_ms)?.with_timezone(&tz);
    let today = dt.date_naive();
    for (hour, minute) in slots {
        if let Some(time) = NaiveTime::from_hms_opt(*hour, *minute, 0) {
            if let Some(candidate) = tz.from_local_datetime(&today.and_time(time)).single() {
                let ts = candidate.timestamp_millis();
                if ts > after_ms {
                    return Some(ts);
                }
            }
        }
    }
    let tomorrow = today + Duration::days(1);
    let (first_h, first_m) = slots[0];
    let time = NaiveTime::from_hms_opt(first_h, first_m, 0)?;
    tz.from_local_datetime(&tomorrow.and_time(time))
        .single()
        .map(|c| c.timestamp_millis())
}

/// Check if a Beijing-time slot is due within the catch-up window and has not yet been claimed.
fn find_due_slot(
    slots: &[(u32, u32)],
    now: i64,
    last_slot_key: Option<&str>,
) -> Option<(String, i64)> {
    let tz = beijing_offset();
    let dt = DateTime::from_timestamp_millis(now)?.with_timezone(&tz);
    let today = dt.date_naive();
    let date_label = today.format("%Y-%m-%d").to_string();

    // Check most recent matching slot in today's schedule (or previous day's 23:55..23:59 if just past midnight).
    let mut matched: Option<(String, i64)> = None;
    for day_offset in [-1i64, 0i64] {
        let day = today + Duration::days(day_offset);
        let day_str = if day_offset == 0 {
            date_label.clone()
        } else {
            day.format("%Y-%m-%d").to_string()
        };
        for (hour, minute) in slots {
            let Some(time) = NaiveTime::from_hms_opt(*hour, *minute, 0) else {
                continue;
            };
            let Some(candidate) = tz.from_local_datetime(&day.and_time(time)).single() else {
                continue;
            };
            let slot_ms = candidate.timestamp_millis();
            let elapsed = now - slot_ms;
            if (0..=SLOT_GRACE_WINDOW_MS).contains(&elapsed) {
                let key = format!("{day_str}@{hour:02}:{minute:02}+08:00");
                if last_slot_key != Some(key.as_str()) {
                    matched = Some((key, slot_ms));
                }
            }
        }
    }
    matched
}

/// Pure, testable scheduler sweep: claims all currently due schedules atomically in SQLite
/// and returns pending-approval Diff events (never writes to any cloud/local drive).
pub fn collect_due_events(
    ledger: &AgentLedger,
    now: i64,
) -> Result<Vec<AgentScheduleDueEvent>, AppError> {
    let schedules = ledger.list_schedules()?;
    let mut events = Vec::new();
    for schedule in schedules {
        if !schedule.enabled {
            continue;
        }
        let Ok(slots) = parse_beijing_slots(&schedule.cron_slots_json) else {
            continue;
        };
        let next_run_at = compute_next_slot_ms(&slots, now);
        if let Some((slot_key, _slot_ms)) =
            find_due_slot(&slots, now, schedule.last_slot_key.as_deref())
        {
            if ledger.claim_due_schedule_slot(&schedule.id, &slot_key, now, next_run_at)? {
                if let Some(recipe) = ledger.get_recipe(&schedule.recipe_id)? {
                    events.push(AgentScheduleDueEvent {
                        schedule_id: schedule.id,
                        recipe_id: recipe.id,
                        recipe_slug: recipe.slug,
                        recipe_title: recipe.title,
                        provider_id: recipe.provider_id,
                        default_model_tier: recipe.default_model_tier,
                        scope_json: schedule.scope_json,
                        slot_key,
                        triggered_at: now,
                        diff_only: true,
                        manual: false,
                    });
                }
            }
        } else if schedule.next_run_at != next_run_at {
            let _ = ledger.update_schedule_next_run(&schedule.id, next_run_at);
        }
    }
    Ok(events)
}

/// Background Tokio loop tick: emits pending-approval Diff notifications to `main` window & OS notification center.
pub async fn poll(app: &tauri::AppHandle) -> Result<(), AppError> {
    let agent = app.state::<AgentState>();
    let due = collect_due_events(&agent.ledger, now_ms())?;
    for event in due {
        let _ = app.emit_to("main", "agent:schedule-due", &event);
        let body = format!(
            "定时巡检「{}」已就绪（仅生成待审批 Diff，需您确认后才会执行）",
            event.recipe_title
        );
        let _ = app
            .notification()
            .builder()
            .title("BoxPlayer 网盘助手")
            .body(&body)
            .show();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::ledger::{UpsertRecipeInput, UpsertScheduleInput};

    fn bj_ms(year: i32, month: u32, day: u32, hour: u32, min: u32, sec: u32) -> i64 {
        beijing_offset()
            .with_ymd_and_hms(year, month, day, hour, min, sec)
            .single()
            .unwrap()
            .timestamp_millis()
    }

    #[test]
    fn parses_valid_beijing_slots_and_rejects_malformed() {
        let (norm, slots) = normalize_beijing_slots_json(r#"["21:30","09:00","09:00"]"#).unwrap();
        assert_eq!(norm, r#"["09:00","21:30"]"#);
        assert_eq!(slots, vec![(9, 0), (21, 30)]);

        for invalid in [
            "[]",
            r#"["9:00"]"#,
            r#"["24:00"]"#,
            r#"["12:60"]"#,
            r#"["not-a-time"]"#,
            "not-json",
        ] {
            assert!(parse_beijing_slots(invalid).is_err(), "should reject {invalid}");
        }
    }

    #[test]
    fn computes_next_slot_across_beijing_midnight() {
        let slots = vec![(9, 0), (21, 30)];
        let morning = bj_ms(2026, 11, 19, 8, 59, 0);
        assert_eq!(
            compute_next_slot_ms(&slots, morning),
            Some(bj_ms(2026, 11, 19, 9, 0, 0))
        );

        let late_night = bj_ms(2026, 11, 19, 22, 0, 0);
        assert_eq!(
            compute_next_slot_ms(&slots, late_night),
            Some(bj_ms(2026, 11, 20, 9, 0, 0))
        );
    }

    #[test]
    fn claims_due_slot_once_across_restarts_and_emits_diff_only_events() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();

        let recipe = ledger
            .upsert_recipe(&UpsertRecipeInput {
                id: None,
                slug: "nightly-hygiene".into(),
                title: "每晚资产体检".into(),
                description: "检测重复文件并生成待审批 Diff".into(),
                schema_json: r#"{"directAction":"recipe_hygiene"}"#.into(),
                default_model_tier: Some("fast".into()),
                provider_id: Some("fast-byok".into()),
                allowed_tools_json: r#"["recipe_hygiene_scan"]"#.into(),
            })
            .unwrap();

        let enabled_schedule = ledger
            .upsert_schedule(
                &UpsertScheduleInput {
                    id: None,
                    recipe_id: recipe.id.clone(),
                    scope_json: r#"{"sourceId":"acc_1","folderId":"0"}"#.into(),
                    cron_slots_json: r#"["09:00","21:00"]"#.into(),
                    enabled: Some(true),
                },
                None,
            )
            .unwrap();

        // Disabled schedule should never fire
        let _disabled = ledger
            .upsert_schedule(
                &UpsertScheduleInput {
                    id: None,
                    recipe_id: recipe.id.clone(),
                    scope_json: r#"{"sourceId":"acc_2","folderId":"0"}"#.into(),
                    cron_slots_json: r#"["09:00"]"#.into(),
                    enabled: Some(false),
                },
                None,
            )
            .unwrap();

        // Before 09:00 Beijing time -> nothing fires
        let before = bj_ms(2026, 11, 19, 8, 59, 30);
        assert!(collect_due_events(&ledger, before).unwrap().is_empty());

        // At 09:01 Beijing time -> fires exactly once with diff_only = true and recipe provider_id
        let at_slot = bj_ms(2026, 11, 19, 9, 1, 0);
        let first = collect_due_events(&ledger, at_slot).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].schedule_id, enabled_schedule.id);
        assert_eq!(first[0].provider_id.as_deref(), Some("fast-byok"));
        assert!(first[0].diff_only);
        assert_eq!(first[0].slot_key, "2026-11-19@09:00+08:00");

        // Reopen ledger (simulating app restart) within the same 5m grace window -> MUST NOT fire again!
        let reopened = AgentLedger::open(dir.path()).unwrap();
        let second = collect_due_events(&reopened, bj_ms(2026, 11, 19, 9, 2, 0)).unwrap();
        assert!(second.is_empty());

        // Evening slot 21:00 Beijing time -> fires once for the new slot
        let evening = collect_due_events(&reopened, bj_ms(2026, 11, 19, 21, 0, 10)).unwrap();
        assert_eq!(evening.len(), 1);
        assert_eq!(evening[0].slot_key, "2026-11-19@21:00+08:00");

        // Built-in recipes cannot be deleted; custom recipe can be deleted cleanly
        assert!(reopened.delete_recipe("builtin_doc_insight").is_err());
        assert!(reopened.delete_recipe(&recipe.id).unwrap());
    }
}
