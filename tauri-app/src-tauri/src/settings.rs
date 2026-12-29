use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AccentColor {
    #[default]
    Amber,
    Blue,
    Emerald,
    Crimson,
    Violet,
    Rose,
    Teal,
    Gold,
}

impl AccentColor {
    pub fn is_default(&self) -> bool {
        matches!(self, Self::Amber)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub schema_version: u32,
    pub revision: u64,
    pub theme: Theme,
    #[serde(default, skip_serializing_if = "AccentColor::is_default")]
    pub accent_color: AccentColor,
    #[serde(default, skip_serializing_if = "AppIcon::is_default")]
    pub app_icon: AppIcon,
    pub language: Language,
    #[serde(default="default_metadata_language")]
    pub metadata_language: String,
    #[serde(default)]
    pub prefer_original_language_posters: bool,
    pub sidebar_collapsed: bool,
    pub close_to_tray: bool,
    pub launch_at_login: bool,
    pub start_hidden: bool,
    #[serde(default)]
    pub auto_sign: bool,
    #[serde(default)]
    pub library_scan_minutes: u32,
    #[serde(default)]
    pub nfo_scraping_enabled: bool,
    #[serde(default)]
    pub server_playback: ServerPlaybackSettings,
    #[serde(default)]
    pub playback_preferences: PlaybackPreferences,
    #[serde(default)]
    pub proxy: crate::network_proxy::ProxySettings,
    #[serde(default)]
    pub local_mcp_enabled: bool,
    #[serde(default)]
    pub local_mcp_port: u16,
}

fn default_metadata_language()->String { "zh-CN".into() }
fn default_true()->bool { true }
fn default_skip_mode()->String { "button".into() }
fn default_resume_mode()->String { "auto".into() }
fn default_player_engine()->String { "mpv".into() }
fn valid_track_language(value:&str)->bool {
    value.is_empty() || value.len()<=35 && value.split('-').all(|part|!part.is_empty()&&part.len()<=8&&part.bytes().all(|c|c.is_ascii_alphanumeric()))
}
fn validate_metadata_language(value:&str)->Result<(),AppError> {
    let supported: Vec<serde_json::Value>=serde_json::from_str(include_str!("../../src/platform/metadataLanguages.json"))
        .map_err(|_|AppError::new("METADATA_LANGUAGE", "元数据语言表无效", false))?;
    if supported.iter().any(|language|language["value"].as_str()==Some(value)) {Ok(())}
    else {Err(AppError::new("METADATA_LANGUAGE","不支持的元数据语言",false))}
}

/// Per-file playback defaults. Old settings files use the existing player defaults.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaybackPreferences {
    pub seek_forward_seconds: u32,
    pub seek_backward_seconds: u32,
    pub resume_offset_seconds: u32,
    #[serde(default = "default_resume_mode")]
    pub resume_mode: String,
    pub skip_intro_seconds: u32,
    pub skip_outro_seconds: u32,
    #[serde(default = "default_skip_mode")]
    pub intro_skip_mode: String,
    #[serde(default = "default_skip_mode")]
    pub recap_skip_mode: String,
    #[serde(default = "default_skip_mode")]
    pub outro_skip_mode: String,
    #[serde(default = "default_true")]
    pub community_segments: bool,
    pub plex_text_subtitles: bool,
    #[serde(default)]
    pub disk_cache: bool,
    #[serde(default)]
    pub use_system_proxy: bool,
    pub hardware_decode: bool,
    pub dolby_passthrough: bool,
    pub subtitle_font: String,
    pub subtitle_size: u32,
    pub subtitle_color: String,
    pub subtitle_position: u32,
    pub audio_delay: f64,
    pub subtitle_delay: f64,
    pub auto_hide_seconds: f64,
    pub playback_title_mode: String,
    pub compact_mode_enabled: bool,
    pub audio_language: String,
    pub subtitle_language: String,
    pub ai_subtitle_enabled: bool,
    pub ai_subtitle_target_lang: String,
    pub ai_subtitle_mode: String,
    #[serde(default = "default_true")]
    pub ai_subtitle_translated_on_top: bool,
    #[serde(default = "default_player_engine")]
    pub player_engine: String,
    #[serde(default)]
    pub custom_player_path: String,
}
impl Default for PlaybackPreferences {
    fn default() -> Self { Self {
        seek_forward_seconds: 5,
        seek_backward_seconds: 5,
        resume_offset_seconds: 0,
        resume_mode: default_resume_mode(),
        skip_intro_seconds: 0,
        skip_outro_seconds: 0,
        intro_skip_mode: default_skip_mode(),
        recap_skip_mode: default_skip_mode(),
        outro_skip_mode: default_skip_mode(),
        community_segments: true,
        plex_text_subtitles: false,
        disk_cache: false,
        use_system_proxy: false,
        hardware_decode: true,
        dolby_passthrough: false,
        subtitle_font: String::new(),
        subtitle_size: 55,
        subtitle_color: "#FFFFFF".into(),
        subtitle_position: 100,
        audio_delay: 0.0,
        subtitle_delay: 0.0,
        auto_hide_seconds: 2.5,
        playback_title_mode: "Show".into(),
        compact_mode_enabled: true,
        audio_language: String::new(),
        subtitle_language: String::new(),
        ai_subtitle_enabled: false,
        ai_subtitle_target_lang: String::new(),
        ai_subtitle_mode: "bilingual".into(),
        ai_subtitle_translated_on_top: true,
        player_engine: default_player_engine(),
        custom_player_path: String::new(),
    } }
}
impl PlaybackPreferences {
    pub fn validate(&self) -> Result<(), AppError> {
        if !(1..=600).contains(&self.seek_forward_seconds) || !(1..=600).contains(&self.seek_backward_seconds)
            || self.resume_offset_seconds > 600 || self.skip_intro_seconds > 600 || self.skip_outro_seconds > 600
            || !(8..=120).contains(&self.subtitle_size) || self.subtitle_position > 100
            || self.subtitle_font.len() > 128 || self.subtitle_font.chars().any(char::is_control)
            || self.subtitle_color.len()!=7 || !self.subtitle_color.starts_with('#')
            || !self.subtitle_color[1..].bytes().all(|b|b.is_ascii_hexdigit())
            || !self.auto_hide_seconds.is_finite() || !(0.0..=60.0).contains(&self.auto_hide_seconds)
            || !["Show","Editable","Hidden"].contains(&self.playback_title_mode.as_str())
            || !["off","button","auto"].contains(&self.intro_skip_mode.as_str())
            || !["off","button","auto"].contains(&self.recap_skip_mode.as_str())
            || !["off","button","auto"].contains(&self.outro_skip_mode.as_str())
            || !["auto","ask","fromBeginning"].contains(&self.resume_mode.as_str())
            || !valid_track_language(&self.audio_language) || !valid_track_language(&self.subtitle_language)
            || !valid_track_language(&self.ai_subtitle_target_lang)
            || !["bilingual","translatedOnly","originalOnly"].contains(&self.ai_subtitle_mode.as_str())
            || !["mpv","custom"].contains(&self.player_engine.as_str())
            || self.custom_player_path.len() > 1024 || self.custom_player_path.chars().any(char::is_control)
            || !self.audio_delay.is_finite() || !(-30.0..=30.0).contains(&self.audio_delay)
            || !self.subtitle_delay.is_finite() || !(-120.0..=120.0).contains(&self.subtitle_delay) {
            return Err(AppError::new("PLAYBACK_PREFERENCES", "播放默认设置超出允许范围", false));
        }
        Ok(())
    }
}
/// Nested settings patches preserve unrelated playback preferences.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaybackPreferencesPatch {
    pub seek_forward_seconds: Option<u32>,
    pub seek_backward_seconds: Option<u32>,
    pub resume_offset_seconds: Option<u32>,
    pub resume_mode: Option<String>,
    pub skip_intro_seconds: Option<u32>,
    pub skip_outro_seconds: Option<u32>,
    pub intro_skip_mode: Option<String>,
    pub recap_skip_mode: Option<String>,
    pub outro_skip_mode: Option<String>,
    pub community_segments: Option<bool>,
    pub plex_text_subtitles: Option<bool>,
    pub disk_cache: Option<bool>,
    pub use_system_proxy: Option<bool>,
    pub hardware_decode: Option<bool>,
    pub dolby_passthrough: Option<bool>,
    pub subtitle_font: Option<String>,
    pub subtitle_size: Option<u32>,
    pub subtitle_color: Option<String>,
    pub subtitle_position: Option<u32>,
    pub audio_delay: Option<f64>,
    pub subtitle_delay: Option<f64>,
    pub auto_hide_seconds: Option<f64>,
    pub playback_title_mode: Option<String>,
    pub compact_mode_enabled: Option<bool>,
    pub audio_language: Option<String>,
    pub subtitle_language: Option<String>,
    pub ai_subtitle_enabled: Option<bool>,
    pub ai_subtitle_target_lang: Option<String>,
    pub ai_subtitle_mode: Option<String>,
    pub ai_subtitle_translated_on_top: Option<bool>,
    pub player_engine: Option<String>,
    pub custom_player_path: Option<String>,
}
impl PlaybackPreferencesPatch {
    fn apply(self, target: &mut PlaybackPreferences) -> Result<(), AppError> {
        if let Some(value)=self.seek_forward_seconds { target.seek_forward_seconds=value; }
        if let Some(value)=self.seek_backward_seconds { target.seek_backward_seconds=value; }
        if let Some(value)=self.resume_offset_seconds { target.resume_offset_seconds=value; }
        if let Some(value)=self.resume_mode { target.resume_mode=value; }
        if let Some(value)=self.skip_intro_seconds { target.skip_intro_seconds=value; }
        if let Some(value)=self.skip_outro_seconds { target.skip_outro_seconds=value; }
        if let Some(value)=self.intro_skip_mode { target.intro_skip_mode=value; }
        if let Some(value)=self.recap_skip_mode { target.recap_skip_mode=value; }
        if let Some(value)=self.outro_skip_mode { target.outro_skip_mode=value; }
        if let Some(value)=self.community_segments { target.community_segments=value; }
        if let Some(value)=self.plex_text_subtitles { target.plex_text_subtitles=value; }
        if let Some(value)=self.dolby_passthrough { target.dolby_passthrough=value; }
        if let Some(value)=self.disk_cache { target.disk_cache=value; }
        if let Some(value)=self.use_system_proxy { target.use_system_proxy=value; }
        if let Some(value)=self.hardware_decode { target.hardware_decode=value; }
        if let Some(value)=self.subtitle_font { target.subtitle_font=value; }
        if let Some(value)=self.subtitle_size { target.subtitle_size=value; }
        if let Some(value)=self.subtitle_color { target.subtitle_color=value; }
        if let Some(value)=self.subtitle_position { target.subtitle_position=value; }
        if let Some(value)=self.audio_delay { target.audio_delay=value; }
        if let Some(value)=self.subtitle_delay { target.subtitle_delay=value; }
        if let Some(value)=self.auto_hide_seconds { target.auto_hide_seconds=value; }
        if let Some(value)=self.playback_title_mode { target.playback_title_mode=value; }
        if let Some(value)=self.compact_mode_enabled { target.compact_mode_enabled=value; }
        if let Some(value)=self.audio_language { target.audio_language=value; }
        if let Some(value)=self.subtitle_language { target.subtitle_language=value; }
        if let Some(value)=self.ai_subtitle_enabled { target.ai_subtitle_enabled=value; }
        if let Some(value)=self.ai_subtitle_target_lang { target.ai_subtitle_target_lang=value; }
        if let Some(value)=self.ai_subtitle_mode { target.ai_subtitle_mode=value; }
        if let Some(value)=self.ai_subtitle_translated_on_top { target.ai_subtitle_translated_on_top=value; }
        if let Some(value)=self.player_engine { target.player_engine=value; }
        if let Some(value)=self.custom_player_path { target.custom_player_path=value; }
        target.validate()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ServerPlaybackSettings {
    pub quality: String,
    pub compatibility: String,
    pub custom_profile: serde_json::Value,
}
impl Default for ServerPlaybackSettings {
    fn default() -> Self {
        Self {
            quality: "max".into(),
            compatibility: "auto".into(),
            custom_profile: serde_json::json!({"Action":"add","DirectPlayProfiles":[],"TranscodingProfiles":[]}),
        }
    }
}
impl ServerPlaybackSettings {
    pub fn validate(&self) -> Result<(), AppError> {
        let invalid = || AppError::new("PLAYBACK_PROFILE", "媒体服务器设备配置无效", false);
        if ![
            "auto",
            "max",
            "120000000",
            "80000000",
            "60000000",
            "40000000",
            "20000000",
            "15000000",
            "10000000",
            "8000000",
            "6000000",
            "4000000",
            "3000000",
            "1500000",
            "720000",
            "420000",
        ]
        .contains(&self.quality.as_str())
            || !["auto", "mostCompatible", "directPlay", "custom"]
                .contains(&self.compatibility.as_str())
        {
            return Err(invalid());
        }
        if serde_json::to_vec(&self.custom_profile)
            .map_err(|_| invalid())?
            .len()
            > 65536
        {
            return Err(invalid());
        }
        let object = self.custom_profile.as_object().ok_or_else(invalid)?;
        for (key, value) in object {
            match key.as_str() {
                "Action" => {
                    if !matches!(value.as_str(), Some("add" | "replace")) {
                        return Err(invalid());
                    }
                }
                "MaxStreamingBitrate" | "MaxStaticBitrate" | "MusicStreamingTranscodingBitrate" => {
                    if value.as_u64().is_none_or(|v| v == 0 || v > 360000000) {
                        return Err(invalid());
                    }
                }
                "DirectPlayProfiles" | "TranscodingProfiles" => {
                    let rows = value.as_array().ok_or_else(invalid)?;
                    if rows.len() > 64 {
                        return Err(invalid());
                    }
                    for row in rows {
                        let item = row.as_object().ok_or_else(invalid)?;
                        if item.get("Type").and_then(|v| v.as_str()) != Some("Video") {
                            return Err(invalid());
                        }
                        for (field, value) in item {
                            match field.as_str() {
                                "Type" => {}
                                "Container" | "VideoCodec" | "AudioCodec" | "Protocol"
                                | "Context" | "MaxAudioChannels" | "MinSegments" => {
                                    if value.as_str().is_none_or(|v| v.len() > 512) {
                                        return Err(invalid());
                                    }
                                }
                                "BreakOnNonKeyFrames" => {
                                    if !value.is_boolean() {
                                        return Err(invalid());
                                    }
                                }
                                _ => return Err(invalid()),
                            }
                        }
                    }
                }
                _ => return Err(invalid()),
            }
        }
        if !object.contains_key("DirectPlayProfiles") || !object.contains_key("TranscodingProfiles")
        {
            return Err(invalid());
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AppIcon {
    #[default]
    Default,
    Light,
    Dark,
    InvertedLight,
    InvertedDark,
    DarkBlue,
    DarkOrange,
    DarkRed,
    DarkYellow,
    LightBlue,
    LightOrange,
    LightRed,
    LightYellow,
    InvertedDarkBlue,
    InvertedDarkOrange,
    InvertedDarkRed,
    InvertedDarkYellow,
    InvertedLightBlue,
    InvertedLightOrange,
    InvertedLightRed,
    InvertedLightYellow,
    AmberCinema,
    AuroraPrism,
    Vinyl,
    Celadon,
    Porcelain,
}
impl AppIcon {
    pub fn is_default(&self) -> bool {
        *self == Self::Default
    }

    pub fn requires_pro(self) -> bool {
        matches!(self, Self::AmberCinema | Self::AuroraPrism | Self::Vinyl | Self::Celadon | Self::Porcelain)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub enum Language {
    #[serde(rename = "zh-CN")]
    ZhCn,
    #[serde(rename = "en")]
    En,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            revision: 0,
            theme: Theme::System,
            accent_color: AccentColor::Amber,
            app_icon: AppIcon::Default,
            language: Language::ZhCn,
            metadata_language: default_metadata_language(),
            prefer_original_language_posters: false,
            sidebar_collapsed: false,
            close_to_tray: true,
            launch_at_login: false,
            start_hidden: false,
            auto_sign: false,
            library_scan_minutes: 0,
            nfo_scraping_enabled: false,
            server_playback: ServerPlaybackSettings::default(),
            playback_preferences: PlaybackPreferences::default(),
            proxy: Default::default(),
            local_mcp_enabled: false,
            local_mcp_port: 0,
        }
    }
}
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPatch {
    pub theme: Option<Theme>,
    pub accent_color: Option<AccentColor>,
    pub app_icon: Option<AppIcon>,
    pub language: Option<Language>,
    pub metadata_language: Option<String>,
    pub prefer_original_language_posters: Option<bool>,
    pub sidebar_collapsed: Option<bool>,
    pub close_to_tray: Option<bool>,
    pub launch_at_login: Option<bool>,
    pub start_hidden: Option<bool>,
    pub auto_sign: Option<bool>,
    pub library_scan_minutes: Option<u32>,
    pub nfo_scraping_enabled: Option<bool>,
    pub server_playback: Option<ServerPlaybackSettings>,
    pub playback_preferences: Option<PlaybackPreferencesPatch>,
    pub proxy: Option<crate::network_proxy::ProxySettings>,
    pub local_mcp_enabled: Option<bool>,
    pub local_mcp_port: Option<u16>,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NetworkFailure {
    ConnectTimeout,
    RequestTimeout,
    ConnectionRefused,
    ConnectionReset,
    ConnectionAborted,
    Unreachable,
    BrokenPipe,
    UnexpectedEof,
    Connect,
    Request,
}

#[derive(Debug, Clone, Serialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("{message}")]
pub struct AppError {
    pub code: &'static str,
    pub message: String,
    pub retryable: bool,
    // Internal diagnosis only. Preserve the public error and retry contract.
    #[serde(skip)]
    pub(crate) network_failure: Option<NetworkFailure>,
    // Numeric upstream evidence for a failed source resolution across the WebView bridge.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) source_http_status: Option<u16>,
}
impl AppError {
    pub fn new(code: &'static str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
            network_failure: None,
            source_http_status: None,
        }
    }
    pub(crate) fn with_source_status(mut self, status: u16) -> Self {
        self.source_http_status = (400..=599).contains(&status).then_some(status);
        self
    }
    pub fn io(_: std::io::Error) -> Self {
        Self::new(
            "STORAGE_IO",
            "Unable to read or write the development settings directory",
            true,
        )
    }
}
pub struct SettingsStore {
    pub current: Settings,
    path: PathBuf,
}
impl SettingsStore {
    pub fn open(directory: &Path) -> Result<Self, AppError> {
        fs::create_dir_all(directory).map_err(AppError::io)?;
        let path = directory.join("settings.json");
        let current = match fs::read(&path) {
            Ok(bytes) => {
                let settings: Settings = serde_json::from_slice(&bytes).map_err(|_| {
                    AppError::new(
                        "SETTINGS_INVALID",
                        "Settings are corrupt or incompatible; the file has been preserved",
                        false,
                    )
                })?;
                if settings.schema_version != 1 {
                    return Err(AppError::new(
                        "SCHEMA_UNSUPPORTED",
                        "Unsupported settings schema; the file has been preserved",
                        false,
                    ));
                }
                settings.server_playback.validate()?;
                settings.playback_preferences.validate()?;
                validate_metadata_language(&settings.metadata_language)?;
                settings.proxy.validate()?;
                settings
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Settings::default(),
            Err(e) => return Err(AppError::io(e)),
        };
        Ok(Self { current, path })
    }
    pub fn prepare(
        &self,
        expected_revision: u64,
        patch: SettingsPatch,
    ) -> Result<Settings, AppError> {
        if expected_revision != self.current.revision {
            return Err(AppError::new(
                "REVISION_CONFLICT",
                "Settings changed in another window; reload and try again",
                true,
            ));
        }
        let mut next = self.current.clone();
        if let Some(v) = patch.theme {
            next.theme = v;
        }
        if let Some(accent) = patch.accent_color {
            next.accent_color = accent;
        }
        if let Some(icon) = patch.app_icon {
            next.app_icon = icon;
        }
        if let Some(v) = patch.language {
            next.language = v;
        }
        if let Some(value)=patch.metadata_language { validate_metadata_language(&value)?; next.metadata_language=value; }
        if let Some(value) = patch.prefer_original_language_posters {
            next.prefer_original_language_posters = value;
        }
        if let Some(v) = patch.sidebar_collapsed {
            next.sidebar_collapsed = v;
        }
        if let Some(v) = patch.close_to_tray {
            next.close_to_tray = v;
        }
        if let Some(v) = patch.launch_at_login {
            next.launch_at_login = v;
        }
        if let Some(v) = patch.start_hidden {
            next.start_hidden = v;
        }
        if let Some(v) = patch.auto_sign {
            next.auto_sign = v;
        }
        if let Some(value)=patch.library_scan_minutes {
            if value!=0 && !(15..=10080).contains(&value) {return Err(AppError::new("SCAN_INTERVAL","扫描间隔须为15分钟至7天，或关闭",false));}
            next.library_scan_minutes=value;
        }
        if let Some(v) = patch.nfo_scraping_enabled {
            next.nfo_scraping_enabled = v;
        }
        if let Some(value) = patch.playback_preferences { value.apply(&mut next.playback_preferences)?; }
        if let Some(value) = patch.server_playback {
            value.validate()?;
            next.server_playback = value;
        }
        if let Some(proxy)=patch.proxy{proxy.validate()?;next.proxy=proxy;}
        if let Some(enabled) = patch.local_mcp_enabled {
            next.local_mcp_enabled = enabled;
        }
        if let Some(port) = patch.local_mcp_port {
            if port != 0 && port < 1024 {
                return Err(AppError::new(
                    "MCP_PORT_INVALID",
                    "本地 MCP 端口须为 0（自动分配）或 1024–65535",
                    false,
                ));
            }
            next.local_mcp_port = port;
        }
        next.revision = next.revision.checked_add(1).ok_or_else(|| {
            AppError::new("REVISION_OVERFLOW", "Settings revision overflow", false)
        })?;
        Ok(next)
    }
    pub fn commit(&mut self, next: Settings) -> Result<Settings, AppError> {
        let directory = self.path.parent().expect("settings path has a parent");
        let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(AppError::io)?;
        let bytes = serde_json::to_vec_pretty(&next)
            .map_err(|_| AppError::new("SERIALIZATION", "Unable to encode settings", false))?;
        temp.write_all(&bytes).map_err(AppError::io)?;
        temp.as_file().sync_all().map_err(AppError::io)?;
        temp.persist(&self.path)
            .map_err(|e| AppError::io(e.error))?;
        self.current = next;
        Ok(self.current.clone())
    }
}

pub fn resolve_data_dir(
    default: &Path,
    override_dir: Option<PathBuf>,
) -> Result<PathBuf, AppError> {
    let selected = if let Some(path) = override_dir {
        path
    } else {
        let config = default.join("userdir.config");
        match fs::read_to_string(&config) {
            Ok(value) => PathBuf::from(value.trim()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => default.to_path_buf(),
            Err(e) => return Err(AppError::io(e)),
        }
    };
    if !selected.is_absolute() {
        return Err(AppError::new(
            "DATA_DIR_INVALID",
            "Data directory must be absolute",
            false,
        ));
    }
    fs::create_dir_all(&selected).map_err(AppError::io)?;
    selected.canonicalize().map_err(AppError::io)
}

#[cfg(test)]
mod tests {
    #[test]
    fn proxy_policy_roundtrip_old_settings_default_and_invalid_patch(){
        let temp=tempfile::tempdir().unwrap();let mut store=SettingsStore::open(temp.path()).unwrap();
        assert_eq!(store.current.proxy.mode,"system");
        let next=store.prepare(0,SettingsPatch{proxy:Some(crate::network_proxy::ProxySettings{mode:"custom".into(),url:"http://127.0.0.1:7890".into()}),..Default::default()}).unwrap();store.commit(next).unwrap();assert_eq!(SettingsStore::open(temp.path()).unwrap().current.proxy.mode,"custom");
        assert!(store.prepare(1,SettingsPatch{proxy:Some(crate::network_proxy::ProxySettings{mode:"custom".into(),url:"http://user:secret@localhost:7890".into()}),..Default::default()}).is_err());
        let mut old=serde_json::to_value(Settings::default()).unwrap();old.as_object_mut().unwrap().remove("proxy");std::fs::write(temp.path().join("settings.json"),serde_json::to_vec(&old).unwrap()).unwrap();assert_eq!(SettingsStore::open(temp.path()).unwrap().current.proxy.mode,"system");
    }

    use super::*;
    #[test]
    fn persists_after_reopen_and_rejects_stale_writers() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = SettingsStore::open(dir.path()).unwrap();
        let next = store
            .prepare(
                0,
                SettingsPatch {
                    theme: Some(Theme::Dark),
                    language: Some(Language::En),
                    ..Default::default()
                },
            )
            .unwrap();
        store.commit(next).unwrap();
        let reopened = SettingsStore::open(dir.path()).unwrap();
        assert_eq!(reopened.current.theme, Theme::Dark);
        assert_eq!(reopened.current.language, Language::En);
        assert_eq!(reopened.current.revision, 1);
        assert_eq!(
            reopened
                .prepare(0, SettingsPatch::default())
                .unwrap_err()
                .code,
            "REVISION_CONFLICT"
        );
    }
    #[test]
    fn app_icon_defaults_for_legacy_settings_and_persists_until_reset() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = SettingsStore::open(dir.path()).unwrap();
        store.commit(Settings::default()).unwrap();
        let path = dir.path().join("settings.json");
        assert!(!fs::read_to_string(&path).unwrap().contains("appIcon"));
        assert_eq!(SettingsStore::open(dir.path()).unwrap().current.app_icon, AppIcon::Default);

        let patch = serde_json::from_value(serde_json::json!({ "appIcon": "auroraPrism" })).unwrap();
        let next = store.prepare(0, patch).unwrap();
        store.commit(next).unwrap();
        let mut reopened = SettingsStore::open(dir.path()).unwrap();
        assert_eq!(reopened.current.app_icon, AppIcon::AuroraPrism);
        let next = reopened.prepare(1, SettingsPatch {
            app_icon: Some(AppIcon::Default),
            ..Default::default()
        }).unwrap();
        reopened.commit(next).unwrap();
        assert_eq!(SettingsStore::open(dir.path()).unwrap().current.app_icon, AppIcon::Default);
        assert!(serde_json::from_value::<SettingsPatch>(serde_json::json!({ "appIcon": "/tmp/custom.png" })).is_err());
    }

    #[test]
    fn accent_color_defaults_for_legacy_settings_and_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let legacy = Settings::default();
        fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        assert!(!fs::read_to_string(&path).unwrap().contains("accentColor"));
        let mut store = SettingsStore::open(dir.path()).unwrap();
        assert_eq!(store.current.accent_color, AccentColor::Amber);

        let patch: SettingsPatch = serde_json::from_value(serde_json::json!({ "accentColor": "emerald" })).unwrap();
        let next = store.prepare(0, patch).unwrap();
        store.commit(next).unwrap();
        assert_eq!(SettingsStore::open(dir.path()).unwrap().current.accent_color, AccentColor::Emerald);

        assert!(serde_json::from_value::<SettingsPatch>(serde_json::json!({ "accentColor": "neon" })).is_err());
    }

    #[test]
    fn failed_save_does_not_change_memory() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = SettingsStore::open(dir.path()).unwrap();
        fs::create_dir(dir.path().join("settings.json")).unwrap();
        let next = store
            .prepare(
                0,
                SettingsPatch {
                    theme: Some(Theme::Dark),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(store.commit(next).is_err());
        assert_eq!(store.current, Settings::default());
    }
    #[test]
    fn corrupt_and_future_schema_are_not_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        fs::write(&file, "broken").unwrap();
        assert!(SettingsStore::open(dir.path()).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "broken");
        let future = Settings {
            schema_version: 2,
            ..Settings::default()
        };
        fs::write(&file, serde_json::to_vec(&future).unwrap()).unwrap();
        assert_eq!(
            SettingsStore::open(dir.path()).err().unwrap().code,
            "SCHEMA_UNSUPPORTED"
        );
    }
    #[test]
    fn custom_directory_resolved_before_storage() {
        let dir = tempfile::tempdir().unwrap();
        let custom = dir.path().join("custom");
        fs::write(
            dir.path().join("userdir.config"),
            custom.to_string_lossy().as_bytes(),
        )
        .unwrap();
        assert_eq!(
            resolve_data_dir(dir.path(), None).unwrap(),
            custom.canonicalize().unwrap()
        );
        assert!(resolve_data_dir(dir.path(), Some(PathBuf::from("relative"))).is_err());
    }
}

#[cfg(test)]
mod playback_settings_tests {
    use super::*;
    #[test]
    fn old_settings_default_and_custom_profiles_persist_without_bypassing_revision_checks() {
        let directory = tempfile::tempdir().unwrap();
        let mut legacy = serde_json::to_value(Settings::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("serverPlayback");
        std::fs::write(
            directory.path().join("settings.json"),
            serde_json::to_vec(&legacy).unwrap(),
        )
        .unwrap();
        let mut store = SettingsStore::open(directory.path()).unwrap();
        assert_eq!(
            store.current.server_playback,
            ServerPlaybackSettings::default()
        );
        let playback = ServerPlaybackSettings {
            quality: "20000000".into(),
            compatibility: "custom".into(),
            custom_profile: serde_json::json!({"Action":"replace","DirectPlayProfiles":[{"Type":"Video","Container":"mp4","VideoCodec":"h264","AudioCodec":"aac"}],"TranscodingProfiles":[]}),
        };
        let next = store
            .prepare(
                0,
                SettingsPatch {
                    server_playback: Some(playback.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        store.commit(next).unwrap();
        assert_eq!(
            SettingsStore::open(directory.path())
                .unwrap()
                .current
                .server_playback,
            playback
        );
        assert_eq!(
            store.prepare(0, SettingsPatch::default()).unwrap_err().code,
            "REVISION_CONFLICT"
        );
    }
    #[test]
    fn invalid_profiles_do_not_change_memory_or_disk() {
        let directory = tempfile::tempdir().unwrap();
        let store = SettingsStore::open(directory.path()).unwrap();
        for profile in [
            serde_json::json!({"DirectPlayProfiles":[],"TranscodingProfiles":[],"ApiKey":"not-allowed"}),
            serde_json::json!({"DirectPlayProfiles":[{"Type":"Video","MaxAudioChannels":8}],"TranscodingProfiles":[]}),
            serde_json::json!({"DirectPlayProfiles":[],"TranscodingProfiles":[],"MaxStreamingBitrate":0}),
        ] {
            assert!(store
                .prepare(
                    0,
                    SettingsPatch {
                        server_playback: Some(ServerPlaybackSettings {
                            custom_profile: profile,
                            ..Default::default()
                        }),
                        ..Default::default()
                    }
                )
                .is_err());
        }
        assert_eq!(store.current.revision, 0);
        assert!(!directory.path().join("settings.json").exists());
    }
}

#[cfg(test)]
mod playback_preferences_tests {
    use super::*;
    #[test]
    fn playback_defaults_migrate_old_files_and_partial_preferences_without_changing_existing_settings(){
        let dir=tempfile::tempdir().unwrap();
        let mut old=serde_json::to_value(Settings::default()).unwrap();
        old.as_object_mut().unwrap().remove("playbackPreferences");old["theme"]=serde_json::json!("dark");old["closeToTray"]=serde_json::json!(false);
        std::fs::write(dir.path().join("settings.json"),serde_json::to_vec(&old).unwrap()).unwrap();
        let store=SettingsStore::open(dir.path()).unwrap();
        assert_eq!(store.current.playback_preferences,PlaybackPreferences::default());assert_eq!(store.current.theme,Theme::Dark);assert!(!store.current.close_to_tray);
        old["playbackPreferences"]=serde_json::json!({"subtitleColor":"#11AAbb"});
        std::fs::write(dir.path().join("settings.json"),serde_json::to_vec(&old).unwrap()).unwrap();
        let store=SettingsStore::open(dir.path()).unwrap();assert!(!store.current.playback_preferences.disk_cache);assert_eq!(store.current.playback_preferences.subtitle_color,"#11AAbb");assert_eq!(store.current.playback_preferences.seek_forward_seconds,5);
    }
    #[test]
    fn playback_nested_patch_persists_and_preserves_unrelated_values_and_revision_contract(){
        let dir=tempfile::tempdir().unwrap();let mut store=SettingsStore::open(dir.path()).unwrap();
        let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"playbackPreferences":{"seekForwardSeconds":30,"seekBackwardSeconds":10,"diskCache":true,"hardwareDecode":false,"dolbyPassthrough":true,"subtitleFont":"Example","audioDelay":-0.75}})).unwrap();
        let next=store.prepare(0,patch).unwrap();store.commit(next).unwrap();
        let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"playbackPreferences":{"subtitleDelay":1.5,"skipIntroSeconds":20,"skipOutroSeconds":15,"resumeOffsetSeconds":5}})).unwrap();
        let next=store.prepare(1,patch).unwrap();store.commit(next).unwrap();
        let read=SettingsStore::open(dir.path()).unwrap();let p=&read.current.playback_preferences;
        assert_eq!(p.seek_forward_seconds,30);assert_eq!(p.seek_backward_seconds,10);assert!(p.disk_cache);assert!(!p.hardware_decode);assert!(p.dolby_passthrough);assert_eq!(p.subtitle_font,"Example");assert_eq!(p.audio_delay,-0.75);assert_eq!(p.subtitle_delay,1.5);
        assert_eq!(p.skip_intro_seconds,20);assert_eq!(p.skip_outro_seconds,15);assert_eq!(p.resume_offset_seconds,5);assert_eq!(p.subtitle_size,55);assert_eq!(p.subtitle_position,100);
        assert_eq!(read.current.revision,2);assert_eq!(read.current.server_playback,ServerPlaybackSettings::default());assert!(read.current.close_to_tray);
        assert_eq!(read.prepare(0,SettingsPatch::default()).unwrap_err().code,"REVISION_CONFLICT");
    }
    #[test]
    fn playback_invalid_patches_do_not_commit_or_clobber_existing_file(){
        let dir=tempfile::tempdir().unwrap();let mut store=SettingsStore::open(dir.path()).unwrap();let next=store.prepare(0,SettingsPatch::default()).unwrap();store.commit(next).unwrap();
        let before=std::fs::read(dir.path().join("settings.json")).unwrap();
        for invalid in [serde_json::json!({"seekForwardSeconds":0}),serde_json::json!({"seekBackwardSeconds":601}),serde_json::json!({"resumeOffsetSeconds":601}),serde_json::json!({"skipIntroSeconds":601}),serde_json::json!({"skipOutroSeconds":601}),serde_json::json!({"subtitleSize":7}),serde_json::json!({"subtitlePosition":101}),serde_json::json!({"subtitleColor":"red"}),serde_json::json!({"subtitleFont":"line\nbreak"}),serde_json::json!({"audioDelay":31}),serde_json::json!({"subtitleDelay":121})] {
            let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"playbackPreferences":invalid})).unwrap();
            assert_eq!(store.prepare(1,patch).unwrap_err().code,"PLAYBACK_PREFERENCES");
        }
        assert_eq!(std::fs::read(dir.path().join("settings.json")).unwrap(),before);
        assert!(serde_json::from_value::<SettingsPatch>(serde_json::json!({"playbackPreferences":{"typo":5}})).is_err());
        let mut invalid=PlaybackPreferences::default();invalid.audio_delay=f64::NAN;assert!(invalid.validate().is_err());invalid.audio_delay=0.0;invalid.subtitle_delay=f64::INFINITY;assert!(invalid.validate().is_err());
    }
    #[test]
    fn playback_corrupt_new_fields_preserve_existing_settings_file(){
        let dir=tempfile::tempdir().unwrap();let mut settings=serde_json::to_value(Settings::default()).unwrap();settings["playbackPreferences"]["subtitleSize"]=serde_json::json!(500);
        let bytes=serde_json::to_vec(&settings).unwrap();std::fs::write(dir.path().join("settings.json"),&bytes).unwrap();
        assert!(SettingsStore::open(dir.path()).is_err());assert_eq!(std::fs::read(dir.path().join("settings.json")).unwrap(),bytes);
    }
}

#[cfg(test)]
mod common_player_language_tests {
    use super::*;
    #[test]
    fn common_player_preferences_and_metadata_language_default_independently_for_legacy_files(){
        let dir=tempfile::tempdir().unwrap();let mut old=serde_json::to_value(Settings::default()).unwrap();
        old.as_object_mut().unwrap().remove("metadataLanguage");old.as_object_mut().unwrap().remove("playbackPreferences");
        old["language"]=serde_json::json!("en");std::fs::write(dir.path().join("settings.json"),serde_json::to_vec(&old).unwrap()).unwrap();
        let mut store=SettingsStore::open(dir.path()).unwrap();assert_eq!(store.current.metadata_language,"zh-CN");assert_eq!(store.current.language,Language::En);
        assert_eq!(store.current.playback_preferences.auto_hide_seconds,2.5);assert_eq!(store.current.playback_preferences.playback_title_mode,"Show");assert!(store.current.playback_preferences.compact_mode_enabled);
        assert!(store.current.playback_preferences.audio_language.is_empty());assert!(store.current.playback_preferences.subtitle_language.is_empty());
        let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"metadataLanguage":"ja-JP","playbackPreferences":{"autoHideSeconds":0,"playbackTitleMode":"Hidden","compactModeEnabled":false,"audioLanguage":"jpn","subtitleLanguage":"zh-Hans"}})).unwrap();
        let next=store.prepare(0,patch).unwrap();store.commit(next).unwrap();let read=SettingsStore::open(dir.path()).unwrap();
        assert_eq!(read.current.metadata_language,"ja-JP");assert_eq!(read.current.language,Language::En);assert_eq!(read.current.playback_preferences.auto_hide_seconds,0.0);assert!(!read.current.playback_preferences.compact_mode_enabled);
        assert_eq!(read.current.playback_preferences.playback_title_mode,"Hidden");assert_eq!(read.current.playback_preferences.audio_language,"jpn");assert_eq!(read.current.playback_preferences.subtitle_language,"zh-Hans");
        assert_eq!(read.current.playback_preferences.seek_forward_seconds,5);
    }
    #[test]
    fn common_language_and_interface_validation_rejects_invalid_values_without_persisting(){
        let dir=tempfile::tempdir().unwrap();let store=SettingsStore::open(dir.path()).unwrap();
        for language in ["","x","中文","en,ja","en US","https://example.invalid","a-123","zz-ZZ","en"] {
            let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"metadataLanguage":language})).unwrap();assert_eq!(store.prepare(0,patch).unwrap_err().code,"METADATA_LANGUAGE");
        }
        for invalid in [serde_json::json!({"autoHideSeconds":-1}),serde_json::json!({"autoHideSeconds":61}),serde_json::json!({"playbackTitleMode":"unknown"}),serde_json::json!({"audioLanguage":"ja\nINJECT"}),serde_json::json!({"subtitleLanguage":"en,zh"})] {
            let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"playbackPreferences":invalid})).unwrap();assert_eq!(store.prepare(0,patch).unwrap_err().code,"PLAYBACK_PREFERENCES");
        }
        assert!(!dir.path().join("settings.json").exists());
        for language in ["en-US","zh-CN","zh-TW","ja-JP","pt-BR"]{assert!(validate_metadata_language(language).is_ok())}
        let invalid=PlaybackPreferences{auto_hide_seconds:f64::NAN,..Default::default()};assert!(invalid.validate().is_err());
    }
    #[test]
    fn nfo_scraping_defaults_off_and_persists_when_enabled(){
        let dir=tempfile::tempdir().unwrap();
        let mut old=serde_json::to_value(Settings::default()).unwrap();
        assert_eq!(Settings::default().nfo_scraping_enabled, false);
        old.as_object_mut().unwrap().remove("nfoScrapingEnabled");
        std::fs::write(dir.path().join("settings.json"),serde_json::to_vec(&old).unwrap()).unwrap();
        let mut store=SettingsStore::open(dir.path()).unwrap();
        assert!(!store.current.nfo_scraping_enabled);
        let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"nfoScrapingEnabled":true})).unwrap();
        let next=store.prepare(0,patch).unwrap();
        store.commit(next).unwrap();
        let reloaded=SettingsStore::open(dir.path()).unwrap();
        assert!(reloaded.current.nfo_scraping_enabled);
    }
    #[test]
    fn ai_subtitle_translated_on_top_defaults_true_and_persists_false(){
        let dir=tempfile::tempdir().unwrap();
        let mut old=serde_json::to_value(Settings::default()).unwrap();
        old["playbackPreferences"].as_object_mut().unwrap().remove("aiSubtitleTranslatedOnTop");
        std::fs::write(dir.path().join("settings.json"),serde_json::to_vec(&old).unwrap()).unwrap();
        let mut store=SettingsStore::open(dir.path()).unwrap();
        assert!(store.current.playback_preferences.ai_subtitle_translated_on_top);
        let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"playbackPreferences":{"aiSubtitleTranslatedOnTop":false}})).unwrap();
        let next=store.prepare(0,patch).unwrap();
        store.commit(next).unwrap();
        let reloaded=SettingsStore::open(dir.path()).unwrap();
        assert!(!reloaded.current.playback_preferences.ai_subtitle_translated_on_top);
    }
    #[test]
    fn custom_player_preferences_default_persist_and_reject_invalid_values(){
        let dir=tempfile::tempdir().unwrap();
        let mut store=SettingsStore::open(dir.path()).unwrap();
        assert_eq!(store.current.playback_preferences.player_engine,"mpv");
        assert!(store.current.playback_preferences.custom_player_path.is_empty());
        let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"playbackPreferences":{"playerEngine":"custom","customPlayerPath":"/Applications/IINA.app"}})).unwrap();
        let next=store.prepare(0,patch).unwrap();
        store.commit(next).unwrap();
        let reloaded=SettingsStore::open(dir.path()).unwrap();
        assert_eq!(reloaded.current.playback_preferences.player_engine,"custom");
        assert_eq!(reloaded.current.playback_preferences.custom_player_path,"/Applications/IINA.app");
        for invalid in [serde_json::json!({"playerEngine":"vlc"}),serde_json::json!({"customPlayerPath":"/bad\npath"})] {
            let patch:SettingsPatch=serde_json::from_value(serde_json::json!({"playbackPreferences":invalid})).unwrap();
            assert_eq!(reloaded.prepare(1,patch).unwrap_err().code,"PLAYBACK_PREFERENCES");
        }
    }
}
