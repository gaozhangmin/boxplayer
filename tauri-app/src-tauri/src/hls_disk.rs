//! Per-resource VOD cache. Keys are the gateway's existing opaque child links.
//! Only completed media segments (and their required init maps) earn timeline coverage.
use super::*;
use std::sync::atomic::AtomicU64;
const MAX_PART: usize = 32 << 20;
const LIMIT: usize = 1 << 30;

#[derive(Default)]
pub(super) struct VodCache {
    enabled: AtomicBool,
    state: Mutex<StateData>,
    cursor: AtomicU64,
}
#[derive(Default)]
struct StateData {
    generation: u64,
    manifest: bool,
    separate_tracks: bool,
    by_id: Vec<Arc<Part>>,
    dir: Option<tempfile::TempDir>,
    entries: HashMap<String, Arc<Part>>,
    active: Option<Arc<Vec<Span>>>,
    files: HashMap<usize, FileInfo>,
    bytes: usize,
    clock: u64,
}
struct FileInfo {
    len: usize,
    mime: String,
    used: u64,
}
struct Span {
    id: usize,
    init: Option<usize>,
    start: f64,
    end: f64,
}
struct Part {
    id: usize,
    url: String,
    lock: AsyncMutex<()>,
    timeline: Arc<Vec<Span>>,
    index: Option<usize>,
}
impl StateData {
    fn read(&mut self, id: usize) -> Option<(Vec<u8>, String)> {
        let file = self.files.get_mut(&id)?;
        self.clock += 1;
        file.used = self.clock;
        let data = std::fs::read(self.dir.as_ref()?.path().join(id.to_string())).ok();
        if let Some(bytes) = data.filter(|v| v.len() == file.len) {
            return Some((bytes, file.mime.clone()));
        }
        self.bytes -= file.len;
        self.files.remove(&id);
        None
    }
    fn write(&mut self, id: usize, data: &[u8], mime: String, background: bool) {
        let Some(dir) = self.dir.as_ref() else { return };
        if self.files.contains_key(&id) || data.is_empty() {
            return;
        }
        while self.bytes + data.len() > LIMIT {
            if background {
                return;
            }
            let Some((&old, _)) = self.files.iter().min_by_key(|(_, v)| v.used) else {
                return;
            };
            if std::fs::remove_file(dir.path().join(old.to_string())).is_err() {
                return;
            }
            self.bytes -= self.files.remove(&old).unwrap().len;
        }
        let path = dir.path().join(id.to_string());
        if std::fs::write(&path, data).is_err() {
            let _ = std::fs::remove_file(path);
            return;
        }
        self.bytes += data.len();
        self.clock += 1;
        self.files.insert(
            id,
            FileInfo {
                len: data.len(),
                mime,
                used: self.clock,
            },
        );
    }
}
impl VodCache {
    pub(super) fn register(
        &self,
        text: &str,
        base: &str,
        key: &crate::hls::HlsKey,
        generation: u64,
    ) {
        if !self.enabled.load(Ordering::Relaxed) {
            return;
        }
        let mut state = self.state.lock().unwrap();
        if !self.enabled.load(Ordering::Acquire) || generation != key.generation() {
            return;
        }
        if state.generation != generation {
            *state = StateData {
                generation,
                ..Default::default()
            };
        }
        state.manifest = true;
        // A single media timeline cannot prove simultaneous audio/video coverage.
        if text
            .lines()
            .any(|line| line.trim().starts_with("#EXT-X-MEDIA:") && line.contains("URI="))
        {
            state.separate_tracks = true;
            state.active = None;
        }
        if state.separate_tracks
            || !text.lines().any(|l| l.trim() == "#EXT-X-ENDLIST")
            || [
                "#EXT-X-BYTERANGE",
                "#EXT-X-GAP",
                "#EXT-X-KEY:",
                "BYTERANGE=",
                "#EXT-X-STREAM-INF",
            ]
            .iter()
            .any(|s| text.contains(s))
        {
            return;
        }
        let prefix = format!("{base}/hls/");
        let mut parts = Vec::new();
        let mut spans = Vec::new();
        let mut init = None;
        let mut time = 0.;
        let mut duration = None;
        for line in text.lines().map(str::trim) {
            if let Some(raw) = line.strip_prefix("#EXTINF:") {
                duration = raw
                    .split(',')
                    .next()
                    .and_then(|d| d.parse::<f64>().ok())
                    .filter(|d| d.is_finite() && *d > 0.);
                if duration.is_none() {
                    return;
                }
                continue;
            }
            let map = line.starts_with("#EXT-X-MAP:");
            let link = if map {
                let Some((_, tail)) = line.split_once("URI=\"") else {
                    return;
                };
                tail.split('"').next().unwrap_or("")
            } else if line.is_empty() || line.starts_with('#') {
                continue;
            } else {
                line
            };
            let Some(sealed) = link.strip_prefix(&prefix) else {
                return;
            };
            let Ok(url) = key.open(sealed) else { return };
            let id = state.by_id.len() + parts.len();
            if id >= 65536 {
                return;
            }
            let index = if map {
                init = Some(id);
                None
            } else {
                let Some(d) = duration.take() else { return };
                if !(time + d).is_finite() {
                    return;
                }
                spans.push(Span {
                    id,
                    init,
                    start: time,
                    end: time + d,
                });
                time += d;
                Some(spans.len() - 1)
            };
            parts.push((sealed.to_string(), id, url, index));
        }
        if spans.is_empty() || duration.is_some() {
            return;
        }
        if state.dir.is_none() {
            state.dir = tempfile::Builder::new()
                .prefix("boxplayer-vod-")
                .tempdir()
                .ok();
        }
        if state.dir.is_none() {
            return;
        }
        let timeline = Arc::new(spans);
        for (sealed, id, url, index) in parts {
            let part = Arc::new(Part {
                id,
                url,
                index,
                timeline: timeline.clone(),
                lock: AsyncMutex::new(()),
            });
            state.by_id.push(part.clone());
            state.entries.insert(sealed, part);
        }
    }

    fn ranges(&self, generation: u64) -> Option<Vec<[f64; 2]>> {
        let state = self.state.lock().unwrap();
        if !state.manifest {
            return None;
        }
        let mut ranges: Vec<[f64; 2]> = Vec::new();
        if generation != state.generation {
            return Some(ranges);
        }
        if let Some(active) = &state.active {
            for span in active.iter() {
                if !state.files.contains_key(&span.id)
                    || span.init.is_some_and(|i| !state.files.contains_key(&i))
                {
                    continue;
                }
                if let Some(last) = ranges.last_mut().filter(|s| s[1] == span.start) {
                    last[1] = span.end
                } else {
                    ranges.push([span.start, span.end])
                }
            }
        }
        Some(ranges)
    }
}

impl Gateway {
    pub(crate) async fn enable_vod_cache(&self, url: &str) {
        if let Some(resource) = self.resource_for_url(url).await {
            resource.vod.enabled.store(true, Ordering::Relaxed);
        }
    }
    /// Retry through the same authenticated gateway, without the segment store.
    /// Keep the manifest marker so polling cannot revive stale mpv ranges.
    pub(crate) async fn bypass_vod_cache(&self, url: &str) -> bool {
        let Some(resource) = self.resource_for_url(url).await else {
            return false;
        };
        let old = {
            let mut state = resource.vod.state.lock().unwrap();
            if resource.cancel.is_cancelled()
                || state.entries.is_empty()
                || !resource.vod.enabled.swap(false, Ordering::AcqRel)
            {
                return false;
            }
            resource.vod.cursor.fetch_add(1, Ordering::Relaxed);
            std::mem::replace(
                &mut *state,
                StateData {
                    generation: resource.hls.generation(),
                    manifest: true,
                    ..Default::default()
                },
            )
        };
        tokio::task::spawn_blocking(move || drop(old));
        true
    }

    pub(crate) async fn vod_ranges(&self, url: &str) -> Option<Vec<[f64; 2]>> {
        let resource = self.resource_for_url(url).await?;
        resource.vod.ranges(resource.hls.generation())
    }

    async fn vod_part(
        self: &Arc<Self>,
        resource: &Arc<Resource>,
        part: &Part,
        token: &str,
        generation: u64,
        background: bool,
    ) -> Option<(Vec<u8>, String)> {
        let _guard = part.lock.lock().await;
        if !resource.vod.enabled.load(Ordering::Acquire)
            || generation != resource.hls.generation()
            || resource.cancel.is_cancelled()
        {
            return None;
        }
        let r = resource.clone();
        let id = part.id;
        let hit = tokio::task::spawn_blocking(move || {
            let mut state = r.vod.state.lock().unwrap();
            if state.generation != generation {
                return None;
            }
            state.read(id)
        })
        .await
        .ok()?;
        if hit.is_some() {
            return hit;
        }
        let response = self
            .stream(
                resource.clone(),
                Method::GET,
                HeaderMap::new(),
                token,
                Some((part.url.clone(), generation)),
            )
            .await
            .ok()?;
        if response.status() != StatusCode::OK {
            return None;
        }
        let mime = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_owned();
        let kind = mime
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if kind.contains("mpegurl")
            || kind == "application/json"
            || (kind.starts_with("text/") && kind != "text/plain")
        {
            return None;
        }
        let len = response
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok()?.parse::<usize>().ok());
        if len.is_some_and(|n| n > MAX_PART) {
            return None;
        }
        let bytes = axum::body::to_bytes(response.into_body(), MAX_PART)
            .await
            .ok()?;
        if bytes.is_empty()
            || len.is_some_and(|n| n != bytes.len())
            || bytes.starts_with(b"#EXTM3U")
            || bytes
                .trim_ascii_start()
                .first()
                .is_some_and(|b| matches!(b, b'<' | b'{'))
                && kind == "text/plain"
        {
            return None;
        }
        let r = resource.clone();
        tokio::task::spawn_blocking(move || {
            let mut state = r.vod.state.lock().unwrap();
            if !r.vod.enabled.load(Ordering::Acquire)
                || state.generation != generation
                || r.hls.generation() != generation
                || r.cancel.is_cancelled()
            {
                return None;
            }
            state.write(id, &bytes, mime.clone(), background);
            Some((bytes.to_vec(), mime))
        })
        .await
        .ok()?
    }

    pub(super) async fn cached_child(
        self: &Arc<Self>,
        resource: &Arc<Resource>,
        sealed: &str,
        token: &str,
        generation: u64,
        headers: &HeaderMap,
    ) -> Option<Response> {
        if !resource.vod.enabled.load(Ordering::Relaxed) || headers.contains_key("if-range") {
            return None;
        }
        let part = {
            let state = resource.vod.state.lock().unwrap();
            if state.separate_tracks {
                return None;
            }
            state.entries.get(sealed)?.clone()
        };
        let cursor = part
            .index
            .map(|_| resource.vod.cursor.fetch_add(1, Ordering::Relaxed) + 1);
        let (data, mime) = self
            .vod_part(resource, &part, token, generation, false)
            .await?;
        if !resource.vod.enabled.load(Ordering::Acquire) || resource.hls.generation() != generation
        {
            return None;
        }
        if let (Some(index), Some(cursor)) = (part.index, cursor) {
            let ahead = {
                let mut state = resource.vod.state.lock().unwrap();
                if !resource.vod.enabled.load(Ordering::Acquire)
                    || state.separate_tracks
                    || state.generation != generation
                    || cursor != resource.vod.cursor.load(Ordering::Relaxed)
                {
                    Vec::new()
                } else {
                    state.active = Some(part.timeline.clone());
                    let ids = part
                        .timeline
                        .iter()
                        .skip(index + 1)
                        .take(3)
                        .flat_map(|s| [s.init, Some(s.id)])
                        .flatten()
                        .collect::<std::collections::HashSet<_>>();
                    let mut next = ids
                        .into_iter()
                        .filter(|id| !state.files.contains_key(id))
                        .filter_map(|id| state.by_id.get(id))
                        .cloned()
                        .collect::<Vec<_>>();
                    next.sort_by_key(|p| p.id);
                    next
                }
            };
            if !ahead.is_empty() {
                let gateway = self.clone();
                let resource = resource.clone();
                let token = token.to_owned();
                tokio::spawn(async move {
                    for p in ahead {
                        if cursor != resource.vod.cursor.load(Ordering::Relaxed) {
                            break;
                        }
                        tokio::select! {
                            _=resource.cancel.cancelled()=>break,
                            result=tokio::time::timeout(Duration::from_secs(15),gateway.vod_part(&resource,&p,&token,generation,true))=>if !matches!(result,Ok(Some(_))){break}
                        }
                    }
                });
            }
        }
        let mut builder = Response::builder()
            .header("content-type", mime)
            .header("accept-ranges", "bytes")
            .header("cache-control", "no-store");
        let mut bytes = axum::body::Bytes::from(data);
        if let Some(range) = headers.get("range") {
            let (a, b) = range
                .to_str()
                .ok()?
                .strip_prefix("bytes=")?
                .split_once('-')?;
            let start = a.parse::<usize>().ok()?;
            let end = if b.is_empty() {
                bytes.len() - 1
            } else {
                b.parse::<usize>().ok()?.min(bytes.len() - 1)
            };
            if start > end {
                return None;
            }
            builder = builder.status(206).header(
                "content-range",
                format!("bytes {start}-{end}/{}", bytes.len()),
            );
            bytes = bytes.slice(start..=end);
        }
        builder
            .header("content-length", bytes.len())
            .body(Body::from(bytes))
            .ok()
    }
}
