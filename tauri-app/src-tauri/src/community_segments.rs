use crate::{AppError, ShellState};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::State;
use url::Url;

const MAX_DURATION_MS: u64 = 86_400_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lookup {
    #[serde(default)]
    tvdb_id: u64,
    #[serde(default)]
    tmdb_id: Option<u64>,
    #[serde(default)]
    imdb_id: Option<String>,
    duration_ms: u64,
    season: Option<u32>,
    episode: Option<u32>,
    episode_id: Option<u64>,
    mapping: Option<String>,
}

fn normalized_imdb_id(value: Option<&str>) -> Option<String> {
    let trimmed = value?.trim().to_ascii_lowercase();
    let digits = trimmed.strip_prefix("tt")?;
    (!digits.is_empty() && digits.len() <= 12 && digits.bytes().all(|b| b.is_ascii_digit()))
        .then_some(trimmed)
}

impl Lookup {
    fn url(&self) -> Option<Url> {
        if !(1..=MAX_DURATION_MS).contains(&self.duration_ms) {
            return None;
        }
        let mut endpoint = Url::parse("https://api.theintrodb.org/v4/media").ok()?;
        if self.tvdb_id > 0 {
            endpoint
                .query_pairs_mut()
                .append_pair("tvdb_id", &self.tvdb_id.to_string());
        } else if let Some(tmdb_id) = self.tmdb_id.filter(|id| *id > 0) {
            endpoint
                .query_pairs_mut()
                .append_pair("tmdb_id", &tmdb_id.to_string());
        } else if let Some(imdb_id) = normalized_imdb_id(self.imdb_id.as_deref()) {
            endpoint.query_pairs_mut().append_pair("imdb_id", &imdb_id);
        } else {
            return None;
        }
        let mut query = endpoint.query_pairs_mut();
        query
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
#[serde(rename_all = "camelCase")]
pub struct Segment {
    kind: &'static str,
    start: f64,
    end: f64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    is_to_end: bool,
}

impl Response {
    fn segments(self, lookup: &Lookup) -> Vec<Segment> {
        let expected_type = if lookup.season.is_some() {
            "tv"
        } else {
            "movie"
        };
        if self.tvdb_id == 0
            || (lookup.tvdb_id > 0 && self.tvdb_id != lookup.tvdb_id)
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
                if kind == "outro" && span.end_ms.is_none() {
                    if let Some(start) = span.start_ms.filter(|s| *s > 0 && *s < lookup.duration_ms) {
                        segments.push(Segment {
                            kind,
                            start: start as f64 / 1000.0,
                            end: lookup.duration_ms as f64 / 1000.0,
                            is_to_end: true,
                        });
                    }
                    continue;
                }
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
                    is_to_end: false,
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
    lookup_segments(&state, lookup).await
}

#[tauri::command]
pub async fn catalog_community_segment_lookup(
    state: State<'_, ShellState>,
    backend: State<'_, crate::commands::Backend>,
    source_id: String,
    file_id: String,
    duration_ms: u64,
) -> Result<Vec<Segment>, AppError> {
    if !enabled(&state)? || !(1..=MAX_DURATION_MS).contains(&duration_ms) {
        return Ok(Vec::new());
    }
    let library = backend.library.clone();
    let metadata = tauri::async_runtime::spawn_blocking(move || {
        crate::catalog::community_identity(&library, &source_id, &file_id)
    }).await.map_err(|_| AppError::new("CATALOG_STORAGE", "无法读取媒体库", true))??;
    let Some(lookups) = metadata.as_ref().map(|item| catalog_lookups(item, duration_ms)) else {
        return Ok(Vec::new());
    };
    for lookup in lookups {
        let segments = lookup_segments(&state, lookup).await?;
        if !segments.is_empty() {
            return Ok(segments);
        }
    }
    Ok(Vec::new())
}

fn positive_u64(value: &serde_json::Value) -> Option<u64> {
    if let Some(num) = value.as_u64() {
        return (num > 0).then_some(num);
    }
    value
        .as_str()
        .map(str::trim)
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|num| *num > 0)
}

fn catalog_lookups(item: &serde_json::Value, duration_ms: u64) -> Vec<Lookup> {
    let media_type = match item["type"].as_str() {
        Some(value) => value,
        None => return Vec::new(),
    };
    if let Some(tvdb_id) = item["communityTvdbId"]
        .as_str()
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|id| *id > 0)
    {
        return match media_type {
            "movie" => vec![Lookup {
                tvdb_id,
                tmdb_id: None,
                imdb_id: None,
                duration_ms,
                season: None,
                episode: None,
                episode_id: None,
                mapping: None,
            }],
            "tv" => {
                let Some(season) = item["seasonNumber"].as_u64().and_then(|v| u32::try_from(v).ok()) else {
                    return Vec::new();
                };
                let Some(episode) = item["episodeNumber"]
                    .as_u64()
                    .and_then(|v| u32::try_from(v).ok())
                    .filter(|number| *number > 0)
                else {
                    return Vec::new();
                };
                vec![Lookup {
                    tvdb_id,
                    tmdb_id: None,
                    imdb_id: None,
                    duration_ms,
                    season: Some(season),
                    episode: Some(episode),
                    episode_id: None,
                    mapping: Some("default".into()),
                }]
            }
            _ => Vec::new(),
        };
    }
    let (season, episode, mapping) = match media_type {
        "movie" => (None, None, None),
        "tv" => {
            let Some(season) = item["seasonNumber"].as_u64().and_then(|v| u32::try_from(v).ok()) else {
                return Vec::new();
            };
            let Some(episode) = item["episodeNumber"]
                .as_u64()
                .and_then(|v| u32::try_from(v).ok())
                .filter(|number| *number > 0)
            else {
                return Vec::new();
            };
            (Some(season), Some(episode), Some("default".to_string()))
        }
        _ => return Vec::new(),
    };
    let mut lookups = Vec::new();
    if let Some(tmdb_id) = positive_u64(&item["tmdbId"]) {
        lookups.push(Lookup {
            tvdb_id: 0,
            tmdb_id: Some(tmdb_id),
            imdb_id: None,
            duration_ms,
            season,
            episode,
            episode_id: None,
            mapping: mapping.clone(),
        });
    }
    let imdb = normalized_imdb_id(
        item["imdbId"]
            .as_str()
            .or_else(|| item["originalMetadata"]["imdbId"].as_str()),
    );
    if let Some(imdb_id) = imdb {
        lookups.push(Lookup {
            tvdb_id: 0,
            tmdb_id: None,
            imdb_id: Some(imdb_id),
            duration_ms,
            season,
            episode,
            episode_id: None,
            mapping,
        });
    }
    lookups
}

#[cfg(test)]
fn catalog_lookup(item: &serde_json::Value, duration_ms: u64) -> Option<Lookup> {
    catalog_lookups(item, duration_ms).into_iter().next()
}

async fn lookup_segments(state: &ShellState, lookup: Lookup) -> Result<Vec<Segment>, AppError> {
    if !enabled(state)? {
        return Ok(Vec::new());
    }
    let Some(url) = lookup.url() else {
        return Ok(Vec::new());
    };
    let Some(response) = fetch(url).await else {
        return Ok(Vec::new());
    };
    if !enabled(state)? {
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
    fn catalog_lookup_requires_saved_identity_for_the_same_source_and_file() {
        let dir = tempfile::tempdir().unwrap();
        let library = crate::storage::Library::open(dir.path()).unwrap();
        let mut catalog = crate::catalog::Catalog::default();
        catalog.items = vec![
            serde_json::json!({"id":"1","sourceId":"first","fileId":"video","type":"movie","communityTvdbId":"42"}),
            serde_json::json!({"id":"2","sourceId":"other","fileId":"video","type":"tv","seasonNumber":3,"episodeNumber":2,"communityTvdbId":"654"}),
        ];
        let mut saved = crate::catalog::save(&library, 0, catalog).unwrap();
        let row = crate::catalog::community_identity(&library, "other", "video").unwrap().unwrap();
        let lookup = catalog_lookup(&row, 120_000).unwrap();
        assert_eq!(lookup.tvdb_id, 654);
        assert_eq!(lookup.duration_ms, 120_000);
        assert_eq!(lookup.season, Some(3));
        assert_eq!(lookup.episode, Some(2));
        assert!(crate::catalog::community_identity(&library, "other", "wrong").unwrap().is_none());
        let movie_lookups = catalog_lookups(
            &serde_json::json!({"type":"movie","tmdbId":42,"imdbId":"tt0133093"}),
            120_000,
        );
        assert_eq!(movie_lookups.len(), 2);
        assert_eq!(movie_lookups[0].tmdb_id, Some(42));
        assert!(movie_lookups[0].url().unwrap().query_pairs().any(|(k, v)| k == "tmdb_id" && v == "42"));
        assert_eq!(movie_lookups[1].imdb_id.as_deref(), Some("tt0133093"));
        assert!(movie_lookups[1].url().unwrap().query_pairs().any(|(k, v)| k == "imdb_id" && v == "tt0133093"));
        assert!(catalog_lookup(&serde_json::json!({"type":"movie","tmdbId":-42}), 120_000).is_none());
        let tv_tmdb = catalog_lookup(&serde_json::json!({"type":"tv","tmdbId":42,"seasonNumber":3,"episodeNumber":1}), 120_000).unwrap();
        assert_eq!(tv_tmdb.tmdb_id, Some(42));
        assert!(tv_tmdb.url().unwrap().query_pairs().any(|(k, v)| k == "tmdb_id" && v == "42"));
        assert!(catalog_lookup(&serde_json::json!({"type":"tv","communityTvdbId":"42","seasonNumber":3}), 120_000).is_none());
        saved.items.push(serde_json::json!({"id":"3","sourceId":"other","fileId":"video","type":"movie","communityTvdbId":"32"}));
        crate::catalog::save(&library, saved.revision, saved).unwrap();
        assert!(crate::catalog::community_identity(&library, "other", "video").unwrap().is_none());
    }

    #[test]
    fn validates_group_and_media_identity_and_preserves_open_credits() {
        let mut lookup = Lookup {
            tvdb_id: 81189,
            tmdb_id: None,
            imdb_id: None,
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
                    end: 12.0,
                    is_to_end: false,
                },
                Segment {
                    kind: "outro",
                    start: 3400.0,
                    end: 3410.0,
                    is_to_end: false,
                },
                Segment {
                    kind: "outro",
                    start: 3432.904,
                    end: 3471.93,
                    is_to_end: true,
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
