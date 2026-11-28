// Mineradio GPL-3.0-only. Generated numeric visual envelopes; see audio-visual-upstream.json.
export function createAudioVisualEnvelope(){
 let bass=0,mid=0,treble=0,audioEnergy=0,beatPulse=0,prevEnergy=0,smoothBass=0,smoothMid=0,smoothTreb=0,smoothEnergy=0,bassPeak=0.12,midPeak=0.10,treblePeak=0.08,energyPeak=0.10,beatOnsetFlag=false,lyricSunEnergy=0,lyricSunTarget=0,lyricSunHold=0,lyricSunAvg=0,lyricSunPeak=0.55;
 const uniforms={uVinylSpin:{value:0}},beatBandRangeCache=Object.create(null);
 const clamp01=value=>Math.max(0,Math.min(1,value)),clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 function beatBandRms(data, sampleRate, fftSize, hz0, hz1) {
  var binHz = sampleRate / fftSize;
  var cacheKey = data.length + '|' + sampleRate + '|' + fftSize + '|' + hz0 + '|' + hz1;
  var range = beatBandRangeCache[cacheKey];
  if (!range) {
    range = {
      a: Math.max(1, Math.floor(hz0 / binHz)),
      b: Math.min(data.length - 1, Math.ceil(hz1 / binHz))
    };
    beatBandRangeCache[cacheKey] = range;
  }
  var a = range.a;
  var b = range.b;
  var span = Math.max(1, b - a + 1);
  var stride = span > 72 && typeof runtimeAnalysisStride === 'function'
    ? runtimeAnalysisStride('wide-band', span)
    : 1;
  var sum = 0, count = 0;
  for (var i = a; i <= b; i += stride) {
    var v = data[i] / 255;
    sum += v * v;
    count++;
  }
  return count ? Math.sqrt(sum / count) : 0;
}
 return {reset(){bass=0;mid=0;treble=0;audioEnergy=0;beatPulse=0;prevEnergy=0;smoothBass=0;smoothMid=0;smoothTreb=0;smoothEnergy=0;bassPeak=0.12;midPeak=0.10;treblePeak=0.08;energyPeak=0.10;beatOnsetFlag=false;lyricSunEnergy=0;lyricSunTarget=0;lyricSunHold=0;lyricSunAvg=0;lyricSunPeak=0.55;},step(ctx){
 const frequencyData=ctx.bins,len=frequencyData.length,audioCtx={sampleRate:ctx.sampleRate},analyser={fftSize:ctx.fftSize},audio={currentTime:ctx.time},audioStepDt=ctx.dt;
 const fx=ctx.fx||{},djMode={active:ctx.mode==='dj'},currentBeatMap=djMode.active?null:ctx.map,currentDjBeatMap=djMode.active?ctx.map:null;
 const beatMapBusy=false,beatAnalysisTimer=null;
 let bKick=0,mInst=0,tHigh=0,voc=0,rms=ctx.rms,scheduledBeatFlag=false,scheduledBeatPulse=clamp01(ctx.mapPulse||0),sonicAudioFrame=null,liveEvent=null,profile=null,dynamicsEnergy=0,dynamicsLow=0;
 beatOnsetFlag=false;
 const processRealtimeBeatEngine=()=>ctx.realtimeBeat;
 function scheduleBeatCamera(beat){liveEvent={...(ctx.realtimeBeat||{}),...beat,hit:true};}
 function tickPodcastDjBeatMap(){}
 function tickBeatMap(){if(ctx.scheduledBeat){const value=ctx.scheduledBeat(liveEvent);scheduledBeatPulse=value.pulse;scheduledBeatFlag=value.onset;}}
 function stepSonicAudioMonitor(data,dt,opts){return ctx.monitor?ctx.monitor(opts.beat):null;}
 function updateCinemaDynamics(energy,low){dynamicsEnergy=energy;dynamicsLow=low;}
 function updateCinemaTrackProfile(value){profile=value;}
     var analysisSampleRate = (audioCtx && audioCtx.sampleRate) || 44100;
    var analysisFftSize = (analyser && analyser.fftSize) || len * 2;
    if (typeof beatBandRms === 'function') {
      var subKick = beatBandRms(frequencyData, analysisSampleRate, analysisFftSize, 38, 74);
      var kickCore = beatBandRms(frequencyData, analysisSampleRate, analysisFftSize, 52, 165);
      var kickBody = beatBandRms(frequencyData, analysisSampleRate, analysisFftSize, 165, 420);
      bKick = Math.min(1, kickCore * 0.86 + subKick * 0.42 + kickBody * 0.10);
      voc = beatBandRms(frequencyData, analysisSampleRate, analysisFftSize, 420, 2600);
      mInst = beatBandRms(frequencyData, analysisSampleRate, analysisFftSize, 2600, 6200);
      tHigh = beatBandRms(frequencyData, analysisSampleRate, analysisFftSize, 6200, Math.min(16000, analysisSampleRate / 2));
    }

    // 动态峰值跟踪
    bassPeak = Math.max(bassPeak * 0.994, bKick, 0.030);
    midPeak = Math.max(midPeak * 0.993, mInst, 0.026);
    treblePeak = Math.max(treblePeak * 0.992, tHigh, 0.018);
    energyPeak = Math.max(energyPeak * 0.995, rms, 0.030);

    var rb = Math.min(1, Math.pow(bKick / Math.max(0.038, bassPeak * 0.66), 0.78));
    var rm = Math.min(1, Math.pow(mInst / Math.max(0.025, midPeak * 0.70), 0.86));
    var rt = Math.min(1, Math.pow(tHigh / Math.max(0.020, treblePeak * 0.74), 0.92));
    var re = Math.min(1, Math.pow(rms / Math.max(0.034, energyPeak * 0.68), 0.82));

    var bassOnset = Math.max(0, rb - smoothBass);
    var energyOnset = Math.max(0, re - prevEnergy);
    prevEnergy = prevEnergy * 0.88 + re * 0.12;

    var realtimeBeat = processRealtimeBeatEngine(audioStepDt);
    if (realtimeBeat && realtimeBeat.hit) {
      var dj = djMode.active;
      var djMapCoversCurrentTime = !dj || !currentDjBeatMap || !currentDjBeatMap.partialUntilSec || !audio || (audio.currentTime || 0) <= currentDjBeatMap.partialUntilSec - 1.25;
      var djBeatMapReadyForCamera = dj && currentDjBeatMap && currentDjBeatMap.cameraBeats && currentDjBeatMap.cameraBeats.length >= 4 && djMapCoversCurrentTime;
      var beatMapReadyForCamera = dj ? djBeatMapReadyForCamera : (currentBeatMap && currentBeatMap.cameraBeats && currentBeatMap.cameraBeats.length >= 4);
      var waitingForBeatMap = dj ? !djBeatMapReadyForCamera : (!beatMapReadyForCamera && (!!beatMapBusy || !!beatAnalysisTimer || ((audio && audio.currentTime) || 0) < 18));
      var liveKickFrame = dj
        ? (realtimeBeat.low > 0.42 && rb > 0.32 && bassOnset > 0.040 && energyOnset > 0.006 && (realtimeBeat.lowDominance || 0) > 0.72)
        : (realtimeBeat.low > 0.42 && rb > 0.34 && bassOnset > 0.048 && energyOnset > 0.008);
      var liveStrongHit = dj
        ? (realtimeBeat.confidence > 0.52 && realtimeBeat.strength > 0.48 && realtimeBeat.score > 0.42 && liveKickFrame)
        : (realtimeBeat.confidence > 0.62 && realtimeBeat.strength > 0.54 && realtimeBeat.score > 0.44 && liveKickFrame);
      var liveTempoHit = dj
        ? (realtimeBeat.tempoAssist && realtimeBeat.confidence > 0.50 && realtimeBeat.strength > 0.46 && realtimeBeat.low > 0.40 && (liveKickFrame || bassOnset > 0.034))
        : (realtimeBeat.tempoAssist && realtimeBeat.confidence > 0.62 && realtimeBeat.strength > 0.50 && realtimeBeat.low > 0.40 && bassOnset > 0.036);
      var liveFallbackOk = dj
        ? (liveStrongHit || liveTempoHit)
        : (waitingForBeatMap
          ? (liveStrongHit || liveTempoHit)
          : (realtimeBeat.confidence > 0.68 && realtimeBeat.strength > 0.62 && realtimeBeat.low > 0.44 && (liveKickFrame || realtimeBeat.score > 0.52)));
      if (!beatMapReadyForCamera && liveFallbackOk) {
        scheduleBeatCamera({
          time: realtimeBeat.time,
          strength: realtimeBeat.strength,
          confidence: realtimeBeat.confidence,
          low: realtimeBeat.low,
          body: realtimeBeat.body,
          snap: realtimeBeat.snap,
          mass: realtimeBeat.mass,
          sharpness: realtimeBeat.sharpness,
          combo: realtimeBeat.combo,
          impact: clamp01(realtimeBeat.strength * 0.46 + realtimeBeat.confidence * 0.20 + realtimeBeat.low * 0.28),
          preview: waitingForBeatMap,
          primary: true,
          dj: dj
        }, 'live');
      }
      if (!beatMapReadyForCamera && liveFallbackOk) {
        var previewPulseScale = waitingForBeatMap && !dj ? 0.68 : 1;
        var rtPulse = Math.min(dj ? 0.42 : (waitingForBeatMap ? 0.56 : 0.76), realtimeBeat.strength * (realtimeBeat.tempoAssist ? (dj ? 0.54 : 0.76) : (dj ? 0.62 : 0.84)) * previewPulseScale);
        if (rtPulse > beatPulse + 0.09) beatOnsetFlag = true;
        beatPulse = Math.max(beatPulse, rtPulse);
      }
    } else if (bassOnset > 0.075 && rb > 0.32 && energyOnset > 0.020) {
      beatPulse = Math.max(beatPulse, Math.min(0.12, bassOnset * 0.18));
    }
    beatPulse *= Math.pow(0.36, audioStepDt);

    // v7.2+: 预解析 beatmap 只在实时引擎暂时没锁住时补位.
    tickPodcastDjBeatMap();
    tickBeatMap();
    if (scheduledBeatFlag) {
      beatOnsetFlag = true;
      scheduledBeatFlag = false;
    }
    // scheduledBeatPulse 衰减并合并到 beatPulse
    if (scheduledBeatPulse > beatPulse) beatPulse = scheduledBeatPulse;
    scheduledBeatPulse *= Math.pow(0.32, audioStepDt);
    if (typeof stepSonicAudioMonitor === 'function') {
      var sonicMonitorFrame = stepSonicAudioMonitor(frequencyData, audioStepDt, {
        fx: fx,
        playing: true,
        beat: beatPulse,
        sampleRate: analysisSampleRate,
        fftSize: analysisFftSize,
        currentTime: audio.currentTime || 0
      });
      if (fx && fx.sonicAudioMonitorEnabled !== false) sonicAudioFrame = sonicMonitorFrame;
    }

    function env(prev, next, attack, release) {
      var k = next > prev ? attack : release;
      return prev + (next - prev) * k;
    }
    // smoothBass 主要由 kick 驱动 (不被人声干扰)
    smoothBass = env(smoothBass, Math.min(0.82, rb * 0.78 + re * 0.025), 0.28, 0.075);
    // smoothMid 用 中高乐器, 不再混入人声
    smoothMid = env(smoothMid, Math.min(0.68, rm * 0.64 + re * 0.025), 0.18, 0.060);
    smoothTreb = env(smoothTreb, Math.min(0.56, rt * 0.54), 0.18, 0.055);
    smoothEnergy = env(smoothEnergy, Math.min(0.72, re), 0.16, 0.055);
    var cinemaProfileSample = { energy: re, low: rb, vocal: voc, melody: rm, lowOnset: bassOnset, energyOnset: energyOnset };
    if (sonicAudioFrame && sonicAudioFrame.sonicDetailed) {
      var sonicLowDrive = clamp01((Number(sonicAudioFrame.subBass) || 0) * 0.58
        + (Number(sonicAudioFrame.bass) || 0) * 0.78
        + (Number(sonicAudioFrame.lowMid) || 0) * 0.26
        + (Number(sonicAudioFrame.kickEnvelope) || 0) * 0.24);
      var sonicLowOnset = clampRange((Number(sonicAudioFrame.kickFlux) || 0) * 0.14
        + (Number(sonicAudioFrame.kickOnset) || 0) * 0.065
        + (Number(sonicAudioFrame.triggerPulse) || 0) * 0.085, 0, 0.18);
      var sonicEnergyDrive = clamp01((Number(sonicAudioFrame.energy) || 0) * 0.88 + sonicLowOnset * 0.74);
      cinemaProfileSample.energy = Math.max(cinemaProfileSample.energy, sonicEnergyDrive);
      cinemaProfileSample.low = Math.max(cinemaProfileSample.low, sonicLowDrive);
      cinemaProfileSample.lowOnset = Math.max(cinemaProfileSample.lowOnset, sonicLowOnset);
      cinemaProfileSample.energyOnset = Math.max(cinemaProfileSample.energyOnset, sonicLowOnset * 0.62);
    }
    updateCinemaDynamics(Math.max(re, cinemaProfileSample.energy * 0.92), Math.max(rb, cinemaProfileSample.low * 0.90));
    updateCinemaTrackProfile(cinemaProfileSample);
    // 歌词阳光溢光: 独立于律动强度, 看持续能量 + 中高频抬升, 更像副歌/高音段落而不是单个鼓点.
    var sunEnergy = clamp01((smoothEnergy - 0.18) / 0.38);
    var sunVoice = clamp01((voc - 0.11) / 0.34);
    var sunMelody = clamp01((smoothMid - 0.16) / 0.27);
    var sunAir = clamp01((smoothTreb - 0.105) / 0.17);
    var sunRaw = clamp01(sunEnergy * 0.36 + sunVoice * 0.18 + sunMelody * 0.26 + sunAir * 0.20);
    sunRaw = sunRaw * sunRaw * (3 - 2 * sunRaw);
    lyricSunAvg += (sunRaw - lyricSunAvg) * 0.006;
    lyricSunPeak = Math.max(0.48, lyricSunPeak * 0.9985, sunRaw);
    var sunThreshold = Math.max(0.78, lyricSunAvg + 0.20, lyricSunPeak * 0.74);
    var sunGate = clamp01((sunRaw - sunThreshold) / Math.max(0.08, 1.0 - sunThreshold));
    sunGate = sunGate * sunGate * (3 - 2 * sunGate);
    lyricSunHold += (sunGate - lyricSunHold) * (sunGate > lyricSunHold ? 0.035 : 0.014);
    lyricSunTarget = lyricSunHold > 0.16 ? clamp01((lyricSunHold - 0.16) / 0.84) : 0;
    lyricSunEnergy += (lyricSunTarget - lyricSunEnergy) * (lyricSunTarget > lyricSunEnergy ? 0.075 : 0.030);

 return {energy:Math.max(smoothEnergy,beatPulse*.30),bass:smoothBass,mid:smoothMid,treble:smoothTreb,pulse:beatPulse,onset:beatOnsetFlag,sunEnergy:lyricSunEnergy,liveEvent,profile,dynamicsEnergy,dynamicsLow,normalized:{low:rb,melody:rm,treble:rt,energy:re,vocal:voc,lowOnset:bassOnset,energyOnset}};
 },render(ctx){
 const fx={preset:ctx.preset,intensity:ctx.intensity,speed:ctx.speed},dt=ctx.dt,djMode={active:ctx.mode==='dj',sectionEnergy:ctx.sectionEnergy||0,sectionChange:ctx.sectionChange||0};
   audioEnergy = Math.max(smoothEnergy, beatPulse * 0.30);
  bass = Math.min(0.90, smoothBass * 1.05 + beatPulse * 0.18) * fx.intensity;
  mid = Math.min(0.72, smoothMid * 1.12) * fx.intensity;
  treble = Math.min(0.62, smoothTreb * 1.20) * fx.intensity;
  if (fx.preset >= 4) {
    var discAudio = fx.preset === 5;
    var authoredParticles = fx.preset >= 9 && fx.preset <= 12;
    var ringBassGain = discAudio ? 1.10 : (authoredParticles ? 1.32 : 1.58);
    var ringMidGain = discAudio ? 1.16 : (authoredParticles ? 1.48 : 1.82);
    var ringTrebleGain = discAudio ? 1.34 : (authoredParticles ? 1.72 : 2.28);
    var ringBeatGain = discAudio ? 0.18 : (authoredParticles ? 0.31 : 0.42);
    var ringBass = smoothBass * ringBassGain + beatPulse * ringBeatGain - smoothMid * 0.16 - smoothTreb * 0.06;
    var ringMid = smoothMid * ringMidGain - smoothBass * 0.14 - smoothTreb * 0.07;
    var ringTreble = smoothTreb * ringTrebleGain - smoothMid * 0.10 - smoothBass * 0.05;
    bass = Math.pow(clamp01((ringBass - 0.050) / 0.58), 0.72) * fx.intensity;
    mid = Math.pow(clamp01((ringMid - 0.045) / 0.46), 0.78) * fx.intensity;
    treble = Math.pow(clamp01((ringTreble - 0.030) / 0.34), 0.84) * fx.intensity;
    if (discAudio) {
      bass = Math.min(bass, 0.46 * fx.intensity);
      mid = Math.min(mid, 0.40 * fx.intensity);
      treble = Math.min(treble, 0.36 * fx.intensity);
      beatPulse *= 0.34;
    } else if (authoredParticles) {
      bass = Math.min(bass, 0.72 * fx.intensity);
      mid = Math.min(mid, 0.62 * fx.intensity);
      treble = Math.min(treble, 0.58 * fx.intensity);
      beatPulse *= 0.72;
    }
  }
  if (djMode.active) {
    bass = Math.min(1.00, bass * 1.06 + beatPulse * 0.085);
    mid = Math.min(0.76, mid * 1.00 + clamp01(djMode.sectionChange * 1.6) * 0.020);
    treble = Math.min(0.66, treble * 0.98);
    audioEnergy = Math.max(audioEnergy, beatPulse * 0.38, djMode.sectionEnergy * 0.54);
  }

  var vinylSpeedMul = isFinite(fx.speed) ? Math.max(0.05, fx.speed) : 1;
  var vinylSpinSpeed = (0.40 + smoothBass * 0.09) * vinylSpeedMul;
  uniforms.uVinylSpin.value = (uniforms.uVinylSpin.value + dt * vinylSpinSpeed) % (Math.PI * 2);


 return {bass,mid,treble,energy:audioEnergy,pulse:beatPulse,sunEnergy:lyricSunEnergy,vinylSpin:uniforms.uVinylSpin.value};
 }};
}
