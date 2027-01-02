use super::ffi::Mpv;
use crate::settings::AppError;

#[derive(Default)]
pub(super) struct HdrOutput {
    restore: Vec<(&'static str, String)>,
}

#[cfg(target_os = "macos")]
const OPTIONS: &[(&str, &str)] = &[
    ("target-colorspace-hint", "yes"),
    ("target-prim", "display-p3"),
    ("target-trc", "pq"),
    ("tone-mapping", "auto"),
    ("hdr-compute-peak", "yes"),
    ("gamut-mapping-mode", "perceptual"),
    ("cocoa-cb-output-csp", "display-p3-pq"),
];
#[cfg(not(target_os = "macos"))]
const OPTIONS: &[(&str, &str)] = &[]; // Target-platform HDR routing is not validated yet.
fn is_hdr(transfer: &str) -> bool {
    ["pq", "hlg"]
        .iter()
        .any(|name| transfer.eq_ignore_ascii_case(name))
}

impl HdrOutput {
    pub fn enabled(&self) -> bool {
        self.restore.len() == OPTIONS.len() && !self.restore.is_empty()
    }

    fn reset(&mut self, mpv: &mut Mpv) -> Result<(), AppError> {
        while let Some((key, value)) = self.restore.last() {
            mpv.set(key, value)?;
            self.restore.pop();
        }
        Ok(())
    }

    pub fn update(&mut self, mpv: &mut Mpv) -> Result<(), AppError> {
        if OPTIONS.is_empty() {
            return Ok(());
        }
        let Some(hdr) = mpv
            .json("video-params")
            .and_then(|p| p["gamma"].as_str().map(is_hdr))
        else {
            return Ok(());
        };
        if hdr && self.enabled() {
            return Ok(());
        }
        // Retry unfinished restores before taking a new snapshot.
        self.reset(mpv)?;
        if !hdr {
            return Ok(());
        }

        let mut original = Vec::with_capacity(OPTIONS.len());
        for &(key, _) in OPTIONS {
            let value = mpv.string(key).ok_or_else(|| {
                AppError::new("HDR_OPTIONS", "HDR output options unavailable", false)
            })?;
            original.push((key, value));
        }
        for (saved, &(_, target)) in original.into_iter().zip(OPTIONS) {
            if let Err(error) = mpv.set(saved.0, target) {
                self.reset(mpv)?;
                return Err(error);
            }
            self.restore.push(saved);
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hdr_is_detected_by_transfer_not_pixel_depth_or_filename() {
        assert!(is_hdr("pq"));
        assert!(is_hdr("hlg"));
        assert!(is_hdr("PQ"));
        for value in ["bt.1886", "gamma2.2", "srgb", "unknown", "p010", "10bit"] {
            assert!(!is_hdr(value));
        }
    }
}
