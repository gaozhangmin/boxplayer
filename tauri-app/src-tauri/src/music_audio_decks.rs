//! Music-only dual decks. The video session is never borrowed for preparation or mixing.
use super::*;
use std::{path::{Path,PathBuf},time::Duration};

pub(super) trait Deck: Sized {
    fn create(path:&Path)->Result<Self,AppError>;
    fn load(&mut self,url:&str)->Result<(),AppError>;
    fn control(&mut self,input:&Input)->Result<(),AppError>;
    fn status(&self,id:&str)->Status;
    fn spectrum(&self,id:&str)->Option<Spectrum>;
}
pub(super) struct MpvDeck { engine:Mpv,spectrum_enabled:bool }
impl Deck for MpvDeck {
    fn create(path:&Path)->Result<Self,AppError>{
        let mut engine=Mpv::audio(path)?;
        let spectrum_enabled=engine.set("lavfi-complex",SPECTRUM_GRAPH).is_ok();
        Ok(Self{engine,spectrum_enabled})
    }
    fn load(&mut self,url:&str)->Result<(),AppError>{self.engine.set("pause","yes")?;self.engine.set("volume","0")?;self.engine.command(&["loadfile",url,"replace"])}
    fn control(&mut self,input:&Input)->Result<(),AppError>{apply(&mut self.engine,input)}
    fn status(&self,id:&str)->Status{
        let paused=self.engine.flag("pause").unwrap_or(true);
        let ended=self.engine.flag("eof-reached").unwrap_or(false);
        let (playing,loading,buffering)=playback_flags(paused,ended,self.engine.flag("core-idle").unwrap_or(false),self.engine.flag("paused-for-cache").unwrap_or(false));
        Status{session_id:id.into(),position:self.engine.number("time-pos").unwrap_or(0.0),duration:self.engine.number("duration").unwrap_or(0.0),playing,paused,ended,volume:self.engine.number("volume").unwrap_or(0.0),loading,buffering,..Default::default()}
    }
    fn spectrum(&self,id:&str)->Option<Spectrum>{
        let status=self.status(id);
        if !self.spectrum_enabled||!status.playing{return None}
        let(bins,rms)=self.engine.audio_analysis()?;
        Some(Spectrum{session_id:id.into(),sample_rate:SPECTRUM_SAMPLE_RATE,bins,rms,position:status.position})
    }
}
struct Slot<D:Deck>{id:String,deck:D}
pub(super) struct AudioOwner<D:Deck>{
    path:PathBuf,warm:Option<D>,active:Option<Slot<D>>,prepared:Option<Slot<D>>,outgoing:Option<Slot<D>>,
    volume:f64,progress:f64,paused:bool,revision:u64,
}
impl<D:Deck> AudioOwner<D>{
    pub(super) fn new(path:PathBuf)->Result<Self,AppError>{
        let warm=Some(D::create(&path)?);
        Ok(Self{path,warm,active:None,prepared:None,outgoing:None,volume:100.0,progress:1.0,paused:true,revision:0})
    }
    pub(super) fn transitioning(&self)->bool{self.outgoing.is_some()}
    fn send(slot:&mut Slot<D>,action:&str,value:Option<f64>)->Result<(),AppError>{
        slot.deck.control(&Input{session_id:slot.id.clone(),action:action.into(),value,property:None,property_value:None,next_session_id:None})
    }
    fn mix(&mut self)->Result<(),AppError>{
        if let Some(slot)=&mut self.active{Self::send(slot,"setVolume",Some(self.volume*self.progress))?}
        if let Some(slot)=&mut self.outgoing{Self::send(slot,"setVolume",Some(self.volume*(1.0-self.progress)))?}
        Ok(())
    }
    fn cancel(&mut self)->Result<(),AppError>{self.revision+=1;self.prepared=None;self.outgoing=None;self.progress=1.0;self.mix()}
    pub(super) fn reserve_prepare(&mut self,owner:&str)->Result<u64,AppError>{
        if self.active.as_ref().map(|s|s.id.as_str())!=Some(owner)||self.outgoing.is_some(){return Err(err("SESSION_STALE","预载音乐会话已变化"))}
        self.revision+=1;Ok(self.revision)
    }
    #[cfg(test)]
    fn prepare(&mut self,id:String,url:&str,owner:&str)->Result<(),AppError>{let revision=self.reserve_prepare(owner)?;self.load(id,url,Some((owner,revision)))}
    pub(super) fn load(&mut self,id:String,url:&str,owner:Option<(&str,u64)>)->Result<(),AppError>{
        if let Some((owner,revision))=owner{
            if revision!=self.revision||self.active.as_ref().map(|s|s.id.as_str())!=Some(owner)||self.outgoing.is_some()||id==owner{return Err(err("SESSION_STALE","预载音乐会话已变化"))}
        }
        let mut deck=match self.warm.take(){Some(deck)=>deck,None=>D::create(&self.path)?};
        deck.load(url)?;
        let slot=Slot{id,deck};
        if owner.is_some(){self.prepared=Some(slot)}else{
            self.revision+=1;self.prepared=None;self.outgoing=None;self.active=Some(slot);self.progress=1.0;self.paused=true;self.mix()?;
        }
        Ok(())
    }
    pub(super) fn status(&self)->Status{
        let mut status=self.active.as_ref().map(|s|s.deck.status(&s.id)).unwrap_or_default();
        if let Some(slot)=&self.prepared{let next=slot.deck.status(&slot.id);status.prepared_session_id=Some(slot.id.clone());status.prepared_ready=next.duration>0.0&&!next.loading&&!next.ended;}
        status.transitioning=self.outgoing.is_some();status
    }
    pub(super) fn spectrum(&self)->Option<Spectrum>{let slot=self.active.as_ref()?;slot.deck.spectrum(&slot.id)}
    pub(super) fn tick(&mut self,elapsed:Duration)->Result<(),AppError>{
        if self.outgoing.is_none(){return Ok(())}
        let ready=self.active.as_ref().is_some_and(|s|{let v=s.deck.status(&s.id);v.playing&&!v.buffering&&!v.loading});
        if !self.paused&&ready{self.progress=(self.progress+elapsed.as_secs_f64().min(0.1)/3.0).min(1.0);}
        self.mix()?;
        if self.progress>=1.0{self.outgoing=None;}
        Ok(())
    }
    pub(super) fn control(&mut self,input:&Input)->Result<(),AppError>{
        valid_control(input)?;
        let active=self.active.as_ref().is_some_and(|s|s.id==input.session_id);
        if !active{
            let slot=self.prepared.as_mut().filter(|s|s.id==input.session_id).ok_or_else(||err("SESSION_STALE","音乐播放会话已变化"))?;
            if !matches!(input.action.as_str(),"setSpeed"|"setVideoProperty"){return Err(err("MUSIC_CONTROL","预载音轨尚不能播放"))}
            return slot.deck.control(input)
        }
        match input.action.as_str(){
            "activatePrepared"=>{
                if self.outgoing.is_some()||!self.prepared.as_ref().is_some_and(|s|Some(s.id.as_str())==input.next_session_id.as_deref())||!self.status().prepared_ready{return Err(err("SESSION_STALE","下一首音乐尚未就绪"))}
                let mut next=self.prepared.take().unwrap();
                Self::send(&mut next,"play",None)?;
                if self.paused{Self::send(&mut next,"pause",None)?}
                self.revision+=1;self.outgoing=self.active.take();self.active=Some(next);self.progress=0.0;self.mix()
            },
            "cancelTransition"=>self.cancel(),
            "seek"=>{self.cancel()?;self.active.as_mut().unwrap().deck.control(input)},
            "setVolume"=>{self.volume=input.value.unwrap().clamp(0.0,100.0);self.mix()},
            "stop"=>{self.revision+=1;self.active=None;self.prepared=None;self.outgoing=None;self.progress=1.0;self.paused=true;Ok(())},
            "play"|"pause"=>{
                self.paused=input.action=="pause";
                self.active.as_mut().unwrap().deck.control(input)?;
                if let Some(slot)=&mut self.outgoing{Self::send(slot,&input.action,None)?}
                Ok(())
            },
            "setSpeed"=>{self.active.as_mut().unwrap().deck.control(input)?;if let Some(slot)=&mut self.outgoing{Self::send(slot,"setSpeed",input.value)?}Ok(())},
            _=>self.active.as_mut().unwrap().deck.control(input),
        }
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[derive(Default)]struct Fake{loaded:bool,paused:bool,volume:f64,position:f64,speed:f64}
    impl Deck for Fake{
        fn create(_: &Path)->Result<Self,AppError>{Ok(Self{paused:true,..Default::default()})}
        fn load(&mut self,url:&str)->Result<(),AppError>{if url=="bad"{return Err(err("TEST","decode failed"))}self.loaded=true;self.volume=0.0;Ok(())}
        fn control(&mut self,i:&Input)->Result<(),AppError>{match i.action.as_str(){"play"=>self.paused=false,"pause"=>self.paused=true,"setVolume"=>self.volume=i.value.unwrap(),"seek"=>self.position=i.value.unwrap(),"setSpeed"=>self.speed=i.value.unwrap(),_=>{}}Ok(())}
        fn status(&self,id:&str)->Status{Status{session_id:id.into(),paused:self.paused,playing:self.loaded&&!self.paused,duration:if self.loaded{20.0}else{0.0},position:self.position,volume:self.volume,..Default::default()}}
        fn spectrum(&self,_:&str)->Option<Spectrum>{None}
    }
    fn input(id:&str,action:&str,value:Option<f64>)->Input{Input{session_id:id.into(),action:action.into(),value,property:None,property_value:None,next_session_id:None}}
    fn owner()->AudioOwner<Fake>{let mut o=AudioOwner::new(PathBuf::new()).unwrap();o.load("a".into(),"first",None).unwrap();o.control(&input("a","setVolume",Some(80.0))).unwrap();o.control(&input("a","play",None)).unwrap();o}
    fn activate(o:&mut AudioOwner<Fake>){o.prepare("b".into(),"second","a").unwrap();o.control(&Input{next_session_id:Some("b".into()),..input("a","activatePrepared",None)}).unwrap()}
    #[test]fn prepares_silently_and_preserves_active_playback_on_invalid_or_failed_preparation(){
        let mut o=owner();assert!(o.prepare("bad".into(),"second","stale").is_err());assert!(o.prepare("b".into(),"bad","a").is_err());assert_eq!(o.status().session_id,"a");assert!(o.status().playing);assert_eq!(o.active.as_ref().unwrap().deck.volume,80.0);
        o.prepare("b".into(),"second","a").unwrap();assert!(o.status().prepared_ready);assert!(o.prepared.as_ref().unwrap().deck.paused);assert_eq!(o.prepared.as_ref().unwrap().deck.volume,0.0);assert!(o.control(&input("b","play",None)).is_err());
    }
    #[test]fn crossfades_both_real_slots_and_releases_outgoing_after_three_seconds(){
        let mut o=owner();activate(&mut o);assert!(o.transitioning());assert_eq!(o.status().session_id,"b");assert_eq!(o.active.as_ref().unwrap().deck.volume,0.0);assert_eq!(o.outgoing.as_ref().unwrap().deck.volume,80.0);
        for _ in 0..15{o.tick(Duration::from_millis(100)).unwrap()}
        assert!((o.active.as_ref().unwrap().deck.volume-40.0).abs()<0.01);assert!((o.outgoing.as_ref().unwrap().deck.volume-40.0).abs()<0.01);
        for _ in 0..16{o.tick(Duration::from_millis(100)).unwrap()}
        assert!(!o.transitioning());assert_eq!(o.active.as_ref().unwrap().deck.volume,80.0);assert!(o.control(&input("a","pause",None)).is_err());
    }
    #[test]fn pause_freezes_the_mix_and_seek_cancel_retains_current_track_and_preferred_volume(){
        let mut o=owner();activate(&mut o);o.tick(Duration::from_millis(100)).unwrap();let progress=o.progress;
        o.control(&input("b","pause",None)).unwrap();for _ in 0..10{o.tick(Duration::from_millis(100)).unwrap()}assert_eq!(o.progress,progress);assert!(o.active.as_ref().unwrap().deck.paused);assert!(o.outgoing.as_ref().unwrap().deck.paused);
        o.control(&input("b","setVolume",Some(30.0))).unwrap();o.control(&input("b","seek",Some(4.0))).unwrap();assert!(!o.transitioning());assert_eq!(o.status().position,4.0);assert_eq!(o.active.as_ref().unwrap().deck.volume,30.0);
        o.control(&input("b","play",None)).unwrap();assert!(o.status().playing);
        o.prepare("c".into(),"third","b").unwrap();o.control(&input("b","cancelTransition",None)).unwrap();assert!(o.prepared.is_none());assert_eq!(o.status().session_id,"b");
        o.control(&input("b","stop",None)).unwrap();assert!(o.active.is_none());assert!(o.outgoing.is_none());
    }
    #[test]fn canceled_or_superseded_preparation_cannot_arrive_late_and_replace_the_current_slot(){
        let mut o=owner();let old=o.reserve_prepare("a").unwrap();
        o.control(&input("a","cancelTransition",None)).unwrap();
        assert!(o.load("late".into(),"second",Some(("a",old))).is_err());assert!(o.prepared.is_none());assert!(o.status().playing);
        let earlier=o.reserve_prepare("a").unwrap();let latest=o.reserve_prepare("a").unwrap();
        assert!(o.load("earlier".into(),"second",Some(("a",earlier))).is_err());
        o.load("latest".into(),"second",Some(("a",latest))).unwrap();assert_eq!(o.status().prepared_session_id.as_deref(),Some("latest"));
        o.load("replacement".into(),"third",None).unwrap();assert!(o.load("stale".into(),"second",Some(("a",latest))).is_err());assert_eq!(o.status().session_id,"replacement");
    }
}

#[cfg(test)]
mod native_tests{
    use super::*;
    use std::time::Instant;
    fn command(id:&str,action:&str,value:Option<f64>)->Input{Input{session_id:id.into(),action:action.into(),value,property:None,property_value:None,next_session_id:None}}
    #[test]
    #[ignore="requires bundled libmpv and explicitly supplied BOXPLAYER_MUSIC_LOCAL_ONE/TWO"]
    fn supplied_local_tracks_prepare_overlap_pause_and_finish_independently(){
        let first=std::env::var("BOXPLAYER_MUSIC_LOCAL_ONE").expect("first local sample required");
        let second=std::env::var("BOXPLAYER_MUSIC_LOCAL_TWO").expect("second local sample required");
        assert!(Path::new(&first).is_file()&&Path::new(&second).is_file());
        let runtime=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
        let mut owner=AudioOwner::<MpvDeck>::new(runtime).unwrap();
        owner.load("local-a".into(),&first,None).unwrap();
        owner.control(&command("local-a","setVolume",Some(0.0))).unwrap();
        owner.control(&command("local-a","play",None)).unwrap();
        let deadline=Instant::now()+Duration::from_secs(10);
        while (!owner.status().playing||owner.status().position<0.2)&&Instant::now()<deadline{std::thread::sleep(Duration::from_millis(20));}
        assert!(owner.status().playing&&owner.status().duration>0.0);
        let before=owner.status().position;
        owner.prepare("local-b".into(),&second,"local-a").unwrap();
        let deadline=Instant::now()+Duration::from_secs(10);
        while !owner.status().prepared_ready&&Instant::now()<deadline{std::thread::sleep(Duration::from_millis(20));}
        assert!(owner.status().prepared_ready);assert_eq!(owner.status().session_id,"local-a");assert!(owner.status().position>=before);
        let next=owner.prepared.as_ref().unwrap().deck.status("local-b");assert!(next.paused);assert_eq!(next.volume,0.0);
        owner.control(&Input{next_session_id:Some("local-b".into()),..command("local-a","activatePrepared",None)}).unwrap();
        let mut previous=Instant::now();let deadline=previous+Duration::from_secs(1);
        while Instant::now()<deadline{std::thread::sleep(Duration::from_millis(25));let now=Instant::now();owner.tick(now-previous).unwrap();previous=now;}
        assert!(owner.status().playing&&owner.status().position>0.4);assert!(owner.outgoing.as_ref().unwrap().deck.status("local-a").playing);
        let spectrum=owner.spectrum().unwrap_or_else(||{
            let deck=&owner.active.as_ref().unwrap().deck;
            panic!("active FLAC spectrum unavailable: enabled={}, video={}x{}, sample_rate={}, paused={}, core_idle={}",deck.spectrum_enabled,deck.engine.number("video-out-params/w").unwrap_or(0.0),deck.engine.number("video-out-params/h").unwrap_or(0.0),deck.engine.number("audio-params/samplerate").unwrap_or(0.0),deck.engine.flag("pause").unwrap_or(true),deck.engine.flag("core-idle").unwrap_or(true))
        });assert_eq!(spectrum.session_id,"local-b");assert_eq!(spectrum.bins.len(),1024);assert!(spectrum.sample_rate>=8000.0);
        owner.control(&command("local-b","pause",None)).unwrap();let progress=owner.progress;
        std::thread::sleep(Duration::from_millis(100));owner.tick(Duration::from_millis(100)).unwrap();assert_eq!(owner.progress,progress);assert!(owner.outgoing.as_ref().unwrap().deck.status("local-a").paused);assert!(owner.status().paused);
        owner.control(&command("local-b","play",None)).unwrap();
        previous=Instant::now();let deadline=previous+Duration::from_secs(4);
        while owner.transitioning()&&Instant::now()<deadline{std::thread::sleep(Duration::from_millis(25));let now=Instant::now();owner.tick(now-previous).unwrap();previous=now;}
        assert!(!owner.transitioning());assert_eq!(owner.status().session_id,"local-b");assert!(owner.status().playing);
        assert!(owner.control(&command("local-a","stop",None)).is_err());
        owner.control(&command("local-b","stop",None)).unwrap();assert!(owner.active.is_none());
    }
}
