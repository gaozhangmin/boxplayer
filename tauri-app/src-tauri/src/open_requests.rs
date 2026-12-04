use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use url::Url;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRequest {
    pub kind: &'static str,
    pub value: String,
}

#[derive(Default)]
pub struct OpenInbox {
    pub pending: Vec<OpenRequest>,
    recent: Vec<(String, Instant)>,
}
impl OpenInbox {
    pub fn take_pending(&mut self) -> Vec<OpenRequest> {
        std::mem::take(&mut self.pending)
    }

    pub fn push(
        &mut self,
        values: impl IntoIterator<Item = String>,
        now: Instant,
    ) -> Vec<OpenRequest> {
        self.recent
            .retain(|(_, time)| now.saturating_duration_since(*time) < Duration::from_secs(2));
        let mut incoming = Vec::new();
        for value in values {
            let (kind, value) = if value.starts_with("boxplayer://") {
                ("deepLink", value)
            } else if let Some(path) = local_file_path(&value) {
                let Ok(path) = path.into_os_string().into_string() else {
                    continue;
                };
                ("file", path)
            } else {
                continue;
            };
            // macOS delivers URLs via both RunEvent::Opened and the deep-link plugin.
            if self.recent.iter().any(|(seen, _)| seen == &value) {
                continue;
            }
            self.recent.push((value.clone(), now));
            incoming.push(OpenRequest { kind, value });
        }
        self.pending.extend(incoming.iter().cloned());
        if self.pending.len() > 20 {
            self.pending.drain(..self.pending.len() - 20);
        }
        if self.recent.len() > 20 {
            self.recent.drain(..self.recent.len() - 20);
        }
        incoming
    }
}

fn local_file_path(value: &str) -> Option<PathBuf> {
    let path = if value.contains("://") {
        let url = Url::parse(value).ok()?;
        if url.scheme() != "file"
            || url.host().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return None;
        }
        url.to_file_path().ok()?
    } else {
        if value.starts_with('-') {
            return None;
        }
        Path::new(value).to_path_buf()
    };
    path.is_file().then_some(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deduplicates_double_os_delivery_but_allows_a_later_user_request() {
        let mut inbox = OpenInbox::default();
        let now = Instant::now();
        let url = "boxplayer://test".to_string();
        assert_eq!(inbox.push([url.clone()], now).len(), 1);
        assert_eq!(inbox.take_pending()[0].value, url);
        assert!(inbox.take_pending().is_empty());
        assert!(inbox
            .push([url.clone()], now + Duration::from_millis(20))
            .is_empty());
        assert_eq!(inbox.push([url], now + Duration::from_secs(3)).len(), 1);
    }
    #[test]
    fn rejects_production_protocols_and_bounds_pending_requests() {
        let mut inbox = OpenInbox::default();
        let now = Instant::now();
        assert!(inbox
            .push(
                ["boxplayer-auth://secret".into(), "--autostart".into()],
                now
            )
            .is_empty());
        inbox.push((0..30).map(|i| format!("boxplayer://test/{i}")), now);
        assert_eq!(inbox.pending.len(), 20);
        assert_eq!(inbox.pending[0].value, "boxplayer://test/10");
    }

    #[test]
    fn opens_local_file_urls_and_deduplicates_the_decoded_path() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Film #1.mp4");
        std::fs::write(&path, []).unwrap();
        let file_url = Url::from_file_path(&path).unwrap();
        let path = path.into_os_string().into_string().unwrap();
        let mut inbox = OpenInbox::default();
        let now = Instant::now();

        let opens = inbox.push([file_url.as_str().into(), path.clone()], now);
        assert_eq!(opens.len(), 1);
        assert_eq!(opens[0].kind, "file");
        assert_eq!(opens[0].value, path);
        assert!(inbox
            .push(
                [
                    format!("file://remote{}", file_url.path()),
                    format!("{file_url}.missing"),
                    Url::from_directory_path(dir.path()).unwrap().into(),
                ],
                now
            )
            .is_empty());
    }
}
