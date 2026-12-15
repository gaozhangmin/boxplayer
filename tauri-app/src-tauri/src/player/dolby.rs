//! Video only. WASAPI selects exclusive mode for encoded formats itself.
//! Leave PCM, including fallback, on the user's normal audio backend.
use super::ffi::Mpv;
use crate::settings::AppError;
use std::time::{Duration, Instant};

pub(super) fn configure(mpv: &mut Mpv, enabled: bool) -> Result<(), AppError> {
    let formats = if !enabled {
        ""
    } else if cfg!(target_os = "macos") {
        coreaudio_formats(mpv.string("coreaudio-dolby-formats").as_deref())
    } else {
        "eac3,truehd"
    };
    configure_formats(mpv, formats)
}

fn coreaudio_formats(value: Option<&str>) -> &'static str {
    match value {
        Some("eac3") => "eac3",
        Some("truehd") => "truehd",
        Some("eac3,truehd") => "eac3,truehd",
        _ => "",
    }
}

pub(super) fn configure_formats(mpv: &mut Mpv, formats: &str) -> Result<(), AppError> {
    let compatible = !formats.is_empty()
        && mpv.number("speed").unwrap_or(1.0) == 1.0
        && mpv.string("af").unwrap_or_default().is_empty()
        && mpv.number("volume") != Some(0.0);
    mpv.set("audio-spdif", if compatible { formats } else { "" })
}

fn encoded(format: &str) -> bool {
    matches!(format, "spdif-eac3" | "spdif-truehd")
}

pub(super) fn require_pcm(mpv: &Mpv) -> Result<(), AppError> {
    if mpv
        .string("audio-out-params/format")
        .as_deref()
        .is_some_and(encoded)
    {
        return Err(AppError::new(
            "AUDIO_PASSTHROUGH",
            "杜比直通中，请用音响调节音量，或关闭直通后重新打开视频",
            false,
        ));
    }
    Ok(())
}

#[derive(Default)]
pub(super) struct Monitor {
    mismatch: Option<Instant>,
}

impl Monitor {
    fn needs_reset(&mut self, input: &str, output: &str, now: Instant) -> bool {
        if !encoded(input) || input == output {
            self.mismatch = None;
            return false;
        }
        now.duration_since(*self.mismatch.get_or_insert(now)) >= Duration::from_secs(2)
    }

    pub(super) fn poll(&mut self, mpv: &mut Mpv) -> Option<String> {
        let output = mpv.string("audio-out-params/format").unwrap_or_default();
        let input = mpv.string("audio-params/format").unwrap_or_default();
        // mpv normally retries PCM itself. Recover a stuck encoded decoder once per file.
        if self.needs_reset(&input, &output, Instant::now())
            && mpv.string("audio-spdif").is_some_and(|v| !v.is_empty())
        {
            if let Some(id) = mpv.string("aid").filter(|v| v.parse::<u64>().is_ok()) {
                if configure(mpv, false).is_ok() {
                    if let Err(err) = mpv.set("aid", "no").and_then(|_| mpv.set("aid", &id)) {
                        log::warn!("Dolby PCM recovery failed: {:?}", err);
                    }
                }
            }
        }
        if output.is_empty() {
            None
        } else {
            Some(output)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn coreaudio_allows_only_advertised_carriers() {
        for value in [None, Some(""), Some("ac3"), Some("eac3,unknown")] {
            assert_eq!(coreaudio_formats(value), "");
        }
        for value in ["eac3", "truehd", "eac3,truehd"] {
            assert_eq!(coreaudio_formats(Some(value)), value);
        }
    }

    #[test]
    fn only_persistent_encoded_mismatch_needs_recovery() {
        let mut monitor = Monitor::default();
        let t = Instant::now();
        let later = t + Duration::from_secs(3);
        assert!(!monitor.needs_reset("spdif-eac3", "", t));
        assert!(!monitor.needs_reset("spdif-eac3", "spdif-eac3", later));
        assert!(!monitor.needs_reset("spdif-truehd", "s16", later));
        assert!(monitor.needs_reset("spdif-truehd", "s16", later + Duration::from_secs(2)));
        assert!(!monitor.needs_reset("floatp", "s16", later));
    }
}
