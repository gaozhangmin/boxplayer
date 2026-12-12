use super::{ffi::Mpv, source_or_stop, Subtitle};
use crate::{gateway::Gateway, settings::AppError};
use std::{future::Future, path::Path, pin::Pin, sync::Arc};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

#[derive(Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Discovery {
    pub(crate) parent: String,
    pub(crate) file_name: String,
}

impl Discovery {
    pub(crate) fn valid(&self) -> bool {
        self.parent.len() <= 4096 && !self.parent.contains('\0')
            && !self.file_name.is_empty() && self.file_name.len() <= 2048 && !self.file_name.contains('\0')
    }
}

pub(super) type DiscoveryTask = Pin<Box<dyn Future<Output = Vec<Subtitle>> + Send>>;

#[derive(Clone)]
pub(super) enum Selection {
    First,
    File(String),
}

impl Selection {
    fn matches(&self, file_id: &str) -> bool {
        match self {
            Self::First => true,
            Self::File(id) => id == file_id,
        }
    }
}

struct Source {
    location: String,
    gateway: Option<Arc<Gateway>>,
}

impl Drop for Source {
    fn drop(&mut self) {
        if let Some(gateway) = self.gateway.take() {
            let location = std::mem::take(&mut self.location);
            tauri::async_runtime::spawn(async move { gateway.revoke(&location).await });
        }
    }
}

struct Prepared {
    source: Source,
    title: String,
    file_id: String,
}

impl Prepared {
    async fn resolve(
        subtitle: Subtitle,
        gateway: &Arc<Gateway>,
        producer: &CancellationToken,
        owner: &CancellationToken,
    ) -> Result<Self, AppError> {
        let source = if subtitle.media.url.starts_with("file://") {
            let location = url::Url::parse(&subtitle.media.url)
                .ok()
                .and_then(|url| url.to_file_path().ok())
                .ok_or_else(|| AppError::new("SUBTITLE_URL", "Invalid subtitle URL", false))?
                .to_string_lossy()
                .into_owned();
            Source { location, gateway: None }
        } else {
            let location = source_or_stop(
                producer, gateway.register_scoped(subtitle.media.clone(), owner),
            ).await?;
            Source { location, gateway: Some(gateway.clone()) }
        };
        Ok(Self { source, title: subtitle.title, file_id: subtitle.media.file_id })
    }

    fn track_id(&self, mpv: &Mpv) -> Option<i64> {
        let list = mpv.json("track-list")?;
        list.as_array()?.iter().filter(|track| track["type"].as_str() == Some("sub"))
            .find(|track| {
                let Some(filename) = track["external-filename"].as_str() else { return false };
                if self.source.gateway.is_some() {
                    filename == self.source.location
                } else {
                    Path::new(filename) == Path::new(&self.source.location)
                }
            })?["id"].as_i64()
    }
}

/// Only the player thread issues mpv commands. Source resolution runs off-thread,
/// and at most one sub-add command is outstanding. Replies are scoped to this load.
#[derive(Default)]
pub(super) struct Sidecars {
    cancel: Option<CancellationToken>,
    ready: Option<mpsc::Receiver<Prepared>>,
    pending: Option<(u64, Prepared)>,
    installed: Vec<(i64, Prepared)>,
    next_id: u64,
    pub(super) primary: Option<Selection>,
    pub(super) secondary: Option<Selection>,
}

impl Sidecars {
    pub(super) fn start(
        &mut self,
        gateway: Arc<Gateway>,
        worker_cancel: &CancellationToken,
        subtitles: Vec<Subtitle>,
        discovery: Option<DiscoveryTask>,
    ) {
        if subtitles.is_empty() && discovery.is_none() {
            return;
        }
        let cancel = worker_cancel.child_token();
        let producer_cancel = cancel.clone();
        let owner = worker_cancel.clone();
        let (send, receive) = mpsc::channel(1);
        self.cancel = Some(cancel);
        self.ready = Some(receive);
        tauri::async_runtime::spawn(async move {
            let batches = std::iter::once(
                Box::pin(std::future::ready(subtitles)) as DiscoveryTask,
            ).chain(discovery);
            let mut seen = std::collections::HashSet::new();
            for batch in batches {
                let subtitles = tokio::select! {
                    biased;
                    _ = producer_cancel.cancelled() => return,
                    subtitles = batch => subtitles,
                };
                for subtitle in subtitles {
                    if producer_cancel.is_cancelled() {
                        return;
                    }
                    if !seen.insert(subtitle.media.file_id.clone()) {
                        continue;
                    }
                    match Prepared::resolve(subtitle, &gateway, &producer_cancel, &owner).await {
                        Ok(prepared) => {
                            if send.send(prepared).await.is_err() {
                                return;
                            }
                        }
                        Err(_) if producer_cancel.is_cancelled() => return,
                        Err(_) => log::warn!("Optional subtitle source could not be resolved"),
                    }
                }
            }
        });
    }

    pub(super) fn poll(&mut self, mpv: &mut Mpv) {
        if self.pending.is_some() {
            return;
        }
        let Some(ready) = self.ready.as_mut() else { return };
        match ready.try_recv() {
            Ok(subtitle) => {
                self.next_id += 1;
                let id = self.next_id;
                // Selection happens in complete(), since the user may change
                // the selected track while libmpv is still reading the subtitle.
                if mpv.command_async(id, &["sub-add", &subtitle.source.location, "auto", &subtitle.title]).is_ok() {
                    self.pending = Some((id, subtitle));
                } else {
                    log::warn!("Optional subtitle could not be queued");
                }
            }
            Err(mpsc::error::TryRecvError::Disconnected) => self.ready = None,
            Err(mpsc::error::TryRecvError::Empty) => {}
        }
    }

    pub(super) fn complete(&mut self, mpv: &mut Mpv, id: u64, success: bool) {
        if self.pending.as_ref().is_none_or(|(pending, _)| *pending != id) {
            return;
        }
        let (_, subtitle) = self.pending.take().unwrap();
        if !success {
            log::warn!("Optional subtitle could not be added");
            return;
        }
        let track_id = subtitle.track_id(mpv);
        // Keep the proxy alive for the lifetime of the subtitle track, even if
        // this libmpv version does not expose its external filename.
        self.installed.push((track_id.unwrap_or(-1), subtitle));
        let Some(track_id) = track_id else { return };
        let file_id = &self.installed.last().unwrap().1.file_id;
        for (property, selection) in [("sid", &mut self.primary), ("secondary-sid", &mut self.secondary)] {
            if selection.as_ref().is_some_and(|target| target.matches(file_id))
                && mpv.set(property, &track_id.to_string()).is_ok()
            {
                *selection = None;
            }
        }
    }

    pub(super) fn selection(&self, mpv: &Mpv, property: &str) -> Option<Selection> {
        let track = mpv.string(property).and_then(|value| value.parse::<i64>().ok());
        self.installed.iter().find(|(id, _)| Some(*id) == track)
            .map(|(_, item)| Selection::File(item.file_id.clone()))
            .or_else(|| if property == "sid" { self.primary.clone() } else { self.secondary.clone() })
    }

    pub(super) fn external_file_id(&self, track_id: i64) -> Option<&str> {
        self.installed
            .iter()
            .find(|(id, _)| *id == track_id)
            .map(|(_, item)| item.file_id.as_str())
    }

    pub(super) fn remember_local(&mut self, mpv: &Mpv, location: String, file_id: String) {
        let subtitle = Prepared {
            source: Source { location, gateway: None },
            title: String::new(),
            file_id,
        };
        if let Some(id) = subtitle.track_id(mpv) {
            self.installed.push((id, subtitle));
        }
    }

    pub(super) fn cancel_pending(&mut self, mpv: &mut Mpv) {
        if let Some((id, _)) = &self.pending {
            mpv.abort_async(*id);
        }
        if let Some(cancel) = self.cancel.take() {
            cancel.cancel();
        }
        self.ready = None;
        self.pending = None;
    }

    pub(super) fn reset(&mut self, mpv: &mut Mpv) {
        self.cancel_pending(mpv);
        self.installed.clear();
        self.primary = None;
        self.secondary = None;
    }
}

impl Drop for Sidecars {
    fn drop(&mut self) {
        if let Some(cancel) = self.cancel.take() {
            cancel.cancel();
        }
    }
}
