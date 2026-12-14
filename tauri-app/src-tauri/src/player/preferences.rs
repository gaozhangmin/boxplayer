//! Playback defaults are applied at file boundaries, never on settings save.
use super::ServerResume;
use crate::settings::{AppError, PlaybackPreferences};
use tauri::Manager;

pub fn current(app:&tauri::AppHandle)->Result<PlaybackPreferences,AppError>{
    Ok(app.state::<crate::ShellState>().store.lock()
        .map_err(|_|AppError::new("PLAYBACK_PREFERENCES", "无法读取播放默认设置", true))?.current.playback_preferences.clone())
}

pub fn apply(preferences:&PlaybackPreferences,mut set:impl FnMut(&str,&str)->Result<(),AppError>)->Result<(),AppError>{
    preferences.validate()?;
    for (key,value) in [
        ("hwdec",if preferences.hardware_decode{"auto-safe".to_owned()}else{"no".to_owned()}),
        ("sub-font",preferences.subtitle_font.clone()),
        ("sub-font-size",preferences.subtitle_size.to_string()),
        ("sub-color",preferences.subtitle_color.clone()),
        ("sub-pos",preferences.subtitle_position.to_string()),
        ("audio-delay",preferences.audio_delay.to_string()),
        ("sub-delay",preferences.subtitle_delay.to_string()),
        ("alang",preferences.audio_language.clone()),
        ("slang",preferences.subtitle_language.clone()),
    ] {set(key,&value)?;}
    Ok(())
}

pub fn start_position(
    preferences: &PlaybackPreferences,
    saved: Option<(f64, f64)>,
    server_resume: Option<ServerResume>,
) -> f64 {
    if preferences.resume_mode == "fromBeginning" {
        return 0.0;
    }
    let saved = saved.or_else(|| server_resume.map(|resume| (resume.position, resume.duration)));
    let resume=saved.filter(|(position,duration)|position.is_finite()&&duration.is_finite()&&*duration>0.0&&*position>0.0&&*position<*duration*0.95)
        .map(|(position,_)|(position-preferences.resume_offset_seconds as f64).max(0.0)).unwrap_or(0.0);
    resume
}
/// Only apply intro skipping after the actual loaded file duration is known.
pub fn loaded_start_position(preferences:&PlaybackPreferences,position:f64,duration:f64)->Option<f64> {
    if !duration.is_finite() || duration<=0.0 { return None; }
    let position=if position.is_finite()&&position>=0.0&&position<duration{position}else{0.0};
    if preferences.intro_skip_mode != "auto" {
        return Some(position);
    }
    let intro=preferences.skip_intro_seconds as f64;
    Some(if intro<duration{position.max(intro)}else{position})
}
pub fn seek_target(position:f64,seconds:f64,duration:f64)->f64 {
    let position=if position.is_finite(){position.max(0.0)}else{0.0};
    let target=(position+seconds).max(0.0);
    if duration.is_finite()&&duration>0.0{target.min(duration)}else{target}
}
pub fn outro_reached(preferences:&PlaybackPreferences,position:f64,duration:f64,playing:bool)->bool {
    playing&&preferences.outro_skip_mode=="auto"&&preferences.skip_outro_seconds>0&&position.is_finite()&&duration.is_finite()
        &&duration>preferences.skip_outro_seconds as f64&&position>=duration-preferences.skip_outro_seconds as f64
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn server_resume_is_used_only_without_local_history() {
        let settings = PlaybackPreferences { resume_offset_seconds: 5, ..Default::default() };
        let server = Some(ServerResume { position: 55.0, duration: 100.0 });
        assert_eq!(start_position(&settings, None, server), 50.0);
        assert_eq!(start_position(&settings, Some((30.0, 100.0)), server), 25.0);
        assert_eq!(start_position(&settings, Some((0.0, 100.0)), server), 0.0);
        let invalid = Some(ServerResume { position: 101.0, duration: 100.0 });
        assert_eq!(start_position(&settings, None, invalid), 0.0);
    }

    #[test]
    fn playback_defaults_apply_to_actual_mpv_property_sink_and_fail_visibly(){
        let mut settings=PlaybackPreferences::default();
        settings.hardware_decode=false;settings.subtitle_font="Example Font".into();settings.subtitle_size=66;
        settings.subtitle_color="#AABBCC".into();settings.subtitle_position=80;settings.audio_delay=-0.5;settings.subtitle_delay=1.25;settings.audio_language="ja".into();settings.subtitle_language="zh-CN".into();
        let mut applied=std::collections::BTreeMap::new();
        apply(&settings,|key,value|{applied.insert(key.to_owned(),value.to_owned());Ok(())}).unwrap();
        assert_eq!(applied["alang"],"ja");assert_eq!(applied["slang"],"zh-CN");
        assert_eq!(applied["hwdec"],"no");assert_eq!(applied["sub-font"],"Example Font");assert_eq!(applied["sub-font-size"],"66");
        assert_eq!(applied["sub-color"],"#AABBCC");assert_eq!(applied["sub-pos"],"80");assert_eq!(applied["audio-delay"],"-0.5");assert_eq!(applied["sub-delay"],"1.25");
        assert!(apply(&settings,|_,_|Err(AppError::new("TEST_PROPERTY_FAILURE","fixture",false))).is_err());
        applied.clear();apply(&PlaybackPreferences::default(),|key,value|{applied.insert(key.to_owned(),value.to_owned());Ok(())}).unwrap();
        assert_eq!(applied["hwdec"],"auto-safe");assert_eq!(applied["sub-font"],"");assert_eq!(applied["sub-font-size"],"55");assert_eq!(applied["audio-delay"],"0");assert_eq!(applied["alang"],"");assert_eq!(applied["slang"],"");
    }
    #[test]
    fn playback_default_seek_and_resume_preserve_existing_behavior_and_clamp_offsets(){
        let defaults=PlaybackPreferences::default();
        assert_eq!(seek_target(10.0, f64::from(defaults.seek_forward_seconds), 100.0),15.0);assert_eq!(seek_target(2.0, -f64::from(defaults.seek_backward_seconds), 100.0),0.0);
        assert_eq!(start_position(&defaults,Some((50.0,100.0)),None),50.0);
        assert_eq!(start_position(&defaults,Some((96.0,100.0)),None),0.0);
        let custom=PlaybackPreferences{seek_forward_seconds:30,seek_backward_seconds:10,resume_offset_seconds:8,skip_intro_seconds:20,..defaults};
        assert_eq!(start_position(&custom,Some((50.0,100.0)),None),42.0);assert_eq!(start_position(&custom,None,None),0.0);
        assert_eq!(start_position(&custom,Some((3.0,100.0)),None),0.0);
        assert_eq!(seek_target(90.0, f64::from(custom.seek_forward_seconds), 100.0),100.0);assert_eq!(seek_target(20.0, -f64::from(custom.seek_backward_seconds), 100.0),10.0);
        assert_eq!(start_position(&custom,Some((f64::NAN,100.0)),None),0.0);
    }
    #[test]
    fn playback_intro_waits_for_actual_duration_and_never_skips_the_whole_short_file(){
        let settings=PlaybackPreferences{skip_intro_seconds:20,intro_skip_mode:"auto".into(),..Default::default()};
        assert_eq!(start_position(&settings,None,None),0.0);
        assert_eq!(loaded_start_position(&settings,0.0,0.0),None);
        assert_eq!(loaded_start_position(&settings,0.0,f64::NAN),None);
        assert_eq!(loaded_start_position(&settings,0.0,10.0),Some(0.0));
        assert_eq!(loaded_start_position(&settings,0.0,20.0),Some(0.0));
        assert_eq!(loaded_start_position(&settings,3.0,10.0),Some(3.0));
        assert_eq!(loaded_start_position(&settings,0.0,100.0),Some(20.0));
        assert_eq!(loaded_start_position(&settings,42.0,100.0),Some(42.0));
        assert_eq!(loaded_start_position(&settings,200.0,10.0),Some(0.0));
        let button_mode=PlaybackPreferences{skip_intro_seconds:20,intro_skip_mode:"button".into(),..Default::default()};
        assert_eq!(loaded_start_position(&button_mode,0.0,100.0),Some(0.0));
        let from_start=PlaybackPreferences{resume_mode:"fromBeginning".into(),..Default::default()};
        assert_eq!(start_position(&from_start,Some((50.0,100.0)),None),0.0);
    }
    #[test]
    #[ignore="Requires the prepared local libmpv; no window, audio device or network is used"]
    fn playback_real_mpv_accepts_empty_font_and_language_reset(){
        let runtime=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
        let mut mpv=super::super::ffi::Mpv::new(&runtime,None).unwrap();
        let before=mpv.string("sub-font");
        let preferences=PlaybackPreferences{subtitle_font:"Example Font".into(),audio_language:"ja".into(),subtitle_language:"zh-CN".into(),..Default::default()};
        apply(&preferences,|key,value|mpv.set(key,value)).unwrap();
        assert_eq!(mpv.string("sub-font").as_deref(),Some("Example Font"));
        apply(&PlaybackPreferences::default(),|key,value|mpv.set(key,value)).unwrap();
        println!("mpv sub-font default={before:?}, reset={:?}, alang={:?}, slang={:?}",mpv.string("sub-font"),mpv.string("alang"),mpv.string("slang"));
        assert!(mpv.string("sub-font").is_some());
        assert_eq!(mpv.string("alang").as_deref(),Some(""));assert_eq!(mpv.string("slang").as_deref(),Some(""));
    }
    #[test]
    fn playback_default_outro_requires_playing_finite_duration_and_never_skips_entire_short_clip(){
        let settings=PlaybackPreferences{skip_outro_seconds:10,outro_skip_mode:"auto".into(),..Default::default()};
        assert!(outro_reached(&settings,90.0,100.0,true));
        assert!(!outro_reached(&settings,89.0,100.0,true));assert!(!outro_reached(&settings,95.0,100.0,false));
        assert!(!outro_reached(&settings,5.0,5.0,true));assert!(!outro_reached(&settings,0.0,f64::NAN,true));
        assert!(!outro_reached(&PlaybackPreferences::default(),99.0,100.0,true));
    }
}
