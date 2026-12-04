use crate::{AppError, ShellState};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::State;
use url::Url;

const MAX_DURATION_MS: u64 = 86_400_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lookup {
    tvdb_id: u64,
    duration_ms: u64,
    season: Option<u32>,
    episode: Option<u32>,
    episode_id: Option<u64>,
    mapping: Option<String>,
}

impl Lookup {
    fn url(&self) -> Option<Url> {
        if self.tvdb_id == 0 || !(1..=MAX_DURATION_MS).contains(&self.duration_ms) {
            return None;
        }
        let mut endpoint = Url::parse("https://api.theintrodb.org/v4/media").ok()?;
        let mut query = endpoint.query_pairs_mut();
        query
            .append_pair("tvdb_id", &self.tvdb_id.to_string())
            .append_pair("duration_ms", &self.duration_ms.to_string())
            .append_pair("details", "true")
            .append_pair("merge_unknown", "false");
        match (self.season, self.episode, self.mapping.as_deref()) {
            (Some(season), Some(episode), Some(mapping))
                if matches!(
                    mapping,
                    "default" | "official" | "dvd" | "alternate" | "absolute" | "regional"
                ) =>
            {
                query
                    .append_pair("season", &season.to_string())
                    .append_pair("episode", &episode.to_string())
                    .append_pair("mapping", mapping);
                if let Some(id) = self.episode_id.filter(|id| *id > 0) {
                    query.append_pair("tvdb_episode_id", &id.to_string());
                }
            }
            (None, None, None) if self.episode_id.is_none() => (),
            _ => return None,
        }
        drop(query);
        Some(endpoint)
    }
}

#[derive(Deserialize)]
struct Span {
    start_ms: Option<u64>,
    end_ms: Option<u64>,
}

#[derive(Deserialize)]
struct Response {
    tvdb_id: u64,
    #[serde(rename = "type")]
    media_type: String,
    season: Option<u32>,
    episode: Option<u32>,
    group_duration_ms: Option<u64>,
    #[serde(default)]
    intro: Vec<Span>,
    #[serde(default)]
    recap: Vec<Span>,
    #[serde(default)]
    credits: Vec<Span>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Segment {
    kind: &'static str,
    start: f64,
    end: f64,
}

impl Response {
    fn segments(self, lookup: &Lookup) -> Vec<Segment> {
        let expected_type = if lookup.season.is_some() {
            "tv"
        } else {
            "movie"
        };
        if self.tvdb_id != lookup.tvdb_id
            || self.media_type != expected_type
            || self.season != lookup.season
            || self.episode != lookup.episode
            || !self.group_duration_ms.is_some_and(|ms| {
                (1..=MAX_DURATION_MS).contains(&ms) && ms.abs_diff(lookup.duration_ms) <= 30_000
            })
        {
            return Vec::new();
        }
        let mut segments = Vec::new();
        for (kind, spans) in [
            ("intro", self.intro),
            ("recap", self.recap),
            ("outro", self.credits),
        ] {
            for span in spans {
                let Some(start) = span.start_ms.or((kind != "outro").then_some(0)) else {
                    continue;
                };
                let Some(end) = span
                    .end_ms
                    .filter(|end| *end > start && *end <= lookup.duration_ms)
                else {
                    continue;
                };
                segments.push(Segment {
                    kind,
                    start: start as f64 / 1000.0,
                    end: end as f64 / 1000.0,
                });
            }
        }
        segments.sort_by(|a, b| {
            a.start
                .total_cmp(&b.start)
                .then_with(|| a.end.total_cmp(&b.end))
                .then(a.kind.cmp(b.kind))
        });
        segments.dedup();
        segments
    }
}

fn enabled(state: &ShellState) -> Result<bool, AppError> {
    Ok(state
        .store
        .lock()
        .map_err(|_| crate::poisoned())?
        .current
        .playback_preferences
        .community_segments)
}

#[tauri::command]
pub async fn community_segment_lookup(
    state: State<'_, ShellState>,
    lookup: Lookup,
) -> Result<Vec<Segment>, AppError> {
    if !enabled(&state)? {
        return Ok(Vec::new());
    }
    let Some(url) = lookup.url() else {
        return Ok(Vec::new());
    };
    let Some(response) = fetch(url).await else {
        return Ok(Vec::new());
    };
    if !enabled(&state)? {
        return Ok(Vec::new());
    }
    Ok(response.segments(&lookup))
}

async fn fetch(url: Url) -> Option<Response> {
    let client = crate::network_proxy::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(7))
        .user_agent("BoxPlayer")
        .build()
        .ok()?;
    let mut response = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await
        .ok()?;
    if response.status() != reqwest::StatusCode::OK {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > 128_000 {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_group_and_media_identity_and_preserves_open_credits() {
        let mut lookup = Lookup {
            tvdb_id: 81189,
            duration_ms: 3_471_930,
            season: Some(1),
            episode: Some(1),
            episode_id: Some(349232),
            mapping: Some("official".into()),
        };
        let query = lookup.url().unwrap();
        assert!(query
            .query_pairs()
            .any(|(key, value)| key == "tvdb_episode_id" && value == "349232"));
        assert!(query
            .query_pairs()
            .any(|(key, value)| key == "merge_unknown" && value == "false"));
        let body = r#"{"tvdb_id":81189,"type":"tv","season":1,"episode":1,"group_duration_ms":3500000,
            "intro":[{"start_ms":null,"end_ms":12000}],
            "credits":[{"start_ms":3400000,"end_ms":3410000},{"start_ms":3432904,"end_ms":null},
                      {"start_ms":3460000,"end_ms":3500000}]}"#;
        let parse = || serde_json::from_str::<Response>(body).unwrap();
        assert_eq!(
            parse().segments(&lookup),
            [
                Segment {
                    kind: "intro",
                    start: 0.0,
                    end: 12.0
                },
                Segment {
                    kind: "outro",
                    start: 3400.0,
                    end: 3410.0
                },
            ]
        );
        lookup.duration_ms = 3_100_000;
        assert!(parse().segments(&lookup).is_empty());
        lookup.duration_ms = 3_471_930;
        lookup.episode = Some(2);
        assert!(parse().segments(&lookup).is_empty());
    }
}
