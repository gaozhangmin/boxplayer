//! Native media-server playback negotiation keeps server-supplied credential URLs private.
use crate::{
    accounts::{Account, Accounts},
    gateway::{Gateway, Headers, HttpRequest, HttpResponse, ResolvedMedia},
    prepared_media::PreparedMedia,
    settings::{AppError, ServerPlaybackSettings},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{sync::Arc, time::Instant};
fn error(message: &str) -> AppError {
    AppError::new("SERVER_PLAYBACK", message, false)
}
fn owner(accounts: &Accounts, id: &str) -> Result<Account, AppError> {
    accounts
        .list()?
        .into_iter()
        .find(|a| a.id == id && matches!(a.provider_id.as_str(), "jellyfin" | "emby" | "plex"))
        .ok_or_else(|| error("媒体服务器账号不存在"))
}
fn endpoint(account: &Account, path: &str) -> String {
    format!(
        "{}/{}",
        account.base_url.trim_end_matches('/'),
        path.trim_start_matches('/')
    )
}
async fn api_response(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    account: &Account,
    request_id: String,
    method: &str,
    url: String,
    body: Option<Value>,
) -> Result<HttpResponse, AppError> {
    let mut request = HttpRequest {
        request_id,
        provider_id: account.provider_id.clone(),
        account_id: account.id.clone(),
        method: method.into(),
        url,
        headers: if body.is_some() {
            Headers::from([
                ("Content-Type".into(), "application/json".into()),
                ("Accept".into(), "application/json".into()),
            ])
        } else {
            Headers::from([("Accept".into(), "application/json".into())])
        },
        body: body.map(|value| serde_json::to_vec(&value).unwrap()),
        timeout_ms: Some(30000),
        proxy: None,
    };
    accounts.authorize(&mut request)?;
    gateway.request(request).await
}

fn require_api_success(account: &Account, response: HttpResponse) -> Result<HttpResponse, AppError> {
    if !(200..300).contains(&response.status) {
        if account.provider_id == "emby" && matches!(response.status, 403 | 418 | 451) {
            return Err(error(&format!(
                "Emby 服务器拒绝访问（可能触发风控、UA 受限或账号无播放权限，HTTP {}）",
                response.status
            )).with_source_status(response.status));
        }
        return Err(error(if matches!(response.status, 401 | 403) {
            "服务器拒绝访问，请检查账号与播放权限"
        } else {
            "服务器播放请求失败"
        }).with_source_status(response.status));
    }
    Ok(response)
}
async fn api(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    account: &Account,
    request_id: String,
    method: &str,
    url: String,
    body: Option<Value>,
) -> Result<HttpResponse, AppError> {
    require_api_success(account, api_response(accounts, gateway, account, request_id, method, url, body).await?)
}

const BITRATE_PROBE_BYTES: u64 = 5_000_000;
// Existing 8 Mbps choice in the desktop streaming-quality menu, not a measurement.
const AUTO_BITRATE_FALLBACK: u64 = 8_000_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BitrateResult {
    bytes: u64,
    duration_ms: f64,
    bitrate: u64,
    max_streaming_bitrate: u64,
}
pub async fn bitrate(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    account_id: &str,
    request_id: String,
) -> Result<BitrateResult, AppError> {
    let account = owner(accounts, account_id)?;
    // A deliberate speed test must still return an actual complete measurement.
    bitrate_probe(accounts, gateway, &account, request_id, false)
        .await?
        .ok_or_else(|| error("服务器没有返回完整的测速数据"))
}

async fn bitrate_probe(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    account: &Account,
    request_id: String,
    optional: bool,
) -> Result<Option<BitrateResult>, AppError> {
    if account.provider_id == "plex" {
        return Err(error("Plex 需通过实际媒体文件测试吞吐量"));
    }
    let started = Instant::now();
    // The same authenticated request and transport as any other server API.
    let response = api_response(
        accounts,
        gateway,
        account,
        request_id,
        "GET",
        endpoint(account, &format!("Playback/BitrateTest?size={BITRATE_PROBE_BYTES}")),
        None,
    )
    .await?;
    if optional && matches!(response.status, 404 | 405 | 501) {
        return Ok(None);
    }
    let response = require_api_success(account, response)?;
    let bytes = response.body.len() as u64;
    if bytes != BITRATE_PROBE_BYTES {
        let short_binary = matches!(response.status, 200 | 206)
            && bytes > 0 && bytes < BITRATE_PROBE_BYTES
            && response.headers.get("content-type")
                .and_then(|value| value.split(';').next())
                .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/octet-stream"));
        if optional && short_binary {
            return Ok(None);
        }
        return Err(error("服务器没有返回完整的测速数据"));
    }
    let duration_ms = started.elapsed().as_secs_f64().max(0.001) * 1000.0;
    Ok(Some(BitrateResult {
        bytes,
        duration_ms,
        bitrate: ((bytes as f64 * 8000.0 / duration_ms) as u64).max(1),
        max_streaming_bitrate: ((bytes as f64 * 8000.0 / duration_ms) as u64)
            .min(360000000)
            .max(1),
    }))
}

fn auto_fallback_limit(max_bitrate: Option<u64>, profile: &Value, direct_only: bool) -> Option<u64> {
    let profile_streaming_limit = profile["MaxStreamingBitrate"].as_u64();
    if direct_only {
        // The user explicitly chose direct playback. Do not invent a lower cap
        // that makes the server reject an otherwise playable original stream.
        // Any explicitly supplied cap or profile settings still apply.
        return max_bitrate.map(|limit| profile_streaming_limit.map_or(limit, |profile_limit| limit.min(profile_limit)));
    }
    // Static-media and music limits are independent device-profile fields;
    // a small audio-only limit must not become the video streaming limit.
    Some([max_bitrate, profile_streaming_limit]
        .into_iter().flatten().fold(AUTO_BITRATE_FALLBACK, u64::min))
}
fn absolute(account: &Account, value: &str) -> Result<String, AppError> {
    let base = url::Url::parse(&format!("{}/", account.base_url.trim_end_matches('/')))
        .map_err(|_| error("服务器地址无效"))?;
    let url = if let Ok(url) = url::Url::parse(value) {
        url
    } else if value.starts_with('/') {
        let path = base.path().trim_end_matches('/');
        if path.is_empty() || value == path || value.starts_with(&format!("{path}/")) {
            base.join(value).map_err(|_| error("播放地址无效"))?
        } else {
            url::Url::parse(&format!(
                "{}{path}{value}",
                base.origin().ascii_serialization()
            ))
            .map_err(|_| error("播放地址无效"))?
        }
    } else {
        base.join(value).map_err(|_| error("播放地址无效"))?
    };
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(error("播放地址无效"));
    }
    Ok(url.into())
}
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TrackKind {
    Audio,
    Subtitle,
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub(crate) struct TrackChange {
    pub kind: TrackKind,
    pub index: i32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct ServerTrack {
    kind: &'static str,
    index: i32,
    label: String,
}

#[derive(Clone, Copy, Default)]
struct StreamOptions {
    audio: Option<i32>,
    subtitle: Option<i32>,
    force_transcode: bool,
}

impl StreamOptions {
    fn apply(self, body: &mut Value) {
        if let Some(index) = self.audio {
            body["AudioStreamIndex"] = index.into();
        }
        if let Some(index) = self.subtitle {
            body["SubtitleStreamIndex"] = index.into();
        }
        if self.force_transcode {
            body["EnableDirectPlay"] = false.into();
            body["EnableDirectStream"] = false.into();
            body["EnableTranscoding"] = true.into();
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackContext {
    media_source_id: String,
    play_session_id: String,
    play_method: &'static str,
    tracks: Vec<ServerTrack>,
    pub(crate) audio_stream_index: Option<i32>,
    pub(crate) subtitle_stream_index: Option<i32>,
    #[serde(skip)]
    pub(crate) plex_segmented_subtitle: bool,
    #[serde(skip)]
    pub(crate) media_format: Option<crate::playback_diagnostics::MediaFormat>,
}
impl PlaybackContext {
    pub(crate) fn normalized_play_method(&self) -> &'static str {
        match self.play_method {
            "DirectPlay" => "direct_play",
            "DirectStream" => "direct_stream",
            "Transcode" => "transcode",
            _ => "unknown",
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    media: ResolvedMedia,
    context: Option<PlaybackContext>,
}
fn external_subtitles(
    account: &Account,
    item_id: &str,
    source_id: &str,
    streams: &Value,
    plex: bool,
) -> Result<Vec<crate::player::Subtitle>, AppError> {
    let mut result = Vec::new();
    let mut malformed = 0usize;
    for stream in streams.as_array().into_iter().flatten().take(128) {
        let external = if plex {
            stream["streamType"].as_u64() == Some(3) && stream["key"].as_str().is_some()
        } else {
            stream["Type"].as_str() == Some("Subtitle")
                && (stream["IsExternal"].as_bool() == Some(true)
                    || stream["DeliveryMethod"].as_str() == Some("External"))
                && stream["IsTextSubtitleStream"].as_bool() != Some(false)
                && stream["DeliveryMethod"].as_str() != Some("Encode")
        };
        if !external {
            continue;
        }
        let index = if plex {
            stream["id"]
                .as_str()
                .map(str::to_owned)
                .or_else(|| stream["id"].as_u64().map(|n| n.to_string()))
        } else {
            stream["Index"].as_u64().map(|n| n.to_string())
        };
        let Some(index) = index.filter(|value| !value.trim().is_empty()) else {
            // A malformed optional sidecar must not abort a valid video.
            malformed += 1;
            continue;
        };
        let delivery = &stream[if plex { "key" } else { "DeliveryUrl" }];
        let url = if !delivery.is_null() {
            let Some(delivery) = delivery.as_str()
                .filter(|value| !value.is_empty()
                    && !value.starts_with("//")
                    && !value.contains('\\')
                    && !value.chars().any(|ch| ch.is_whitespace() || ch.is_control())) else {
                malformed += 1;
                continue;
            };
            match absolute(account, delivery) {
                Ok(url) => url,
                Err(_) => {
                    // Never replace explicitly malformed or unsafe server URLs
                    // with a guessed subtitle endpoint.
                    malformed += 1;
                    continue;
                }
            }
        } else {
            let codec = stream["Codec"].as_str().unwrap_or("srt");
            if !["srt", "ass", "ssa", "vtt", "sub"].contains(&codec) {
                continue;
            }
            let mut url = url::Url::parse(&endpoint(account, "Videos/")).unwrap();
            url.path_segments_mut()
                .unwrap()
                .pop_if_empty()
                .push(item_id)
                .push(source_id)
                .push("Subtitles")
                .push(&index)
                .push("0")
                .push(&format!("Stream.{codec}"));
            url.into()
        };
        if url::Url::parse(&url).unwrap().origin()
            != url::Url::parse(&account.base_url).unwrap().origin()
        {
            continue;
        }
        let title = stream[if plex { "displayTitle" } else { "DisplayTitle" }]
            .as_str()
            .or_else(|| stream[if plex { "language" } else { "Language" }].as_str())
            .unwrap_or("字幕")
            .chars()
            .take(200)
            .collect();
        result.push(crate::player::Subtitle {
            title,
            media: ResolvedMedia {
                schema_version: 1,
                source_id: account.id.clone(),
                account_id: account.id.clone(),
                file_id: format!("{item_id}:subtitle:{index}"),
                url,
                headers: Headers::new(),
                expires_at: None,
            },
        });
    }
    if malformed > 0 {
        log::warn!("Ignored {malformed} malformed optional media-server subtitle descriptors");
    }
    Ok(result)
}
fn direct_play_url(
    account: &Account,
    item_id: &str,
    source_id: &str,
    source: &Value,
    play_session_id: &str,
) -> Result<String, AppError> {
    if account.provider_id == "emby" {
        if let Some(raw) = source["DirectStreamUrl"]
            .as_str()
            .filter(|value| !value.is_empty())
        {
            return absolute(account, raw);
        }
    }
    let mut stream = url::Url::parse(&endpoint(account, "Videos/")).unwrap();
    stream
        .path_segments_mut()
        .unwrap()
        .pop_if_empty()
        .push(item_id)
        .push("stream");
    {
        let mut query = stream.query_pairs_mut();
        query.extend_pairs([
            ("Static", "true"),
            ("MediaSourceId", source_id),
            ("DeviceId", account.device_id.as_str()),
        ]);
        if !play_session_id.is_empty() {
            query.append_pair("PlaySessionId", play_session_id);
        }
        if let Some(tag) = source["ETag"]
            .as_str()
            .or_else(|| source["Etag"].as_str())
            .filter(|value| !value.is_empty())
        {
            query.append_pair("Tag", tag);
        }
    }
    Ok(stream.into())
}

fn select<'a>(
    sources: &'a [Value],
    direct_only: bool,
    max: Option<u64>,
) -> Option<(&'a Value, &'static str)> {
    for source in sources {
        let over = max
            .zip(
                source["Bitrate"]
                    .as_u64()
                    .or_else(|| source["BitRate"].as_u64()),
            )
            .is_some_and(|(limit, value)| value > limit);
        if source["SupportsDirectPlay"] == true && (!over || direct_only) {
            return Some((source, "DirectPlay"));
        }
    }
    for source in sources {
        let over = max
            .zip(
                source["Bitrate"]
                    .as_u64()
                    .or_else(|| source["BitRate"].as_u64()),
            )
            .is_some_and(|(limit, value)| value > limit);
        if source["SupportsDirectStream"] == true
            && (!over || direct_only)
            && source["DirectStreamUrl"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
        {
            return Some((source, "DirectStream"));
        }
    }
    if !direct_only {
        for source in sources {
            if source["TranscodingUrl"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
            {
                return Some((source, "Transcode"));
            }
        }
    }
    None
}
#[derive(Clone, Debug)]
struct PlexPart {
    media_index: usize,
    id: Option<i64>,
    tracks: Vec<ServerTrack>,
    audio: Option<i32>,
    subtitle: Option<i32>,
    plain_text_subtitles: Vec<i32>,
}

#[derive(Clone, Debug)]
pub(crate) struct Selection {
    pub quality: String,
    pub context: Option<PlaybackContext>,
    profile: Value,
    direct_only: bool,
    plex_part: Option<PlexPart>,
    source_id: String,
    pub(crate) media_format: Option<crate::playback_diagnostics::MediaFormat>,
}

impl Selection {
    pub(crate) fn is_plex(&self) -> bool {
        self.plex_part.is_some()
    }

    pub(crate) fn source_id(&self) -> &str {
        &self.source_id
    }
}

struct Negotiated {
    media: ResolvedMedia,
    subtitles: Vec<crate::player::Subtitle>,
    selection: Selection,
}

pub async fn resolve_selected(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    prepared: &PreparedMedia,
    account_id: &str,
    item_id: &str,
    profile: Value,
    max_bitrate: Option<u64>,
    direct_only: bool,
    auto_bitrate: bool,
    selected_source: Option<&str>,
) -> Result<Resolution, AppError> {
    let negotiated = negotiate(accounts, gateway, account_id, item_id, profile, max_bitrate,
        direct_only, auto_bitrate, selected_source, StreamOptions::default()).await?;
    let context = negotiated.selection.context.clone();
    let media = prepared.insert(negotiated.media.clone())?;
    gateway.set_server_selection(&negotiated.media, negotiated.selection);
    gateway.set_subtitles(&media, negotiated.subtitles);
    Ok(Resolution { media, context })
}

pub(crate) async fn quality_media(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    media: &ResolvedMedia,
    selection: &Selection,
    quality: &str,
    current: Option<&PlaybackContext>,
    change: Option<TrackChange>,
    plex_text_subtitles: bool,
) -> Result<(ResolvedMedia, Option<PlaybackContext>, Option<Vec<crate::player::Subtitle>>), AppError> {
    let account = owner(accounts, &media.account_id)?;
    if let Some(original_part) = &selection.plex_part {
        let selected = negotiate(
            accounts, gateway, &account.id, &media.file_id, json!({}), None,
            true, false, Some(&selection.source_id), StreamOptions::default(),
        ).await?;
        let part = selected.selection.plex_part
            .filter(|part| part.id == original_part.id)
            .ok_or_else(|| error("Plex 所选视频分片已变化"))?;
        let mut result = selected.media;
        if quality == "max" && change.is_none() {
            accounts.media_headers(&mut result)?;
            return Ok((result, None, Some(selected.subtitles)));
        }
        let mut audio = current.and_then(|context| context.audio_stream_index).or(part.audio);
        let mut subtitle = current.and_then(|context| context.subtitle_stream_index).or(part.subtitle);
        if let Some(change) = change {
            if current.is_none_or(|context| context.play_method != "Transcode") {
                return Err(error("当前播放没有可切换的服务器轨道"));
            }
            let kind = match change.kind {
                TrackKind::Audio => "Audio",
                TrackKind::Subtitle => "Subtitle",
            };
            if !(change.kind == TrackKind::Subtitle && change.index == -1)
                && !part.tracks.iter().any(|track| track.kind == kind && track.index == change.index)
            {
                return Err(error("Plex 服务器轨道已不可用"));
            }
            let part_id = part.id.ok_or_else(|| error("Plex 分片缺少标识"))?;
            let mut url = url::Url::parse(&endpoint(&account, &format!("library/parts/{part_id}")))
                .map_err(|_| error("Plex 分片地址无效"))?;
            match change.kind {
                TrackKind::Audio => {
                    audio = Some(change.index);
                    url.query_pairs_mut().append_pair("audioStreamID", &change.index.to_string());
                }
                TrackKind::Subtitle => {
                    subtitle = Some(change.index);
                    url.query_pairs_mut().append_pair("subtitleStreamID", &change.index.max(0).to_string());
                }
            }
            url.query_pairs_mut().append_pair("allParts", "0");
            api(accounts, gateway, &account, uuid::Uuid::new_v4().to_string(), "PUT", url.into(), None).await?;
        }
        let session = uuid::Uuid::new_v4().simple().to_string();
        let separate_text = plex_text_subtitles && subtitle.is_some_and(|index| part.plain_text_subtitles.contains(&index));
        result.url = plex_transcode_url(&account, &media.file_id, part.media_index, quality, &session, audio, subtitle, separate_text)?;
        result.headers = Headers::from([("Accept".into(), "*/*".into())]);
        accounts.media_headers(&mut result)?;
        let context = PlaybackContext {
            media_source_id: selection.source_id.clone(),
            play_session_id: session,
            play_method: "Transcode",
            tracks: if part.id.is_some() { part.tracks } else { Vec::new() },
            audio_stream_index: audio,
            subtitle_stream_index: subtitle,
            plex_segmented_subtitle: separate_text,
            media_format: selected.selection.media_format.clone(),
        };
        return Ok((result, Some(context), Some(Vec::new())));
    }
    let mut streams = StreamOptions {
        audio: current.and_then(|context| context.audio_stream_index),
        subtitle: current.and_then(|context| context.subtitle_stream_index),
        force_transcode: change.is_some(),
    };
    if let Some(change) = change {
        let context = current.filter(|context| context.play_method == "Transcode")
            .ok_or_else(|| error("当前播放没有可切换的服务器轨道"))?;
        let kind = match change.kind {
            TrackKind::Audio => "Audio",
            TrackKind::Subtitle => "Subtitle",
        };
        let disabling_subtitle = change.kind == TrackKind::Subtitle && change.index == -1;
        if !disabling_subtitle && !context.tracks.iter().any(|track| track.kind == kind && track.index == change.index) {
            return Err(error("服务器轨道已不可用"));
        }
        match change.kind {
            TrackKind::Audio => streams.audio = Some(change.index),
            TrackKind::Subtitle => streams.subtitle = Some(change.index),
        }
    }
    let direct_only = quality == "max" && !streams.force_transcode;
    let max_bitrate = quality.parse::<u64>().ok();
    let mut profile = selection.profile.clone();
    // A session override must replace the previous quality limit in the device profile.
    for field in ["MaxStreamingBitrate", "MaxStaticBitrate", "MusicStreamingTranscodingBitrate"] {
        if let Some(object) = profile.as_object_mut() {
            object.remove(field);
        }
    }
    if direct_only {
        profile["DirectPlayProfiles"] = json!([{"Type":"Video"}]);
    } else if selection.direct_only {
        // A manual bitrate selection explicitly allows transcoding for this item.
        profile["TranscodingProfiles"] = json!([{
            "Type":"Video", "Container":"mp4", "Protocol":"hls", "Context":"Streaming",
            "VideoCodec":"h264", "AudioCodec":"aac", "MaxAudioChannels":"8", "MinSegments":"2"
        }]);
    }
    let selected = negotiate(accounts, gateway, &account.id, &media.file_id, profile, max_bitrate,
        direct_only, quality == "auto", Some(&selection.source_id), streams).await?;
    let mut media = selected.media;
    accounts.media_headers(&mut media)?;
    Ok((media, selected.selection.context, Some(selected.subtitles)))
}

fn plex_transcode_url(
    account: &Account, item_id: &str, media_index: usize, quality: &str,
    session: &str, audio: Option<i32>, subtitle: Option<i32>, separate_text: bool,
) -> Result<String, AppError> {
    let mut path = url::Url::parse("https://plex.invalid/library/metadata/")
        .map_err(|_| error("Plex 媒体路径无效"))?;
    path.path_segments_mut().unwrap().pop_if_empty().push(item_id);
    let mut stream = url::Url::parse(&endpoint(account, "video/:/transcode/universal/start.m3u8"))
        .map_err(|_| error("Plex 转码地址无效"))?;
    let index = media_index.to_string();
    stream.query_pairs_mut().extend_pairs([
        ("path", path.path()),
        ("mediaIndex", &index),
        ("partIndex", "0"),
        ("protocol", "hls"),
        ("directPlay", "0"),
        ("directStream", "0"),
        ("session", session),
        ("transcodeSessionId", session),
        ("X-Plex-Session-Identifier", session),
        ("X-Plex-Client-Identifier", account.device_id.as_str()),
        ("X-Plex-Client-Profile-Name", "Chrome"),
    ]);
    if let Some(index) = audio {
        stream.query_pairs_mut().append_pair("audioStreamID", &index.to_string());
    }
    match subtitle {
        Some(index) if index > 0 => {
            stream.query_pairs_mut().append_pair("subtitleStreamID", &index.to_string())
                .append_pair("advancedSubtitles", if separate_text { "text" } else { "burn" })
                .append_pair("subtitles", if separate_text { "segmented" } else { "burn" });
        }
        _ => {
            stream.query_pairs_mut().append_pair("subtitleStreamID", "0").append_pair("subtitles", "none").append_pair("skipSubtitles", "1");
        }
    }
    if quality == "auto" {
        stream.query_pairs_mut().append_pair("autoAdjustQuality", "1");
    } else {
        let kbps = (quality.parse::<u64>().map_err(|_| error("Plex 码率无效"))? / 1000).to_string();
        stream.query_pairs_mut().extend_pairs([
            ("autoAdjustQuality", "0"),
            ("videoBitrate", &kbps),
            ("maxVideoBitrate", &kbps),
        ]);
    }
    Ok(stream.into())
}

fn plex_media_id(row: &Value) -> Option<String> {
    row["id"].as_str().filter(|id| !id.trim().is_empty()).map(str::to_owned)
        .or_else(|| row["id"].as_u64().map(|id| id.to_string()))
        .or_else(|| row.pointer("/Part/0/key").and_then(Value::as_str).filter(|key| !key.trim().is_empty()).map(str::to_owned))
}

fn plex_number(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_str()?.parse().ok())
}

fn plex_part(media_index: usize, part: &Value) -> PlexPart {
    let mut result = PlexPart {
        media_index,
        id: plex_number(&part["id"]).filter(|id| *id > 0),
        tracks: Vec::new(),
        audio: None,
        subtitle: None,
        plain_text_subtitles: Vec::new(),
    };
    for stream in part["Stream"].as_array().into_iter().flatten().take(128) {
        let kind = match plex_number(&stream["streamType"]) {
            Some(2) => "Audio",
            Some(3) => "Subtitle",
            _ => continue,
        };
        let Some(index) = plex_number(&stream["id"]).and_then(|id| i32::try_from(id).ok()).filter(|id| *id > 0) else { continue };
        let label = ["extendedDisplayTitle", "displayTitle", "language"].iter()
            .filter_map(|key| stream[*key].as_str())
            .find(|label| !label.is_empty())
            .map_or_else(|| format!("#{index}"), |label| label.chars().take(200).collect());
        result.tracks.push(ServerTrack { kind, index, label });
        if kind == "Subtitle" && matches!(
            stream["codec"].as_str().unwrap_or("").to_ascii_lowercase().as_str(),
            "srt" | "subrip" | "vtt" | "webvtt" | "mov_text"
        ) {
            result.plain_text_subtitles.push(index);
        }
        if stream["selected"].as_bool() == Some(true) || plex_number(&stream["selected"]) == Some(1) {
            match kind {
                "Audio" => result.audio = Some(index),
                _ => result.subtitle = Some(index),
            }
        }
    }
    result
}

async fn negotiate(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    account_id: &str,
    item_id: &str,
    profile: Value,
    max_bitrate: Option<u64>,
    direct_only: bool,
    auto_bitrate: bool,
    selected_source: Option<&str>,
    streams: StreamOptions,
) -> Result<Negotiated, AppError> {
    if item_id.trim().is_empty() || item_id.len() > 1024 {
        return Err(error("媒体标识无效"));
    }
    let account = owner(accounts, account_id)?;
    let encoded: url::Url =
        url::Url::parse(&endpoint(&account, "Items/")).map_err(|_| error("服务器地址无效"))?;
    let mut encoded = encoded;
    encoded
        .path_segments_mut()
        .map_err(|_| error("服务器地址无效"))?
        .pop_if_empty()
        .push(item_id);
    let item_path = encoded.path().to_owned();
    if account.provider_id == "plex" {
        let mut url = url::Url::parse(&endpoint(&account, "library/metadata/"))
            .map_err(|_| error("服务器地址无效"))?;
        url.path_segments_mut()
            .unwrap()
            .pop_if_empty()
            .push(item_id);
        let response = api(
            accounts,
            gateway,
            &account,
            uuid::Uuid::new_v4().to_string(),
            "GET",
            url.into(),
            None,
        )
        .await?;
        let data: Value =
            serde_json::from_slice(&response.body).map_err(|_| error("Plex 播放响应无效"))?;
        let item = data
            .pointer("/MediaContainer/Metadata")
            .and_then(Value::as_array)
            .and_then(|rows| {
                rows.iter()
                    .find(|item| item["ratingKey"].as_str() == Some(item_id)
                        || item["ratingKey"].as_u64().is_some_and(|id| id.to_string() == item_id))
            })
            .ok_or_else(|| error("Plex 未返回所选媒体"))?;
        let media_rows = item["Media"].as_array().ok_or_else(|| error("Plex 未返回媒体文件"))?;
        let (media_index, chosen) = media_rows.iter().enumerate()
            .find(|(_, row)| {
                let id = plex_media_id(row);
                match selected_source {
                    Some(expected) => !expected.trim().is_empty() && id.as_deref() == Some(expected),
                    // A malformed sibling with no source identity is not a
                    // selectable version, but must not block auto selection.
                    None => id.as_deref().is_some_and(|id| !id.trim().is_empty()),
                }
            })
            .ok_or_else(|| error("Plex 未返回所选视频版本"))?;
        let source_id = plex_media_id(chosen).filter(|id| !id.trim().is_empty())
            .ok_or_else(|| error("Plex 媒体源缺少标识"))?;
        let part = chosen.pointer("/Part/0").filter(|part| part.is_object())
            .ok_or_else(|| error("Plex 未返回媒体分片"))?;
        let path = part["key"].as_str().filter(|path| !path.is_empty())
            .ok_or_else(|| error("Plex 未返回媒体文件"))?;
        let url = absolute(&account, path)?;
        if url::Url::parse(&url).unwrap().origin()
            != url::Url::parse(&account.base_url).unwrap().origin()
        {
            return Err(error("Plex 媒体超出服务器范围"));
        }
        let media = ResolvedMedia {
            schema_version: 1,
            source_id: account.id.clone(),
            account_id: account.id.clone(),
            file_id: item_id.into(),
            url,
            headers: Headers::new(),
            expires_at: None,
        };
        let mut subtitles = external_subtitles(
            &account,
            item_id,
            "",
            &chosen
                .pointer("/Part/0/Stream")
                .cloned()
                .unwrap_or(Value::Null),
            true,
        )?;
        for subtitle in &mut subtitles {
            accounts.media_headers(&mut subtitle.media)?
        }
        let media_format = Some(crate::playback_diagnostics::MediaFormat::from_plex_media(chosen, part));
        return Ok(Negotiated {
            media,
            subtitles,
            selection: Selection { quality: "max".into(), context: None, profile,
                direct_only: false, plex_part: Some(plex_part(media_index, part)), source_id, media_format },
        });
    }
    ServerPlaybackSettings {
        quality: "max".into(),
        compatibility: "custom".into(),
        custom_profile: profile.clone(),
    }
    .validate()?;
    if max_bitrate.is_some_and(|v| v == 0 || v > 360000000) {
        return Err(error("播放码率无效"));
    }
    let user = account.user_id.as_str();
    if user.is_empty() {
        return Err(error("服务器账号缺少用户标识"));
    }
    let quality = if auto_bitrate { "auto".into() } else {
        max_bitrate.filter(|limit| *limit != 360000000).map_or_else(|| "max".into(), |n| n.to_string())
    };
    let initial_profile = profile.clone();
    let (limit, probe_unavailable) = if auto_bitrate {
        match bitrate_probe(
            accounts,
            gateway,
            &account,
            uuid::Uuid::new_v4().to_string(),
            true,
        ).await? {
            Some(measured) => (Some(measured.max_streaming_bitrate), false),
            None => {
                log::warn!("Optional automatic server bitrate probe unavailable; using playback policy fallback");
                (auto_fallback_limit(max_bitrate, &profile, direct_only), true)
            }
        }
    } else {
        (max_bitrate, false)
    };
    let query = {
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        query.extend_pairs([
            ("UserId", user),
            ("IsPlayback", "true"),
            ("StartTimeTicks", "0"),
            ("AutoOpenLiveStream", "false"),
        ]);
        if let Some(limit) = limit {
            query.append_pair("MaxStreamingBitrate", &limit.to_string());
        }
        if direct_only {
            query.extend_pairs([
                ("EnableDirectPlay", "true"),
                ("EnableDirectStream", "true"),
                ("EnableTranscoding", "false"),
            ]);
        }
        query.finish()
    };
    let query=if let Some(source)=selected_source{format!("{}&{}",query,url::form_urlencoded::Serializer::new(String::new()).append_pair("MediaSourceId",source).finish())}else{query};
    let mut profile = profile;
    if let Some(limit) = limit {
        profile["MaxStreamingBitrate"] = limit.into();
        // A fallback is not a measured connection speed. Preserve any
        // independent explicit static and music profile limits instead of
        // overwriting them with an invented video streaming bitrate.
        for field in ["MaxStaticBitrate", "MusicStreamingTranscodingBitrate"] {
            if !probe_unavailable || profile.get(field).is_none() {
                profile[field] = limit.into();
            }
        }
    }
    profile["Name"] = "BoxPlayer mpv".into();
    let mut body = json!({"DeviceProfile":profile});
    streams.apply(&mut body);
    let playback_url = format!(
        "{}{}?{}",
        url::Url::parse(&account.base_url)
            .unwrap()
            .origin()
            .ascii_serialization(),
        format!("{item_path}/PlaybackInfo"),
        query
    );
    let response = api(
        accounts,
        gateway,
        &account,
        uuid::Uuid::new_v4().to_string(),
        "POST",
        playback_url.clone(),
        Some(body),
    )
    .await?;
    let data: Value = match serde_json::from_slice(&response.body) {
        Ok(value) => value,
        Err(_) => {
            if let Some(reporter) = gateway.network_diagnostics() {
                let summary = crate::network_diagnostics::summarize_json_failure(&response.body);
                reporter.record(crate::network_diagnostics::NetworkFailureInput {
                    service: account.provider_id.clone(),
                    method: "POST".into(),
                    url: Some(playback_url.clone()),
                    operation: Some("GetPlaybackInfo".into()),
                    status_code: Some(response.status),
                    content_type: response.headers.get("content-type").cloned(),
                    body_bytes: Some(response.body.len()),
                    server_header: crate::network_diagnostics::extract_server_header(&response.headers),
                    decoding_kind: Some(summary.decoding_kind.into()),
                    coding_path: Some("$".into()),
                    expected_type: Some("PlaybackInfoResponse".into()),
                    actual_type: Some(summary.actual_type),
                    response_top_keys: summary.response_top_keys,
                    failed_node_shape: summary.failed_node_shape,
                    decoding_hint: summary.decoding_hint,
                    ..Default::default()
                });
            }
            return Err(error(if account.provider_id == "emby" {
                "Emby 返回了无效的播放数据（可能触发风控拦截或返回了验证页面）"
            } else {
                "服务器播放响应无效"
            }));
        }
    };
    let sources = data["MediaSources"]
        .as_array()
        .ok_or_else(|| {
            if let Some(reporter) = gateway.network_diagnostics() {
                let summary = crate::network_diagnostics::summarize_json_failure(&response.body);
                reporter.record(crate::network_diagnostics::NetworkFailureInput {
                    service: account.provider_id.clone(),
                    method: "POST".into(),
                    url: Some(playback_url.clone()),
                    operation: Some("GetPlaybackInfo".into()),
                    status_code: Some(response.status),
                    content_type: response.headers.get("content-type").cloned(),
                    body_bytes: Some(response.body.len()),
                    server_header: crate::network_diagnostics::extract_server_header(&response.headers),
                    decoding_kind: Some(if data["MediaSources"].is_null() { "key_not_found" } else { "type_mismatch" }.into()),
                    coding_path: Some("MediaSources".into()),
                    expected_type: Some("Array".into()),
                    actual_type: Some(if data["MediaSources"].is_null() { "missing".into() } else { "non_array".into() }),
                    response_top_keys: summary.response_top_keys,
                    failed_node_shape: summary.failed_node_shape,
                    ..Default::default()
                });
            }
            error(if account.provider_id == "emby" {
                "Emby 未返回可用视频流数据（可能触发服务器风控限制或资源不可播放）"
            } else {
                "服务器未返回媒体源"
            })
        })?;
    if sources.is_empty() {
        return Err(error(if account.provider_id == "emby" {
            "Emby 未返回可用视频流数据（可能触发服务器风控限制或资源不可播放）"
        } else {
            "服务器未返回媒体源"
        }));
    }
    let filtered: Vec<Value> = sources.iter().filter(|source| {
        match selected_source {
            Some(expected) => !expected.trim().is_empty() && source["Id"].as_str() == Some(expected),
            // Preserve ordering and method/bitrate policy among usable IDs.
            // Never silently substitute another explicitly requested source.
            None => source["Id"].as_str().is_some_and(|id| !id.trim().is_empty()),
        }
    }).cloned().collect();
    let selected = if streams.force_transcode {
        filtered.iter()
            .find(|source| source["TranscodingUrl"].as_str().is_some_and(|url| !url.is_empty()))
            .map(|source| (source, "Transcode"))
    } else {
        select(&filtered, direct_only, limit)
    };
    let (source, method) = selected.ok_or_else(|| error("服务器没有符合当前设备配置的播放源"))?;
    let source_id = source["Id"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| error("服务器媒体源缺少标识"))?;
    let play_session_id = data["PlaySessionId"].as_str().unwrap_or("");
    let url = if method == "DirectPlay" {
        direct_play_url(&account, item_id, source_id, source, play_session_id)?
    } else {
        let key = if method == "DirectStream" {
            "DirectStreamUrl"
        } else {
            "TranscodingUrl"
        };
        let raw = source[key]
            .as_str()
            .filter(|value| !value.is_empty())
            .ok_or_else(|| {
                error(if account.provider_id == "emby" {
                    "Emby 未返回可用视频流数据（可能触发服务器风控限制或资源不可播放）"
                } else {
                    "服务器未返回可用播放地址"
                })
            })?;
        absolute(&account, raw)?
    };
    let track_catalog = media_stream_catalog(&source["MediaStreams"]);
    let resolved_audio = streams
        .audio
        .or_else(|| stream_index(&source["DefaultAudioStreamIndex"]))
        .or_else(|| track_catalog.iter().find(|track| track.kind == "Audio").map(|track| track.index));
    let resolved_subtitle = streams
        .subtitle
        .or_else(|| stream_index(&source["DefaultSubtitleStreamIndex"]));
    let media_format = Some(crate::playback_diagnostics::MediaFormat::from_jellyfin_source(
        source,
        resolved_audio,
        resolved_subtitle,
    ));
    if account.provider_id == "emby" {
        gateway.mark_emby_account(&account.id);
    }
    let context = PlaybackContext {
        media_source_id: source_id.into(),
        play_session_id: play_session_id.into(),
        play_method: method,
        audio_stream_index: resolved_audio,
        subtitle_stream_index: resolved_subtitle,
        tracks: if method == "Transcode" { track_catalog } else { Vec::new() },
        plex_segmented_subtitle: false,
        media_format,
    };
    let media = ResolvedMedia {
        schema_version: 1,
        source_id: account.id.clone(),
        account_id: account.id.clone(),
        file_id: item_id.into(),
        url,
        headers: Headers::new(),
        expires_at: None,
    };
    let mut subtitles =
        external_subtitles(&account, item_id, source_id, &source["MediaStreams"], false)?;
    for subtitle in &mut subtitles {
        accounts.media_headers(&mut subtitle.media)?
    }
    let media_format = context.media_format.clone();
    Ok(Negotiated {
        media,
        subtitles,
        selection: Selection { quality, context: Some(context), profile: initial_profile,
            direct_only, plex_part: None, source_id: source_id.into(), media_format },
    })
}
fn stream_index(value: &Value) -> Option<i32> {
    value.as_i64().and_then(|index| i32::try_from(index).ok())
}

fn media_stream_catalog(streams: &Value) -> Vec<ServerTrack> {
    streams.as_array().into_iter().flatten().take(128).filter_map(|stream| {
        let kind = match stream["Type"].as_str()? {
            "Audio" if stream["IsExternal"].as_bool() != Some(true) => "Audio",
            "Subtitle" => "Subtitle",
            _ => return None,
        };
        let index = stream_index(&stream["Index"]).filter(|index| *index >= 0)?;
        let label = ["DisplayTitle", "Title", "Language"].iter()
            .filter_map(|key| stream[*key].as_str())
            .find(|label| !label.is_empty())
            .map_or_else(|| format!("#{index}"), |label| label.chars().take(200).collect());
        Some(ServerTrack { kind, index, label })
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profile_limits_choose_transcode_and_direct_mode_refuses_it() {
        let sources = vec![
            json!({"Id":"source","SupportsDirectPlay":true,"Bitrate":80000000,"TranscodingUrl":"/video?api_key=synthetic"}),
        ];
        assert_eq!(
            select(&sources, false, Some(20000000)).unwrap().1,
            "Transcode"
        );
        assert_eq!(
            select(&sources, true, Some(20000000)).unwrap().1,
            "DirectPlay"
        );
        assert!(select(&[json!({"TranscodingUrl":"/video"})], true, None).is_none());
    }
    #[test]
    fn optional_auto_bitrate_fallback_respects_lower_and_direct_only_policy() {
        assert_eq!(auto_fallback_limit(None, &json!({}), false), Some(8_000_000));
        assert_eq!(auto_fallback_limit(Some(3_000_000), &json!({}), false), Some(3_000_000));
        assert_eq!(auto_fallback_limit(Some(20_000_000), &json!({
            "MaxStreamingBitrate": 4_000_000,
            "MaxStaticBitrate": 2_000_000,
            "MusicStreamingTranscodingBitrate": 192_000,
        }), false), Some(4_000_000));
        assert_eq!(auto_fallback_limit(None, &json!({
            "MaxStaticBitrate": 2_000_000, "MusicStreamingTranscodingBitrate": 192_000,
        }), false), Some(8_000_000));
        assert_eq!(auto_fallback_limit(None, &json!({}), true), None);
        assert_eq!(auto_fallback_limit(Some(4_000_000), &json!({}), true), Some(4_000_000));
        assert_eq!(auto_fallback_limit(Some(4_000_000), &json!({"MaxStreamingBitrate":2_000_000}), true), Some(2_000_000));
    }

    #[test]
    fn optional_subtitle_descriptors_skip_malformed_and_preserve_siblings() {
        let account = Account {
            id: "fixture".into(), provider_id: "emby".into(), name: "fixture".into(),
            base_url: "https://server.test/emby".into(), user_id: "fixture-user".into(),
            device_id: "fixture-device".into(), auth_origins: vec!["https://server.test".into()],
        };
        let streams = json!([
            {"Type":"Subtitle","IsExternal":true,"Codec":"srt"},
            {"Type":"Subtitle","IsExternal":true,"Index":"2","Codec":"srt"},
            {"Type":"Subtitle","IsExternal":true,"Index":3,"DeliveryUrl":"javascript:alert(1)"},
            {"Type":"Subtitle","IsExternal":true,"Index":4,"DeliveryUrl":"https://user:synthetic@server.test/subtitle"},
            {"Type":"Subtitle","IsExternal":true,"Index":5,"DeliveryUrl":"https://foreign.test/subtitle"},
            {"Type":"Subtitle","IsExternal":true,"Index":6,"DeliveryUrl":"//foreign.test/subtitle"},
            {"Type":"Subtitle","IsExternal":true,"Index":7,"DeliveryUrl":""},
            {"Type":"Subtitle","IsExternal":true,"Index":8,"DeliveryUrl":{"invalid":true}},
            {"Type":"Subtitle","IsExternal":true,"Index":9,"DeliveryUrl":"/Subtitles/valid.srt","DisplayTitle":"Valid"},
            {"Type":"Subtitle","IsExternal":true,"Index":10,"Codec":"ass","DisplayTitle":"Generated"},
            {"Type":"Subtitle","IsExternal":true,"Index":11,"DeliveryUrl":" \t//foreign.test/subtitle"},
            {"Type":"Subtitle","IsExternal":true,"Index":12,"DeliveryUrl":"/\t/foreign.test/subtitle"},
            {"Type":"Subtitle","IsExternal":true,"Index":13,"DeliveryUrl":"/\\foreign.test/subtitle"},
            {"Type":"Subtitle","IsExternal":true,"Index":14,"DeliveryUrl":" /Subtitles/valid.srt"},
            {"Type":"Subtitle","IsExternal":true,"Index":15,"DeliveryUrl":"http://server.test/downgraded"},
            {"Type":"Subtitle","IsExternal":true,"Index":16,"DeliveryUrl":"/Subtitles/encoded%20space.srt","DisplayTitle":"Encoded"}
        ]);
        let subtitles = external_subtitles(&account, "video", "source", &streams, false).unwrap();
        assert_eq!(subtitles.len(), 3);
        assert_eq!(subtitles[0].title, "Valid");
        assert_eq!(subtitles[0].media.file_id, "video:subtitle:9");
        assert_eq!(subtitles[0].media.url, "https://server.test/emby/Subtitles/valid.srt");
        assert_eq!(subtitles[1].title, "Generated");
        assert_eq!(subtitles[1].media.url, "https://server.test/emby/Videos/video/source/Subtitles/10/0/Stream.ass");
        assert_eq!(subtitles[2].title, "Encoded");
        assert_eq!(subtitles[2].media.url, "https://server.test/emby/Subtitles/encoded%20space.srt");
        assert!(subtitles.iter().all(|subtitle| subtitle.media.account_id == account.id && subtitle.media.headers.is_empty()));

        let plex = Account { provider_id: "plex".into(), ..account };
        let streams = json!([
            {"streamType":3,"key":"/library/streams/missing-id"},
            {"streamType":3,"id":"","key":"/library/streams/blank-id"},
            {"streamType":3,"id":2,"key":"file:///synthetic"},
            {"streamType":3,"id":3,"key":"//foreign.test/subtitle"},
            {"streamType":3,"id":5,"key":"/\n/foreign.test/subtitle"},
            {"streamType":3,"id":6,"key":" /library/streams/6"},
            {"streamType":3,"id":4,"key":"/library/streams/4","displayTitle":"Valid"}
        ]);
        let subtitles = external_subtitles(&plex, "video", "", &streams, true).unwrap();
        assert_eq!(subtitles.len(), 1);
        assert_eq!(subtitles[0].media.file_id, "video:subtitle:4");
        assert_eq!(subtitles[0].media.url, "https://server.test/emby/library/streams/4");
    }

    #[test]
    fn reverse_proxy_paths_are_preserved() {
        let account = Account {
            id: "a".into(),
            provider_id: "emby".into(),
            name: "test".into(),
            base_url: "https://server.test/emby".into(),
            user_id: "u".into(),
            device_id: String::new(),
            auth_origins: vec!["https://server.test".into()],
        };
        assert_eq!(
            absolute(&account, "/Videos/id/stream?api_key=synthetic").unwrap(),
            "https://server.test/emby/Videos/id/stream?api_key=synthetic"
        );
        assert_eq!(
            absolute(&account, "/emby/Videos/id/stream").unwrap(),
            "https://server.test/emby/Videos/id/stream"
        );
        assert!(absolute(&account, "javascript:alert(1)").is_err());
        let streams = json!([
            {"Type":"Subtitle","Index":2,"IsExternal":true,"Codec":"srt","Language":"zh"},
            {"Type":"Subtitle","Index":3,"IsExternal":true,"DeliveryUrl":"https://foreign.test/sub?token=synthetic"},
            {"Type":"Subtitle","Index":4,"IsExternal":false}
        ]);
        let subtitles = external_subtitles(&account, "video", "source", &streams, false).unwrap();
        assert_eq!(subtitles.len(), 1);
        assert_eq!(
            subtitles[0].media.url,
            "https://server.test/emby/Videos/video/source/Subtitles/2/0/Stream.srt"
        );
        assert_eq!(subtitles[0].media.account_id, "a");
        let plex=external_subtitles(&account,"video","",&json!([{"streamType":3,"id":"8","key":"/library/streams/8?X-Plex-Token=synthetic","displayTitle":"English"}]),true).unwrap();
        assert_eq!(plex[0].title, "English");
        assert!(plex[0].media.url.contains("/emby/library/streams/8"));
    }
}

#[cfg(test)]
mod protocol_tests {
    use super::*;
    use std::{collections::HashMap, sync::Mutex};
    #[derive(Default)]
    struct MemoryVault(Mutex<HashMap<String, String>>);
    impl crate::accounts::Vault for MemoryVault {
        fn put(&self, key: &str, value: &str) -> Result<(), AppError> {
            self.0.lock().unwrap().insert(key.into(), value.into());
            Ok(())
        }
        fn get(&self, key: &str) -> Result<String, AppError> {
            self.0
                .lock()
                .unwrap()
                .get(key)
                .cloned()
                .ok_or_else(|| error("missing test entry"))
        }
        fn remove(&self, key: &str) -> Result<(), AppError> {
            self.0.lock().unwrap().remove(key);
            Ok(())
        }
    }
    #[tokio::test]
    async fn negotiated_transcode_and_plex_urls_stay_native_and_bitrate_counts_actual_bytes() {
        use axum::{
            routing::{get, post},
            Json, Router,
        };
        fn assert_media_server_auth(headers: &axum::http::HeaderMap, token: &str) {
            if let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
                assert_eq!(
                    crate::accounts::extract_mediabrowser_param(auth, "Token").as_deref(),
                    Some(token)
                );
                assert!(headers.get("x-emby-token").is_none());
                assert!(headers.get("x-emby-authorization").is_none());
            } else {
                assert_eq!(headers["x-emby-token"], token);
                assert_eq!(headers["user-agent"], "Library/2");
            }
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let router=Router::new().route("/prefix/Items/video/PlaybackInfo",post(|headers:axum::http::HeaderMap,axum::extract::Query(query):axum::extract::Query<HashMap<String,String>>,Json(body):Json<Value>|async move{
   assert_media_server_auth(&headers,"synthetic-token");assert_eq!(query["MediaSourceId"],"source");let cap=query["MaxStreamingBitrate"].parse::<u64>().unwrap();assert!([20000000,420000].contains(&cap));assert_eq!(body["DeviceProfile"]["MaxStreamingBitrate"],cap);assert_eq!(body["DeviceProfile"]["DirectPlayProfiles"][0]["VideoCodec"],"h264");
   if body.get("EnableDirectPlay").is_some() {
     assert_eq!(body["EnableDirectPlay"], false);
     assert_eq!(body["EnableTranscoding"], true);
     assert_eq!(body["SubtitleStreamIndex"], -1);
     assert!(matches!(body["AudioStreamIndex"].as_i64(), Some(3 | 4)));
   }
   if body["AudioStreamIndex"] == 4 {
     assert_eq!(body["SubtitleStreamIndex"], -1);
   }
   Json(json!({"MediaSources":[{"Id":"source","SupportsDirectPlay":false,"MediaStreams":[{"Type":"Subtitle","IsExternal":true,"Index":2,"DeliveryUrl":"/subtitles/test.srt?api_key=synthetic-token","Language":"zh"},{"Type":"Audio","Index":3,"Language":"en"},{"Type":"Audio","Index":4,"Language":"zh"}],"DefaultAudioStreamIndex":3,"TranscodingUrl":"/Videos/video/master.m3u8?api_key=synthetic-token"}],"PlaySessionId":"session"}))
  })).route("/prefix/library/metadata/video",get(|headers:axum::http::HeaderMap|async move{assert_eq!(headers["x-plex-token"],"synthetic-token");Json(json!({"MediaContainer":{"Metadata":[{"ratingKey":"video","Media":[{"Part":[{"id":"42","key":"/prefix/library/parts/file?X-Plex-Token=synthetic-token","Stream":[{"streamType":3,"id":"2","key":"/subtitles/test.srt?X-Plex-Token=synthetic-token","language":"zh","codec":"srt","selected":1},{"streamType":2,"id":3,"selected":1},{"streamType":2,"id":4}]}]}]}]}}))}))
   .route("/prefix/library/parts/42", axum::routing::put(|headers: axum::http::HeaderMap, axum::extract::Query(query): axum::extract::Query<HashMap<String,String>>| async move {
       assert_eq!(headers["x-plex-token"], "synthetic-token");
       assert_eq!(query["audioStreamID"], "4");
       assert_eq!(query["allParts"], "0");
       assert!(!query.contains_key("subtitleStreamID"));
       axum::http::StatusCode::OK
   }))
   .route("/prefix/subtitles/test.srt",get(|headers:axum::http::HeaderMap|async move{assert!(headers.get("authorization").or_else(||headers.get("x-emby-token")).or_else(||headers.get("x-plex-token")).is_some());"1\n00:00:00,000 --> 00:00:01,000\nSubtitle fixture\n"}))
   .route("/prefix/Items/video/Download",get(|headers:axum::http::HeaderMap|async move{assert_media_server_auth(&headers,"synthetic-token");vec![1u8;4096]}))
   .route("/prefix/library/parts/file",get(|headers:axum::http::HeaderMap|async move{assert_eq!(headers["x-plex-token"],"synthetic-token");vec![1u8;4096]}))
   .route("/prefix/Playback/BitrateTest",get(|headers:axum::http::HeaderMap|async move{assert_media_server_auth(&headers,"synthetic-token");vec![0u8;5000000]}));
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let directory = tempfile::tempdir().unwrap();
        let accounts =
            Accounts::with_vault(directory.path(), Box::<MemoryVault>::default()).unwrap();
        let gateway = Gateway::new(Arc::new(|_| {
            Box::pin(async { Err(error("unused test refresh")) })
        }))
        .unwrap();
        let prepared = PreparedMedia::default();
        for provider in ["jellyfin", "emby", "plex"] {
            let account = accounts
                .save_login(
                    Account {
                        id: String::new(),
                        provider_id: provider.into(),
                        name: provider.into(),
                        base_url: format!("{base}/prefix"),
                        user_id: "user".into(),
                        device_id: "device".into(),
                        auth_origins: vec![base.clone()],
                    },
                    crate::accounts::Credentials {
                        headers: if provider == "emby" {
                            Headers::from([
                                ("User-Agent".into(), "Library/2".into()),
                                ("X-Emby-Token".into(), "synthetic-token".into()),
                            ])
                        } else { Headers::from([(
                            if provider == "plex" {
                                "X-Plex-Token"
                            } else {
                                "X-Emby-Token"
                            }
                            .into(),
                            "synthetic-token".into(),
                        )]) },
                        ..Default::default()
                    },
                )
                .unwrap();
            let result=resolve_selected(&accounts,&gateway,&prepared,&account.id,"video",json!({"Action":"replace","DirectPlayProfiles":[{"Type":"Video","VideoCodec":"h264"}],"TranscodingProfiles":[]}),Some(20000000),false,false,if provider=="plex"{None}else{Some("source")}).await.unwrap();
            let public = serde_json::to_string(&result).unwrap();
            assert!(!public.contains("synthetic-token"));
            assert!(!public.contains("Library/2"));
            assert!(result.media.url.starts_with("boxplayer-prepared:"));
            let mut media = result.media;
            prepared.hydrate(&mut media).unwrap();
            accounts.media_headers(&mut media).unwrap();
            assert_eq!(media.headers.get("User-Agent").map(String::as_str), (provider == "emby").then_some("Library/2"));
            assert!(media.url.contains("synthetic-token"));
            assert!(media.url.starts_with(&format!("{base}/prefix/")));
            let selection = gateway.server_selection(&media).unwrap();
            let (switched, context, _) = quality_media(
                &accounts, &gateway, &media, &selection, "420000", selection.context.as_ref(), None, false,
            ).await.unwrap();
            if provider == "plex" {
                let url = url::Url::parse(&switched.url).unwrap();
                let params = url.query_pairs().collect::<HashMap<_, _>>();
                assert!(url.path().ends_with("/video/:/transcode/universal/start.m3u8"));
                assert_eq!(params["path"], "/library/metadata/video");
                assert_eq!(params["mediaIndex"], "0");
                assert_eq!(params["videoBitrate"], "420");
                assert_eq!(switched.headers["X-Plex-Token"], "synthetic-token");
                let context = context.unwrap();
                assert_eq!(context.tracks.len(), 3);
                assert_eq!(context.audio_stream_index, Some(3));
                assert_eq!(params["subtitles"], "burn");
                let (text, text_context, _) = quality_media(
                    &accounts, &gateway, &media, &selection, "420000", Some(&context), None, true,
                ).await.unwrap();
                assert!(text_context.unwrap().plex_segmented_subtitle);
                let url = url::Url::parse(&text.url).unwrap();
                let params = url.query_pairs().collect::<HashMap<_, _>>();
                assert_eq!(params["subtitles"], "segmented");
                assert_eq!(params["advancedSubtitles"], "text");
                assert_eq!(params["subtitleStreamID"], "2");
                let (replaced, context, _) = quality_media(
                    &accounts, &gateway, &media, &selection, "420000", Some(&context),
                    Some(TrackChange { kind: TrackKind::Audio, index: 4 }), false,
                ).await.unwrap();
                assert_eq!(context.unwrap().audio_stream_index, Some(4));
                assert!(replaced.url.contains("audioStreamID=4"));
            } else {
                assert_eq!(context.as_ref().unwrap().media_source_id, "source");
                let current = context.unwrap();
                assert_eq!(current.play_method, "Transcode");
                assert_eq!(current.tracks[0].index, 2);
                let (_, replacement, _) = quality_media(
                    &accounts, &gateway, &media, &selection, "420000", Some(&current),
                    Some(TrackChange { kind: TrackKind::Subtitle, index: -1 }), false,
                ).await.unwrap();
                let replacement = replacement.unwrap();
                assert_eq!(replacement.subtitle_stream_index, Some(-1));
                let (_, changed_audio, _) = quality_media(
                    &accounts, &gateway, &media, &selection, "420000", Some(&replacement),
                    Some(TrackChange { kind: TrackKind::Audio, index: 4 }), false,
                ).await.unwrap();
                let changed_audio = changed_audio.unwrap();
                let (_, changed_quality, _) = quality_media(
                    &accounts, &gateway, &media, &selection, "20000000", Some(&changed_audio), None, false,
                ).await.unwrap();
                let changed_quality = changed_quality.unwrap();
                assert_eq!(changed_quality.audio_stream_index, Some(4));
                assert_eq!(changed_quality.subtitle_stream_index, Some(-1));
            }
            let subtitles = gateway.take_subtitles(&media);
            assert_eq!(subtitles.len(), 1);
            assert_eq!(subtitles[0].media.account_id, account.id);
            assert!(gateway.take_subtitles(&media).is_empty());
            let subtitle_url = gateway.register(subtitles[0].media.clone()).await.unwrap();
            assert!(!subtitle_url.contains("synthetic-token"));
            let subtitle_body = reqwest::Client::new()
                .get(&subtitle_url)
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap();
            assert!(subtitle_body.contains("Subtitle fixture"));
            gateway.revoke(&subtitle_url).await;
            gateway.set_subtitles(&media, subtitles);
            gateway.revoke_account(&account.id).await;
            assert!(gateway.take_subtitles(&media).is_empty());
            let file = file_media(&accounts, &gateway, &prepared, &account.id, "video")
                .await
                .unwrap();
            assert_eq!(file.account_id, account.id);
            assert_eq!(file.source_id, account.id);
            let speeds = crate::speed_test::SpeedTests::default();
            let started = speeds
                .start(
                    gateway.clone(),
                    file,
                    tokio_util::sync::CancellationToken::new(),
                )
                .await
                .unwrap();
            let started = serde_json::to_value(started).unwrap();
            let id = started["id"].as_str().unwrap();
            let deadline = Instant::now() + std::time::Duration::from_secs(2);
            loop {
                let snapshot = serde_json::to_value(speeds.state(id).unwrap()).unwrap();
                if snapshot["status"] != "running" {
                    assert_eq!(snapshot["status"], "complete");
                    assert_eq!(snapshot["bytes"], 4096);
                    assert!(!snapshot.to_string().contains("synthetic-token"));
                    break;
                }
                assert!(Instant::now() < deadline, "file test did not complete");
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
            if provider != "plex" {
                assert_eq!(result.context.unwrap().play_method, "Transcode");
                let result = bitrate(
                    &accounts,
                    &gateway,
                    &account.id,
                    uuid::Uuid::new_v4().to_string(),
                )
                .await
                .unwrap();
                assert_eq!(result.bytes, 5000000);
                assert!(result.bitrate > 0);
                assert!(
                    result.max_streaming_bitrate > 0 && result.max_streaming_bitrate <= 360000000
                );
            }
        }
        task.abort();
    }

    #[derive(Clone)]
    struct ProbeCall {
        case: String,
        method: &'static str,
        query: HashMap<String, String>,
        body: Option<Value>,
    }

    struct ProbeFixture {
        base: String,
        calls: Arc<Mutex<Vec<ProbeCall>>>,
        task: tokio::task::JoinHandle<()>,
        accounts: Accounts,
        gateway: Arc<Gateway>,
        prepared: PreparedMedia,
        _directory: tempfile::TempDir,
    }

    impl Drop for ProbeFixture {
        fn drop(&mut self) {
            self.task.abort();
        }
    }

    impl ProbeFixture {
        async fn launch() -> Self {
            use axum::{
                body::Body,
                extract::{Path, Query},
                http::{HeaderMap, StatusCode},
                response::IntoResponse,
                routing::{get, post},
                Json, Router,
            };
            let calls: Arc<Mutex<Vec<ProbeCall>>> = Arc::new(Mutex::new(Vec::new()));
            let probe_calls = calls.clone();
            let playback_calls = calls.clone();
            let router = Router::new()
                .route("/{case}/Playback/BitrateTest", get(move |
                    Path(case): Path<String>, Query(query): Query<HashMap<String, String>>, headers: HeaderMap
                | {
                    let calls = probe_calls.clone();
                    async move {
                        assert_probe_fixture_auth(&headers);
                        calls.lock().unwrap().push(ProbeCall {
                            case: case.clone(), method: "probe", query, body: None,
                        });
                        let binary = |status, data: Vec<u8>| {
                            (status, [("content-type", "application/octet-stream")], data).into_response()
                        };
                        match case.as_str() {
                            "missing" | "direct" | "direct-cap" | "direct-no-source" | "lower" | "lower-streaming" => (StatusCode::NOT_FOUND, "unsupported").into_response(),
                            "method" => (StatusCode::METHOD_NOT_ALLOWED, "unsupported").into_response(),
                            "unimplemented" => (StatusCode::NOT_IMPLEMENTED, "unsupported").into_response(),
                            "short" => binary(StatusCode::OK, vec![0; 1024]),
                            "partial" => {
                                let mut response = binary(StatusCode::PARTIAL_CONTENT, vec![0; 1024]);
                                response.headers_mut().insert("content-range", "bytes 0-1023/5000000".parse().unwrap());
                                response
                            },
                            "full" => binary(StatusCode::OK, vec![0; 5_000_000]),
                            "html" => (StatusCode::OK, [("content-type", "text/html")], "<html>unavailable</html>").into_response(),
                            "json" => Json(json!({"error":"unavailable"})).into_response(),
                            "empty" => binary(StatusCode::OK, Vec::new()),
                            "oversized" => binary(StatusCode::OK, vec![0; 5_000_001]),
                            "unauthorized" => (StatusCode::UNAUTHORIZED, "denied").into_response(),
                            "forbidden" => (StatusCode::FORBIDDEN, "denied").into_response(),
                            "teapot" => (StatusCode::IM_A_TEAPOT, "denied").into_response(),
                            "legal" => (StatusCode::from_u16(451).unwrap(), "denied").into_response(),
                            "rate" => (StatusCode::TOO_MANY_REQUESTS, "limited").into_response(),
                            "server" => (StatusCode::INTERNAL_SERVER_ERROR, "failed").into_response(),
                            "unavailable" => (StatusCode::SERVICE_UNAVAILABLE, "failed").into_response(),
                            "broken" => {
                                let stream = futures_util::stream::iter([
                                    Ok::<bytes::Bytes, std::io::Error>(bytes::Bytes::from_static(b"partial")),
                                    Err(std::io::Error::other("synthetic body interruption")),
                                ]);
                                let mut response = Body::from_stream(stream).into_response();
                                response.headers_mut().insert("content-type", "application/octet-stream".parse().unwrap());
                                response
                            },
                            _ => (StatusCode::BAD_REQUEST, "unexpected probe").into_response(),
                        }
                    }
                }))
                .route("/{case}/Items/video/PlaybackInfo", post(move |
                    Path(case): Path<String>, Query(query): Query<HashMap<String, String>>, headers: HeaderMap, Json(body): Json<Value>
                | {
                    let calls = playback_calls.clone();
                    async move {
                        assert_probe_fixture_auth(&headers);
                        let only_transcode = case == "direct-no-source";
                        calls.lock().unwrap().push(ProbeCall {
                            case, method: "playback", query, body: Some(body),
                        });
                        Json(json!({
                            "PlaySessionId":"synthetic-session",
                            "MediaSources":[{
                                "Id":"synthetic-source",
                                "SupportsDirectPlay":!only_transcode,
                                "Bitrate":12_000_000,
                                "TranscodingUrl":"/Videos/video/master.m3u8"
                            }]
                        }))
                    }
                }));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
            let directory = tempfile::tempdir().unwrap();
            let accounts = Accounts::with_vault(directory.path(), Box::<MemoryVault>::default()).unwrap();
            let gateway = Gateway::new(Arc::new(|_| Box::pin(async { Err(error("unexpected fixture refresh")) }))).unwrap();
            Self { base, calls, task, accounts, gateway, prepared: PreparedMedia::default(), _directory: directory }
        }

        fn account(&self, case: &str, provider: &str) -> Account {
            self.accounts.save_login(
                Account {
                    id: String::new(), provider_id: provider.into(), name: "fixture".into(),
                    base_url: format!("{}/{case}", self.base),
                    user_id: format!("user-{case}"), device_id: "synthetic-device".into(),
                    auth_origins: vec![self.base.clone()],
                },
                crate::accounts::Credentials {
                    headers: Headers::from([("X-Emby-Token".into(), "synthetic-token".into())]),
                    ..Default::default()
                },
            ).unwrap()
        }

        async fn resolve(&self, account: &Account, max: Option<u64>, direct: bool, automatic: bool, profile: Value) -> Result<Resolution, AppError> {
            resolve_selected(
                &self.accounts, &self.gateway, &self.prepared, &account.id, "video",
                profile, max, direct, automatic, None,
            ).await
        }

        fn calls(&self, case: &str) -> Vec<ProbeCall> {
            self.calls.lock().unwrap().iter().filter(|call| call.case == case).cloned().collect()
        }
    }

    fn assert_probe_fixture_auth(headers: &axum::http::HeaderMap) {
        if let Some(auth) = headers.get("authorization").and_then(|value| value.to_str().ok()) {
            assert_eq!(crate::accounts::extract_mediabrowser_param(auth, "Token").as_deref(), Some("synthetic-token"));
        } else {
            assert_eq!(headers["x-emby-token"], "synthetic-token");
        }
    }

    fn fixture_profile() -> Value {
        json!({"DirectPlayProfiles":[{"Type":"Video"}],
            "TranscodingProfiles":[{"Type":"Video","Container":"mp4","Protocol":"hls","VideoCodec":"h264","AudioCodec":"aac","Context":"Streaming"}]})
    }

    fn assert_probe_then_playback(calls: &[ProbeCall], cap: Option<u64>, direct: bool) {
        assert_eq!(calls.iter().map(|call| call.method).collect::<Vec<_>>(), ["probe", "playback"]);
        assert_eq!(calls[0].query.get("size").map(String::as_str), Some("5000000"));
        let query = &calls[1].query;
        assert_eq!(query.get("MaxStreamingBitrate").map(|v| v.parse::<u64>().unwrap()), cap);
        let profile = &calls[1].body.as_ref().unwrap()["DeviceProfile"];
        assert_eq!(profile["MaxStreamingBitrate"].as_u64(), cap);
        if direct {
            assert_eq!(query.get("EnableDirectPlay").map(String::as_str), Some("true"));
            assert_eq!(query.get("EnableDirectStream").map(String::as_str), Some("true"));
            assert_eq!(query.get("EnableTranscoding").map(String::as_str), Some("false"));
        } else {
            assert!(!query.contains_key("EnableDirectPlay") && !query.contains_key("EnableDirectStream") && !query.contains_key("EnableTranscoding"));
        }
    }

    fn assert_independent_limits(calls: &[ProbeCall], static_limit: Option<u64>, music_limit: Option<u64>) {
        let profile = &calls[1].body.as_ref().unwrap()["DeviceProfile"];
        assert_eq!(profile["MaxStaticBitrate"].as_u64(), static_limit);
        assert_eq!(profile["MusicStreamingTranscodingBitrate"].as_u64(), music_limit);
    }

    #[tokio::test]
    async fn automatic_bitrate_unavailable_preserves_negotiation_but_manual_probe_stays_strict() {
        let fixture = ProbeFixture::launch().await;
        for (case, provider) in [
            ("missing", "emby"), ("method", "jellyfin"), ("unimplemented", "emby"),
            ("short", "jellyfin"), ("partial", "emby"),
        ] {
            let account = fixture.account(case, provider);
            let result = fixture.resolve(&account, None, false, true, fixture_profile()).await.unwrap();
            assert_eq!(result.context.unwrap().play_method, "Transcode");
            assert_probe_then_playback(&fixture.calls(case), Some(8_000_000), false);
            assert_independent_limits(&fixture.calls(case), Some(8_000_000), Some(8_000_000));
            assert!(bitrate(&fixture.accounts, &fixture.gateway, &account.id, uuid::Uuid::new_v4().to_string()).await.is_err());
            assert_eq!(fixture.calls(case).iter().map(|call| call.method).collect::<Vec<_>>(), ["probe", "playback", "probe"]);
        }
    }

    #[tokio::test]
    async fn automatic_bitrate_does_not_hide_access_transport_or_malformed_response_errors() {
        let fixture = ProbeFixture::launch().await;
        for (case, provider) in [
            ("unauthorized", "jellyfin"), ("forbidden", "jellyfin"),
            ("teapot", "emby"), ("legal", "emby"), ("rate", "jellyfin"),
            ("server", "jellyfin"), ("unavailable", "jellyfin"), ("broken", "jellyfin"),
            ("html", "emby"), ("json", "jellyfin"), ("empty", "jellyfin"), ("oversized", "jellyfin"),
        ] {
            let account = fixture.account(case, provider);
            let err = fixture.resolve(&account, None, false, true, fixture_profile()).await.err()
                .unwrap_or_else(|| panic!("{case} must fail"));
            match case {
                "unauthorized" => assert_eq!(err.source_http_status, Some(401)),
                "forbidden" => assert_eq!(err.source_http_status, Some(403)),
                "teapot" => assert_eq!(err.source_http_status, Some(418)),
                "legal" => assert_eq!(err.source_http_status, Some(451)),
                "rate" => assert_eq!(err.source_http_status, Some(429)),
                "html" | "json" | "empty" | "oversized" => assert_eq!(err.source_http_status, None),
                _ => {}
            }
            match case {
                "unauthorized" | "forbidden" => assert!(err.message.contains("服务器拒绝访问")),
                "teapot" => assert!(err.message.contains("HTTP 418")),
                "legal" => assert!(err.message.contains("HTTP 451")),
                "rate" | "server" | "unavailable" => assert!(err.message.contains("服务器播放请求失败")),
                "html" | "json" | "empty" | "oversized" => assert!(err.message.contains("服务器没有返回完整的测速数据")),
                "broken" => assert_ne!(err.code, "SERVER_PLAYBACK"),
                _ => unreachable!(),
            }
            assert_eq!(fixture.calls(case).iter().map(|call| call.method).collect::<Vec<_>>(), ["probe"], "{case} unexpectedly negotiated playback");
        }
    }

    #[tokio::test]
    async fn automatic_bitrate_preserves_complete_measurements_direct_only_and_explicit_quality() {
        let fixture = ProbeFixture::launch().await;
        let full = fixture.account("full", "jellyfin");
        let measured = bitrate(&fixture.accounts, &fixture.gateway, &full.id, uuid::Uuid::new_v4().to_string()).await.unwrap();
        assert_eq!(measured.bytes, 5_000_000);
        assert!((1..=360_000_000).contains(&measured.max_streaming_bitrate));
        let mut full_profile = fixture_profile();
        // A complete 5 MB response within the 30 s API budget measures >1 Mbps;
        // a fallback constrained by this profile would be exactly 1 Mbps.
        full_profile["MaxStreamingBitrate"] = 1_000_000.into();
        let result = fixture.resolve(&full, None, false, true, full_profile).await.unwrap();
        assert!(matches!(result.context.unwrap().play_method, "DirectPlay" | "Transcode"));
        let calls = fixture.calls("full");
        assert_eq!(calls.len(), 3);
        let measured_query = calls[2].query.get("MaxStreamingBitrate").unwrap().parse::<u64>().unwrap();
        assert!((1_000_001..=360_000_000).contains(&measured_query));
        assert_probe_then_playback(&calls[1..], Some(measured_query), false);
        assert_independent_limits(&calls[1..], Some(measured_query), Some(measured_query));

        let direct = fixture.account("direct", "emby");
        let result = fixture.resolve(&direct, None, true, true, fixture_profile()).await.unwrap();
        assert_eq!(result.context.unwrap().play_method, "DirectPlay");
        assert_probe_then_playback(&fixture.calls("direct"), None, true);
        assert_independent_limits(&fixture.calls("direct"), None, None);

        let direct_cap = fixture.account("direct-cap", "jellyfin");
        let result = fixture.resolve(&direct_cap, Some(3_000_000), true, true, fixture_profile()).await.unwrap();
        assert_eq!(result.context.unwrap().play_method, "DirectPlay");
        assert_probe_then_playback(&fixture.calls("direct-cap"), Some(3_000_000), true);
        assert_independent_limits(&fixture.calls("direct-cap"), Some(3_000_000), Some(3_000_000));

        let no_source = fixture.account("direct-no-source", "jellyfin");
        let err = fixture.resolve(&no_source, None, true, true, fixture_profile()).await.err().unwrap();
        assert!(err.message.contains("服务器没有符合当前设备配置的播放源"));
        assert_probe_then_playback(&fixture.calls("direct-no-source"), None, true);

        let lower = fixture.account("lower", "jellyfin");
        let mut profile = fixture_profile();
        profile["MaxStreamingBitrate"] = 6_000_000.into();
        profile["MaxStaticBitrate"] = 12_000_000.into();
        profile["MusicStreamingTranscodingBitrate"] = 192_000.into();
        assert_eq!(fixture.resolve(&lower, Some(4_000_000), false, true, profile).await.unwrap().context.unwrap().play_method, "Transcode");
        assert_probe_then_playback(&fixture.calls("lower"), Some(4_000_000), false);
        assert_independent_limits(&fixture.calls("lower"), Some(12_000_000), Some(192_000));

        let lower_streaming = fixture.account("lower-streaming", "emby");
        let mut profile = fixture_profile();
        profile["MaxStreamingBitrate"] = 2_000_000.into();
        profile["MaxStaticBitrate"] = 1_000_000.into();
        profile["MusicStreamingTranscodingBitrate"] = 192_000.into();
        assert_eq!(fixture.resolve(&lower_streaming, Some(4_000_000), false, true, profile).await.unwrap().context.unwrap().play_method, "Transcode");
        assert_probe_then_playback(&fixture.calls("lower-streaming"), Some(2_000_000), false);
        assert_independent_limits(&fixture.calls("lower-streaming"), Some(1_000_000), Some(192_000));

        let explicit = fixture.account("explicit", "emby");
        let result = fixture.resolve(&explicit, Some(80_000_000), false, false, fixture_profile()).await.unwrap();
        assert_eq!(result.context.unwrap().play_method, "DirectPlay");
        let calls = fixture.calls("explicit");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].method, "playback");
        assert_eq!(calls[0].query.get("MaxStreamingBitrate").map(String::as_str), Some("80000000"));
        assert_eq!(calls[0].body.as_ref().unwrap()["DeviceProfile"]["MaxStreamingBitrate"], 80_000_000);
    }

    #[tokio::test]
    async fn malformed_optional_subtitle_does_not_abort_video_or_substitute_an_explicit_track() {
        use axum::{routing::post, Json, Router};
        use std::sync::atomic::{AtomicUsize, Ordering};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(AtomicUsize::new(0));
        let playback_calls = calls.clone();
        let router = Router::new().route("/prefix/Items/video/PlaybackInfo", post(move |headers: axum::http::HeaderMap| {
            let calls = playback_calls.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                if let Some(auth) = headers.get("authorization").and_then(|value| value.to_str().ok()) {
                    assert_eq!(crate::accounts::extract_mediabrowser_param(auth, "Token").as_deref(), Some("synthetic-token"));
                } else {
                    assert_eq!(headers["x-emby-token"], "synthetic-token");
                }
                Json(json!({
                    "PlaySessionId":"synthetic-session",
                    "MediaSources":[{
                        "Id":"valid-video", "SupportsDirectPlay":false,
                        "TranscodingUrl":"/Videos/video/master.m3u8",
                        "MediaStreams":[
                            {"Type":"Subtitle","IsExternal":true,"Codec":"srt"},
                            {"Type":"Subtitle","IsExternal":true,"Index":4,"DeliveryUrl":"file:///synthetic"},
                            {"Type":"Subtitle","IsExternal":true,"Index":5,"DeliveryUrl":"https://foreign.test/invalid"},
                            {"Type":"Subtitle","IsExternal":true,"Index":6,"DeliveryUrl":"/\t/foreign.test/subtitle"},
                            {"Type":"Subtitle","IsExternal":true,"Index":7,"DeliveryUrl":"/subtitles/valid.srt","DisplayTitle":"Valid"}
                        ]
                    }]
                }))
            }
        }));
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let directory = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(directory.path(), Box::<MemoryVault>::default()).unwrap();
        let gateway = Gateway::new(Arc::new(|_| Box::pin(async { Err(error("unexpected fixture refresh")) }))).unwrap();
        let prepared = PreparedMedia::default();
        let account = accounts.save_login(
            Account {
                id: String::new(), provider_id: "emby".into(), name: "fixture".into(),
                base_url: format!("{base}/prefix"), user_id: "fixture-user".into(),
                device_id: "fixture-device".into(), auth_origins: vec![base.clone()],
            },
            crate::accounts::Credentials {
                headers: Headers::from([("X-Emby-Token".into(), "synthetic-token".into())]),
                ..Default::default()
            },
        ).unwrap();
        let result = resolve_selected(
            &accounts, &gateway, &prepared, &account.id, "video",
            json!({"DirectPlayProfiles":[{"Type":"Video"}],"TranscodingProfiles":[{"Type":"Video","Protocol":"hls"}]}),
            None, false, false, None,
        ).await.unwrap();
        let mut media = result.media;
        assert!(media.url.starts_with("boxplayer-prepared:"));
        assert_eq!(result.context.as_ref().unwrap().play_method, "Transcode");
        let subtitles = gateway.take_subtitles(&media);
        assert_eq!(subtitles.len(), 1);
        assert_eq!(subtitles[0].title, "Valid");
        assert_eq!(subtitles[0].media.url, format!("{base}/prefix/subtitles/valid.srt"));
        assert!(subtitles[0].media.headers.values().any(|value| value.contains("synthetic-token")));
        prepared.hydrate(&mut media).unwrap();
        assert_eq!(media.url, format!("{base}/prefix/Videos/video/master.m3u8"));
        let selection = gateway.server_selection(&media).unwrap();
        let err = quality_media(
            &accounts, &gateway, &media, &selection, "420000", result.context.as_ref(),
            Some(TrackChange { kind: TrackKind::Subtitle, index: 99 }), false,
        ).await.err().unwrap();
        assert!(err.message.contains("服务器轨道已不可用"));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        task.abort();
    }

    #[tokio::test]
    async fn automatic_media_source_skips_missing_identity_without_changing_explicit_version_or_quality() {
        use axum::{extract::Path, routing::post, Json, Router};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new().route("/prefix/Items/{item}/PlaybackInfo", post(
            |Path(item): Path<String>, headers: axum::http::HeaderMap| async move {
                if let Some(auth) = headers.get("authorization").and_then(|value| value.to_str().ok()) {
                    assert_eq!(crate::accounts::extract_mediabrowser_param(auth, "Token").as_deref(), Some("synthetic-token"));
                } else {
                    assert_eq!(headers["x-emby-token"], "synthetic-token");
                }
                let mut sources = vec![
                    json!({"SupportsDirectPlay":true,"Bitrate":1_000_000}),
                    json!({"Id":null,"SupportsDirectPlay":true,"Bitrate":1_000_000}),
                    json!({"Id":"","SupportsDirectPlay":true,"Bitrate":1_000_000}),
                    json!({"Id":"   \t","SupportsDirectPlay":true,"Bitrate":1_000_000}),
                    json!({"Id":17,"SupportsDirectPlay":true,"Bitrate":1_000_000})
                ];
                if item == "mixed" {
                    sources.extend([
                        json!({"Id":"first","SupportsDirectPlay":true,"Bitrate":10_000_000}),
                        json!({"Id":"second","SupportsDirectPlay":true,"Bitrate":15_000_000}),
                        json!({"Id":" exact-id ","SupportsDirectPlay":true,"Bitrate":16_000_000}),
                        json!({"Id":"unplayable","SupportsDirectPlay":false}),
                        json!({"Id":"transcode","TranscodingUrl":"/Videos/mixed/master.m3u8"})
                    ]);
                }
                Json(json!({"PlaySessionId":"fixture-session","MediaSources":sources}))
            },
        ));
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let directory = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(directory.path(), Box::<MemoryVault>::default()).unwrap();
        let gateway = Gateway::new(Arc::new(|_| Box::pin(async { Err(error("unexpected fixture refresh")) }))).unwrap();
        let prepared = PreparedMedia::default();
        let profile = json!({"DirectPlayProfiles":[{"Type":"Video"}],"TranscodingProfiles":[{"Type":"Video","Protocol":"hls"}]});
        for provider in ["emby", "jellyfin"] {
            let account = accounts.save_login(
                Account {
                    id: String::new(), provider_id: provider.into(), name: "fixture".into(),
                    base_url: format!("{base}/prefix"), user_id: "fixture-user".into(),
                    device_id: "fixture-device".into(), auth_origins: vec![base.clone()],
                },
                crate::accounts::Credentials {
                    headers: Headers::from([("X-Emby-Token".into(), "synthetic-token".into())]),
                    ..Default::default()
                },
            ).unwrap();
            for (preferred, limit, direct, expected, method) in [
                (None, None, false, "first", "DirectPlay"),
                (Some("second"), None, false, "second", "DirectPlay"),
                (Some(" exact-id "), None, false, " exact-id ", "DirectPlay"),
                (None, Some(5_000_000), false, "transcode", "Transcode"),
                (None, Some(5_000_000), true, "first", "DirectPlay"),
            ] {
                let result = resolve_selected(&accounts, &gateway, &prepared, &account.id, "mixed",
                    profile.clone(), limit, direct, false, preferred).await.unwrap();
                let context = result.context.unwrap();
                assert_eq!(context.media_source_id, expected);
                assert_eq!(context.play_method, method);
                assert!(result.media.url.starts_with("boxplayer-prepared:"));
            }
            for preferred in ["", "   \t", "exact-id", "does-not-exist", "unplayable"] {
                assert!(resolve_selected(&accounts, &gateway, &prepared, &account.id, "mixed",
                    profile.clone(), None, false, false, Some(preferred)).await.is_err(),
                    "an explicit missing/malformed/unplayable version must fail");
            }
            assert!(resolve_selected(&accounts, &gateway, &prepared, &account.id, "all-invalid",
                profile.clone(), None, false, false, None).await.is_err());
        }
        task.abort();
    }

    #[tokio::test]
    async fn plex_automatic_media_source_skips_unidentified_version_preserves_explicit_choice() {
        use axum::{extract::Path, routing::get, Json, Router};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new().route("/prefix/library/metadata/{item}", get(
            |Path(item): Path<String>, headers: axum::http::HeaderMap| async move {
                assert_eq!(headers["x-plex-token"], "synthetic-token");
                let mut rows = vec![json!({}), json!({"id":"","Part":[{}]}), json!({"id":"   \t","Part":[{"key":"  \t "}]})];
                if item == "mixed" {
                    rows.extend([
                        json!({"id":"first","Part":[{"key":"/library/parts/first/file"}]}),
                        json!({"id":2,"Part":[{"key":"/library/parts/second/file"}]}),
                        json!({"id":" exact-id ","Part":[{"key":"/library/parts/spaced/file"}]})
                    ]);
                } else if item == "key-version" {
                    rows.push(json!({"id":"   \t","Part":[{"key":"/library/parts/keyonly/file"}]}));
                }
                Json(json!({"MediaContainer":{"Metadata":[{"ratingKey":item,"Media":rows}]}}))
            },
        ));
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let directory = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(directory.path(), Box::<MemoryVault>::default()).unwrap();
        let gateway = Gateway::new(Arc::new(|_| Box::pin(async { Err(error("unexpected fixture refresh")) }))).unwrap();
        let prepared = PreparedMedia::default();
        let account = accounts.save_login(
            Account {
                id: String::new(), provider_id: "plex".into(), name: "fixture".into(),
                base_url: format!("{base}/prefix"), user_id: "fixture-user".into(),
                device_id: "fixture-device".into(), auth_origins: vec![base.clone()],
            },
            crate::accounts::Credentials {
                headers: Headers::from([("X-Plex-Token".into(), "synthetic-token".into())]),
                ..Default::default()
            },
        ).unwrap();
        for (preferred, expected_source, part) in [
            (None, "first", "first"), (Some("2"), "2", "second"),
            (Some(" exact-id "), " exact-id ", "spaced"),
        ] {
            let result = resolve_selected(&accounts, &gateway, &prepared, &account.id, "mixed",
                json!({}), None, false, false, preferred).await.unwrap();
            let mut media = result.media;
            prepared.hydrate(&mut media).unwrap();
            assert_eq!(media.url, format!("{base}/prefix/library/parts/{part}/file"));
            let selection = gateway.server_selection(&media).unwrap();
            assert_eq!(selection.source_id(), expected_source);
        }
        // Keep the existing Part-key identity fallback for a version without
        // a usable Plex id rather than discarding an otherwise valid part.
        for preferred in [None, Some("/library/parts/keyonly/file")] {
            let result = resolve_selected(&accounts, &gateway, &prepared, &account.id, "key-version",
                json!({}), None, false, false, preferred).await.unwrap();
            let mut media = result.media;
            prepared.hydrate(&mut media).unwrap();
            assert_eq!(gateway.server_selection(&media).unwrap().source_id(), "/library/parts/keyonly/file");
        }
        for preferred in ["", "   \t", "exact-id", "unknown"] {
            assert!(resolve_selected(&accounts, &gateway, &prepared, &account.id, "mixed",
                json!({}), None, false, false, Some(preferred)).await.is_err());
        }
        assert!(resolve_selected(&accounts, &gateway, &prepared, &account.id, "all-invalid",
            json!({}), None, false, false, None).await.is_err());
        task.abort();
    }

    #[tokio::test]
    async fn emby_risk_control_and_empty_stream_return_explicit_messages() {
        use axum::{http::StatusCode, routing::post, Json, Router};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new()
            .route(
                "/Items/forbidden/PlaybackInfo",
                post(|| async { (StatusCode::FORBIDDEN, "blocked") }),
            )
            .route(
                "/Items/teapot/PlaybackInfo",
                post(|| async { (StatusCode::IM_A_TEAPOT, "waf") }),
            )
            .route(
                "/Items/html/PlaybackInfo",
                post(|| async { (StatusCode::OK, "<html>Just a moment...</html>") }),
            )
            .route(
                "/Items/empty/PlaybackInfo",
                post(|| async { Json(json!({"PlaySessionId":"s1","MediaSources":[]})) }),
            )
            .route(
                "/Items/missing/PlaybackInfo",
                post(|| async { Json(json!({"PlaySessionId":"s1"})) }),
            )
            .route(
                "/Items/nourl/PlaybackInfo",
                post(|| async {
                    Json(json!({"PlaySessionId":"s1","MediaSources":[{"Id":"src","SupportsDirectPlay":false,"SupportsDirectStream":true}]}))
                }),
            );
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let directory = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(directory.path(), Box::<MemoryVault>::default()).unwrap();
        let gateway = Gateway::new(Arc::new(|_| {
            Box::pin(async { Err(error("unused test refresh")) })
        }))
        .unwrap();
        let prepared = PreparedMedia::default();
        let account = accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "emby".into(),
                    name: "emby".into(),
                    base_url: base.clone(),
                    user_id: "user".into(),
                    device_id: "device".into(),
                    auth_origins: vec![base],
                },
                crate::accounts::Credentials {
                    headers: Headers::from([("X-Emby-Token".into(), "synthetic-token".into())]),
                    ..Default::default()
                },
            )
            .unwrap();
        for (item, expected_fragment) in [
            ("forbidden", "Emby 服务器拒绝访问"),
            ("teapot", "HTTP 418"),
            ("html", "Emby 返回了无效的播放数据"),
            ("empty", "Emby 未返回可用视频流数据"),
            ("missing", "Emby 未返回可用视频流数据"),
            ("nourl", "服务器没有符合当前设备配置的播放源"),
        ] {
            let err = resolve_selected(
                &accounts,
                &gateway,
                &prepared,
                &account.id,
                item,
                json!({"DirectPlayProfiles":[],"TranscodingProfiles":[]}),
                None,
                false,
                false,
                None,
            )
            .await
            .err()
            .unwrap_or_else(|| panic!("expected error for item {item}"));
            assert!(
                err.message.contains(expected_fragment),
                "item {item}: got '{}', expected to contain '{expected_fragment}'",
                err.message
            );
        }
        task.abort();
    }

    #[test]
    fn emby_direct_play_prefers_direct_stream_url_and_includes_session_and_tag() {
        let emby = Account {
            id: "emby-acc".into(),
            provider_id: "emby".into(),
            name: "Emby".into(),
            base_url: "http://emby.test:8096/emby".into(),
            user_id: "user1".into(),
            device_id: "dev1".into(),
            auth_origins: vec!["http://emby.test:8096".into()],
        };
        let with_direct = json!({
            "Id": "src-1",
            "ETag": "etag-abc",
            "DirectStreamUrl": "/Videos/42/stream.mkv?Static=true&MediaSourceId=src-1&PlaySessionId=ps-1&api_key=tok",
        });
        assert_eq!(
            direct_play_url(&emby, "42", "src-1", &with_direct, "ps-1").unwrap(),
            "http://emby.test:8096/emby/Videos/42/stream.mkv?Static=true&MediaSourceId=src-1&PlaySessionId=ps-1&api_key=tok"
        );

        let without_direct = json!({
            "Id": "src-1",
            "ETag": "etag-abc",
        });
        let fallback = direct_play_url(&emby, "42", "src-1", &without_direct, "ps-1").unwrap();
        let parsed = url::Url::parse(&fallback).unwrap();
        assert_eq!(parsed.path(), "/emby/Videos/42/stream");
        let params: std::collections::BTreeMap<_, _> = parsed.query_pairs().into_owned().collect();
        assert_eq!(params.get("Static").map(String::as_str), Some("true"));
        assert_eq!(params.get("MediaSourceId").map(String::as_str), Some("src-1"));
        assert_eq!(params.get("DeviceId").map(String::as_str), Some("dev1"));
        assert_eq!(params.get("PlaySessionId").map(String::as_str), Some("ps-1"));
        assert_eq!(params.get("Tag").map(String::as_str), Some("etag-abc"));

        let jellyfin = Account {
            provider_id: "jellyfin".into(),
            base_url: "http://emby.test:8096".into(),
            ..emby
        };
        let jf_url = direct_play_url(&jellyfin, "42", "src-1", &with_direct, "ps-1").unwrap();
        assert!(jf_url.starts_with("http://emby.test:8096/Videos/42/stream?"));
        assert!(jf_url.contains("PlaySessionId=ps-1"));
        assert!(jf_url.contains("Tag=etag-abc"));
    }
}

pub async fn file_media(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    prepared: &PreparedMedia,
    account_id: &str,
    item_id: &str,
) -> Result<ResolvedMedia, AppError> {
    file_media_selected(accounts,gateway,prepared,account_id,item_id,None).await
}
pub async fn file_media_selected(
    accounts: &Accounts,
    gateway: &Arc<Gateway>,
    prepared: &PreparedMedia,
    account_id: &str,
    item_id: &str,
    selected_source:Option<&str>,
) -> Result<ResolvedMedia, AppError> {
    if item_id.trim().is_empty() || item_id.len() > 1024 {
        return Err(error("媒体标识无效"));
    }
    let account = owner(accounts, account_id)?;
    let mut media = if account.provider_id == "plex" {
        let mut result = resolve_selected(
            accounts,
            gateway,
            prepared,
            account_id,
            item_id,
            json!({"DirectPlayProfiles":[],"TranscodingProfiles":[]}),
            None,
            true,
            false,
            selected_source,
        )
        .await?
        .media;
        prepared.hydrate(&mut result)?;
        result
    } else {
        let mut url =
            url::Url::parse(&endpoint(&account, if selected_source.is_some(){"Videos/"}else{"Items/"})).map_err(|_| error("服务器地址无效"))?;
        url.path_segments_mut()
            .map_err(|_| error("服务器地址无效"))?
            .pop_if_empty()
            .push(item_id)
            .push(if selected_source.is_some(){"stream"}else{"Download"});
        if let Some(source)=selected_source{url.query_pairs_mut().extend_pairs([("static","true"),("mediaSourceId",source)]);}
        ResolvedMedia {
            schema_version: 1,
            source_id: account.id.clone(),
            account_id: account.id,
            file_id: item_id.into(),
            url: url.into(),
            headers: Headers::new(),
            expires_at: None,
        }
    };
    accounts.media_headers(&mut media)?;
    crate::gateway::apply_server_media_user_agent(&media.url, &mut media.headers);
    Ok(media)
}
