// Mineradio GPL-3.0-only. Generated reviewed presentation only; see lyric-display-upstream.json.
export const lyricPresentationDefaults = {
lyricBackgroundAdapt: 0.72,
lyricDisplayMode: 'cinema',
lyricTranslationMode: 'multi',
lyricMotionStyle: 'float',
lyricCustomLineCount: 10,
lyricGlitchCameraBind: true,
lyricGlitchIntensity: 1.0,
lyricGlitchSlice: 0.72,
lyricGlitchChroma: 0.86,
lyricGlitchRate: 1.0,
lyricGlitchJitter: 0.72,
lyricContextOpacity: 0.54,
lyricContextSpread: 1.96,
lyricTranslationGap: 0.92,
lyricTranslationScale: 0.65,
lyricTranslationOpacity: 0.86,
lyricEdgeFade: 0.32,
lyricMotionSoftness: 0.72,
lyricTextureClarity: 1,
lyricLiveViewportFit: true,
lyricContextHighQuality: true,
lyricBackdropAdapt: true,
coverBackdropAdapt: true,
lyricVerticalFloat: true
}
export function createLyricDisplayRuntime(fx, lyricsLines = [], lyricsHasNativeKaraoke = false) {
const fxDefaults = lyricPresentationDefaults;
const lyricsTranslationLines = lyricsLines.filter(line=>line.translation);
const clampRange = (value,min,max)=>Math.max(min,Math.min(max,value));
var STAGE_LYRIC_MAX_LINES = 1;
var STAGE_LYRIC_DISPLAY_MODES = { single: 1, dual: 1, triple: 1, cinema: 1, custom: 1 };
var STAGE_LYRIC_TRANSLATION_MODES = { off: 1, current: 1, dual: 1, multi: 1 };
var STAGE_LYRIC_MOTION_STYLES = { glass: 1, smooth: 1, float: 1, quick: 1, shine: 1, glitch: 1 };

function normalizeLyricDisplayMode(mode) {
  mode = String(mode || 'single');
  return STAGE_LYRIC_DISPLAY_MODES[mode] ? mode : 'single';
}
function normalizeLyricTranslationMode(mode) {
  mode = String(mode || 'off');
  return STAGE_LYRIC_TRANSLATION_MODES[mode] ? mode : 'off';
}
function lyricCustomLineCountValue() {
  var raw = fx && fx.lyricCustomLineCount != null ? Number(fx.lyricCustomLineCount) : fxDefaults.lyricCustomLineCount;
  if (!isFinite(raw)) raw = fxDefaults.lyricCustomLineCount;
  return clampRange(Math.round(raw), 1, 10);
}
function lyricDisplayLineCountForMode(mode) {
  mode = normalizeLyricDisplayMode(mode);
  if (mode === 'single') return 1;
  if (mode === 'dual') return 2;
  if (mode === 'triple') return 3;
  if (mode === 'cinema') return 5;
  return lyricCustomLineCountValue();
}
function lyricDisplayOffsetsForMode(mode) {
  mode = normalizeLyricDisplayMode(mode);
  if (mode === 'single') return [0];
  if (mode === 'dual') return [0, 1];
  var count = lyricDisplayLineCountForMode(mode);
  var activeSlot = Math.floor(count / 2);
  var offsets = [];
  for (var i = 0; i < count; i++) offsets.push(i - activeSlot);
  return offsets;
}
function normalizeLyricMotionStyle(style) {
  style = String(style || 'float');
  return STAGE_LYRIC_MOTION_STYLES[style] ? style : 'float';
}
function lyricContextOpacityValue() {
  return clampRange(fx && fx.lyricContextOpacity == null ? fxDefaults.lyricContextOpacity : Number(fx && fx.lyricContextOpacity), 0.25, 1);
}
function lyricContextSpreadValue() {
  return clampRange(fx && fx.lyricContextSpread == null ? fxDefaults.lyricContextSpread : Number(fx && fx.lyricContextSpread), 0.60, 2.40);
}
function lyricTranslationGapValue() {
  return clampRange(fx && fx.lyricTranslationGap == null ? fxDefaults.lyricTranslationGap : Number(fx && fx.lyricTranslationGap), 0.28, 2.20);
}
function lyricTranslationVisualGapValue() {
  var gap = lyricTranslationGapValue();
  var scale = lyricTranslationScaleValue();
  return clampRange(0.98 + (gap - 0.28) * 0.36 + Math.max(0, scale - 0.66) * 0.12, 0.92, 2.20);
}
function lyricTranslationLayoutActive() {
  return normalizeLyricTranslationMode(fx && fx.lyricTranslationMode) !== 'off';
}
function lyricPrimarySlotStepValue() {
  if (!lyricTranslationLayoutActive()) return 1;
  return clampRange(lyricTranslationVisualGapValue() + 0.82 + lyricTranslationScaleValue() * 0.14, 1.78, 2.88);
}
function lyricLineHasTranslationAt(index) {
  if (!lyricTranslationLayoutActive()) return false;
  var n = Math.max(0, Math.round(Number(index) || 0));
  return !!lyricLineTranslationTextAt(n);
}
function lyricLineSlotStepValue(index) {
  if (!lyricTranslationLayoutActive()) return 1;
  var n = Math.round(Number(index) || 0);
  var needsTranslationSlot = lyricLineHasTranslationAt(n) || (n >= 0 && lyricLineHasTranslationAt(n + 1));
  return needsTranslationSlot ? lyricPrimarySlotStepValue() : clampRange(1.04 + (lyricContextSpreadValue() - 1) * 0.10, 0.96, 1.24);
}
var lyricPrimaryVirtualPrefixCache = { key: '', values: [0] };
function lyricPrimaryVirtualPrefixKey() {
  var first = lyricsLines && lyricsLines[0];
  var last = lyricsLines && lyricsLines.length ? lyricsLines[lyricsLines.length - 1] : null;
  return [
    lyricTranslationLayoutActive() ? 1 : 0,
    Math.round(lyricTranslationGapValue() * 1000),
    Math.round(lyricTranslationScaleValue() * 1000),
    Math.round(lyricContextSpreadValue() * 1000),
    lyricsLines ? lyricsLines.length : 0,
    lyricsTranslationLines ? lyricsTranslationLines.length : 0,
    first ? normalizeLyricTranslationText(first.translation).slice(0, 12) : '',
    last ? normalizeLyricTranslationText(last.translation).slice(0, 12) : ''
  ].join('|');
}
function lyricPrimaryVirtualIndex(index) {
  var n = Math.round(Number(index) || 0);
  if (!isFinite(n) || n === 0) return 0;
  if (!lyricTranslationLayoutActive()) return n;
  if (n < 0) return n * lyricPrimarySlotStepValue();
  var key = lyricPrimaryVirtualPrefixKey();
  if (!lyricPrimaryVirtualPrefixCache || lyricPrimaryVirtualPrefixCache.key !== key) {
    lyricPrimaryVirtualPrefixCache = { key: key, values: [0] };
  }
  var values = lyricPrimaryVirtualPrefixCache.values;
  for (var i = values.length; i <= n; i++) values[i] = values[i - 1] + lyricLineSlotStepValue(i - 1);
  return values[n] || 0;
}
function lyricTranslationVirtualIndex(parentIndex) {
  return lyricPrimaryVirtualIndex(parentIndex) + lyricTranslationVisualGapValue();
}
function lyricTranslationScaleValue() {
  return clampRange(fx && fx.lyricTranslationScale == null ? fxDefaults.lyricTranslationScale : Number(fx && fx.lyricTranslationScale), 0.46, 1.12);
}
function lyricTranslationOpacityValue() {
  return clampRange(fx && fx.lyricTranslationOpacity == null ? fxDefaults.lyricTranslationOpacity : Number(fx && fx.lyricTranslationOpacity), 0.20, 1);
}
function lyricEdgeFadeValue() {
  return clampRange(fx && fx.lyricEdgeFade == null ? fxDefaults.lyricEdgeFade : Number(fx && fx.lyricEdgeFade), 0, 1);
}
function lyricMotionSoftnessValue() {
  return clampRange(fx && fx.lyricMotionSoftness == null ? fxDefaults.lyricMotionSoftness : Number(fx && fx.lyricMotionSoftness), 0.15, 1.2);
}
function lyricGlitchIntensityValue() {
  return clampRange(fx && fx.lyricGlitchIntensity == null ? fxDefaults.lyricGlitchIntensity : Number(fx && fx.lyricGlitchIntensity), 0, 1.5);
}
function lyricGlitchSliceValue() {
  return clampRange(fx && fx.lyricGlitchSlice == null ? fxDefaults.lyricGlitchSlice : Number(fx && fx.lyricGlitchSlice), 0, 1.4);
}
function lyricGlitchChromaValue() {
  return clampRange(fx && fx.lyricGlitchChroma == null ? fxDefaults.lyricGlitchChroma : Number(fx && fx.lyricGlitchChroma), 0, 1.6);
}
function lyricGlitchRateValue() {
  return clampRange(fx && fx.lyricGlitchRate == null ? fxDefaults.lyricGlitchRate : Number(fx && fx.lyricGlitchRate), 0.45, 2.2);
}
function lyricGlitchJitterValue() {
  return clampRange(fx && fx.lyricGlitchJitter == null ? fxDefaults.lyricGlitchJitter : Number(fx && fx.lyricGlitchJitter), 0, 1.8);
}
function lyricMotionProfile() {
  var style = normalizeLyricMotionStyle(fx && fx.lyricMotionStyle);
  var soft = lyricMotionSoftnessValue();
  var profile = {
    style: style,
    enter: 0.54,
    exit: 0.46,
    slide: 0.34,
    progressEase: lyricsHasNativeKaraoke ? 0.34 : 0.18,
    contextDrift: 0.060,
    edgeBoost: 1.0,
    sweep: 0.62,
    shimmer: 0.24,
    glitch: 0.0,
    glitchSlice: 0.0,
    glitchChroma: 0.0,
    glitchRate: 1.0,
    glitchJitter: 0.0,
    glitchCameraBind: false,
    glowLift: 1.0,
    floatAmp: 1.0
  };
  if (style === 'smooth') {
    profile.enter = 0.72; profile.exit = 0.62; profile.slide = 0.24; profile.progressEase *= 0.72; profile.contextDrift = 0.030; profile.edgeBoost = 0.62; profile.sweep = 0.18; profile.shimmer = 0.05; profile.glowLift = 0.74; profile.floatAmp = 0.55;
  } else if (style === 'float') {
    profile.enter = 0.86; profile.exit = 0.76; profile.slide = 0.54; profile.progressEase *= 0.66; profile.contextDrift = 0.120; profile.edgeBoost = 1.04; profile.sweep = 0.36; profile.shimmer = 0.14; profile.glowLift = 1.16; profile.floatAmp = 1.45;
  } else if (style === 'shine') {
    profile.enter = 0.50; profile.exit = 0.44; profile.slide = 0.34; profile.progressEase *= 1.02; profile.contextDrift = 0.052; profile.edgeBoost = 1.42; profile.sweep = 1.22; profile.shimmer = 0.34; profile.glowLift = 1.30; profile.floatAmp = 0.82;
  } else if (style === 'glitch') {
    profile.enter = 0.40; profile.exit = 0.36; profile.slide = 0.30; profile.progressEase *= 1.24; profile.contextDrift = 0.035; profile.edgeBoost = 1.18; profile.sweep = 0.54; profile.shimmer = 0.28; profile.glitch = lyricGlitchIntensityValue(); profile.glitchSlice = lyricGlitchSliceValue(); profile.glitchChroma = lyricGlitchChromaValue(); profile.glitchRate = lyricGlitchRateValue(); profile.glitchJitter = lyricGlitchJitterValue(); profile.glitchCameraBind = !!(fx && fx.lyricGlitchCameraBind); profile.glowLift = 1.08 + profile.glitch * 0.10; profile.floatAmp = 0.70;
  } else if (style === 'quick') {
    profile.enter = 0.36; profile.exit = 0.32; profile.slide = 0.22; profile.progressEase *= 1.34; profile.contextDrift = 0.034; profile.edgeBoost = 0.70; profile.sweep = 0.28; profile.shimmer = 0.10; profile.glowLift = 0.86; profile.floatAmp = 0.62;
  } else {
    profile.enter = 0.62; profile.exit = 0.52; profile.slide = 0.38; profile.progressEase *= 0.90; profile.contextDrift = 0.066; profile.edgeBoost = 1.18; profile.sweep = 0.72; profile.shimmer = 0.22; profile.glowLift = 1.0; profile.floatAmp = 1.0;
  }
  profile.enter *= soft;
  profile.exit *= soft;
  profile.slide *= clampRange(0.80 + soft * 0.35, 0.75, 1.28);
  profile.progressEase = clampRange(profile.progressEase / clampRange(soft, 0.35, 1.2), 0.08, 0.72);
  return profile;
}

function normalizeStageLyricText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function isNoLyricText(text) {
  var compact = String(text || '').replace(/\s+/g, '').replace(/[，,。.!！?？、~～]/g, '');
  return !compact ||
    compact === '纯音乐请欣赏' ||
    compact === '暂无歌词' ||
    compact === '暂无歌词敬请期待' ||
    compact === '此歌曲为没有填词的纯音乐请您欣赏';
}

function normalizeLyricTranslationText(text) {
  text = normalizeStageLyricText(text);
  if (!text || isNoLyricText(text)) return '';
  return text;
}

function lyricLineDisplayTextAt(index) {
  var line = lyricsLines && lyricsLines[index];
  return normalizeStageLyricText(line && line.text);
}

function lyricLineTranslationTextAt(index) {
  var line = lyricsLines && lyricsLines[index];
  return normalizeLyricTranslationText(line && line.translation);
}

function stageLyricContextEntry(index, currentIndex) {
  var line = lyricsLines && lyricsLines[index];
  var text = lyricLineDisplayTextAt(index);
  if (!text) return null;
  var delta = index - currentIndex;
  var abs = Math.abs(delta);
  var translation = normalizeLyricTranslationText(line && line.translation);
  if (delta === 0) return { text: text, role: 'current', alpha: 1, scale: 1, translation: translation, lineIndex: index, virtualIndex: lyricPrimaryVirtualIndex(index) };
  var mode = normalizeLyricDisplayMode(fx && fx.lyricDisplayMode);
  var contextOpacity = lyricContextOpacityValue();
  var nearAlpha = mode === 'cinema' ? contextOpacity : contextOpacity * 0.92;
  var farAlpha = mode === 'cinema' ? contextOpacity * 0.64 : contextOpacity * 0.52;
  var nearScale = mode === 'cinema' ? 0.90 : 0.88;
  var farScale = mode === 'cinema' ? 0.82 : 0.78;
  return {
    text: text,
    role: delta < 0 ? 'prev' : 'next',
    alpha: clampRange(abs > 1 ? farAlpha : nearAlpha, 0.18, 0.92),
    scale: abs > 1 ? farScale : nearScale,
    translation: translation,
    lineIndex: index,
    virtualIndex: lyricPrimaryVirtualIndex(index)
  };
}

function makeStageLyricTranslationEntry(entry, isCurrent) {
  var text = normalizeLyricTranslationText(entry && entry.translation);
  if (!text) return null;
  var parentRole = entry.role || 'context';
  var scale = lyricTranslationScaleValue();
  var parentIndex = entry && entry.lineIndex != null
    ? Number(entry.lineIndex)
    : (entry && entry.parentIndex != null
      ? Number(entry.parentIndex)
      : (entry && entry.virtualIndex != null ? Number(entry.virtualIndex) : 0));
  var baseAlpha = entry.alpha == null ? (isCurrent ? 1 : 0.58) : entry.alpha;
  return {
    text: text,
    role: 'translation',
    parentRole: parentRole,
    translationLine: true,
    alpha: isCurrent ? clampRange(lyricTranslationOpacityValue() + 0.08, 0.48, 1) : clampRange(baseAlpha * 0.62, 0.24, 0.60),
    scale: isCurrent ? clampRange(scale * 1.08, 0.70, 1.12) : clampRange(scale * 0.92, 0.50, 0.96),
    weight: 650,
    lineOffset: 0,
    parentIndex: parentIndex,
    lineIndex: entry && entry.lineIndex != null ? Number(entry.lineIndex) : undefined,
    virtualIndex: lyricTranslationVirtualIndex(parentIndex)
  };
}

function applyLyricTranslationModeToEntries(entries, activeLine, maxRowsOverride) {
  entries = Array.isArray(entries) ? entries : [];
  activeLine = Math.max(0, Math.min(entries.length - 1, activeLine || 0));
  var mode = normalizeLyricTranslationMode(fx && fx.lyricTranslationMode);
  if (mode === 'off' || !entries.length) return { entries: entries, activeLine: activeLine };
  var activeEntry = entries[activeLine];
  var activeTranslation = makeStageLyricTranslationEntry(activeEntry, true);
  if (!activeTranslation) return { entries: entries, activeLine: activeLine };
  if (mode === 'dual') {
    if (entries.length <= 1) return { entries: [activeEntry, activeTranslation], activeLine: 0 };
    var dualOut = [];
    var dualActiveLine = 0;
    for (var di = 0; di < entries.length; di++) {
      var dualEntry = entries[di];
      if (di === activeLine) dualActiveLine = dualOut.length;
      dualOut.push(dualEntry);
      if (di === activeLine) {
        dualOut.push(activeTranslation);
      } else if (di === activeLine + 1) {
        var nextTranslation = makeStageLyricTranslationEntry(dualEntry, false);
        if (nextTranslation) dualOut.push(nextTranslation);
      }
    }
    return { entries: dualOut, activeLine: dualActiveLine };
  }
  var out = [];
  var nextActiveLine = 0;
  var maxRows = Math.max(1, Math.round(Number(maxRowsOverride) || 10));
  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];
    if (out.length >= maxRows) break;
    if (i === activeLine) nextActiveLine = out.length;
    out.push(entry);
    var shouldTranslate = i === activeLine || mode === 'multi';
    if (shouldTranslate && out.length < maxRows) {
      var tr = makeStageLyricTranslationEntry(entry, i === activeLine);
      if (tr) out.push(tr);
    }
  }
  return { entries: out.length ? out : entries, activeLine: nextActiveLine };
}
return { offsets:()=>lyricDisplayOffsetsForMode(fx.lyricDisplayMode),lineCount:()=>lyricDisplayLineCountForMode(fx.lyricDisplayMode),motion:lyricMotionProfile,context:stageLyricContextEntry,translate:applyLyricTranslationModeToEntries,virtual:lyricPrimaryVirtualIndex,edgeFade:lyricEdgeFadeValue,spread:lyricContextSpreadValue,rowFunctions:()=>({normalizeLyricDisplayMode,normalizeLyricTranslationMode,lyricTranslationLayoutActive,lyricTranslationVisualGapValue,lyricTranslationOpacityValue,lyricPrimarySlotStepValue,lyricPrimaryVirtualIndex,lyricTranslationVirtualIndex,lyricDisplayOffsetsForMode,lyricContextSpreadValue,lyricTranslationGapValue,lyricTranslationScaleValue}) };
}
export function createLyricMaskLayout(host) {
const clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
const STAGE_LYRIC_MAX_LINES=1;
const fx={lyricFont:host.fontKey||'sans'};
const normalizeLyricFontKey=normalizeBuiltinLyricFont;
const renderer={capabilities:{maxTextureSize:host.maxTextureSize||4096}};
const normalizeStageLyricPayload=input=>input;
const lyricEntryWeight=entry=>entry?.weight==null?host.weight:clampRange(Number(entry.weight),500,900);
const lyricFontCss=host.fontCss;
const lyricLetterSpacingPx=size=>clampRange(Number(host.letterSpacing)||0,-.04,.18)*Math.max(1,size||1);
const lyricMeasuredCharacterWidth=(ctx,char)=>ctx.measureText(char).width;
function measureTextWithLetterSpacing(ctx, text, spacing) {
  text = String(text || '');
  spacing = Number(spacing) || 0;
  if (!spacing || text.length < 2) return ctx.measureText(text).width;
  var chars = Array.from(text);
  if ('fontKerning' in ctx && 'letterSpacing' in ctx) {
    var previousKerning = ctx.fontKerning;
    var previousLetterSpacing = ctx.letterSpacing;
    var probeSpacing = 0.001;
    try {
      ctx.fontKerning = 'none';
      ctx.letterSpacing = probeSpacing + 'px';
      var glyphWidth = ctx.measureText(text).width - probeSpacing * chars.length;
      if (isFinite(glyphWidth)) return Math.max(1, glyphWidth + spacing * (chars.length - 1));
    } finally {
      ctx.fontKerning = previousKerning;
      ctx.letterSpacing = previousLetterSpacing;
    }
  }
  var w = 0;
  for (var i = 0; i < chars.length; i++) {
    w += lyricMeasuredCharacterWidth(ctx, chars[i]);
    if (i < chars.length - 1) w += spacing;
  }
  return Math.max(1, w);
}

function lyricMeasureText(ctx, text, fontSize) {
  return measureTextWithLetterSpacing(ctx, text, lyricLetterSpacingPx(fontSize));
}

function lyricMeasureTextAtSize(ctx, text, fontSize, weight) {
  var prevFont = ctx.font;
  ctx.font = lyricFontCss(fontSize, weight);
  var width = lyricMeasureText(ctx, text, fontSize);
  ctx.font = prevFont;
  return width;
}

function drawTextWithLetterSpacing(ctx, text, x, y, spacing, stroke) {
  text = String(text || '');
  spacing = Number(spacing) || 0;
  if (!spacing || text.length < 2) {
    if (stroke) ctx.strokeText(text, x, y);
    else ctx.fillText(text, x, y);
    return;
  }
  var chars = Array.from(text);
  var align = ctx.textAlign || 'left';
  var width = measureTextWithLetterSpacing(ctx, text, spacing);
  var start = x;
  if (align === 'center') start = x - width / 2;
  else if (align === 'right' || align === 'end') start = x - width;
  ctx.textAlign = 'left';
  var cursor = start;
  for (var i = 0; i < chars.length; i++) {
    if (stroke) ctx.strokeText(chars[i], cursor, y);
    else ctx.fillText(chars[i], cursor, y);
    cursor += lyricMeasuredCharacterWidth(ctx, chars[i]) + (i < chars.length - 1 ? spacing : 0);
  }
  ctx.textAlign = align;
}

function lyricFillText(ctx, text, x, y, fontSize) {
  drawTextWithLetterSpacing(ctx, text, x, y, lyricLetterSpacingPx(fontSize), false);
}

function lyricStrokeText(ctx, text, x, y, fontSize) {
  drawTextWithLetterSpacing(ctx, text, x, y, lyricLetterSpacingPx(fontSize), true);
}
const lyricLineHeightFactor=()=>host.lineHeightFactor,lyricContextSpreadValue=()=>host.contextSpread;
function beginLyricMaskLayoutBuild(input, layoutOverride) {
  layoutOverride = layoutOverride || {};
  var payload = normalizeStageLyricPayload(input);
  if (!payload) payload = { entries: [{ text: '', role: 'current', alpha: 1, scale: 1 }], activeLine: 0, text: '', combinedText: '' };
  var baseCanvasW = 2048;
  var rendererMaxTexture = renderer && renderer.capabilities && renderer.capabilities.maxTextureSize ? renderer.capabilities.maxTextureSize : 4096;
  var maxCanvasW = Math.max(baseCanvasW, Math.min(6144, rendererMaxTexture || 4096));
  var entries = payload && payload.entries && payload.entries.length ? payload.entries : [{ text: '', role: 'current', alpha: 1, scale: 1 }];
  var desiredLines = Math.max(1, entries.length);
  var H = desiredLines > 9 ? 1344 : (desiredLines > 8 ? 1216 : (desiredLines > 7 ? 1088 : (desiredLines > 6 ? 960 : (desiredLines > 5 ? 832 : (desiredLines > 4 ? 704 : (desiredLines > 3 ? 608 : (desiredLines > 2 ? 512 : 384)))))));
  var ctx = host.createContext();
  var maxLines = Math.max(STAGE_LYRIC_MAX_LINES, entries.length);
  var lockedFontSize = Number(layoutOverride.fontSize);
  var lines = entries.map(function (entry) { return entry.text; });
  var activeLine = Math.max(0, Math.min(lines.length - 1, payload.activeLine || 0));
  var fitMeasureIndexes = [];
  for (var fi = 0; fi < entries.length; fi++) {
    var fitAlpha = entries[fi] && entries[fi].alpha == null ? 1 : Number(entries[fi] && entries[fi].alpha);
    if (payload.activeLayer) {
      if (fi === activeLine) fitMeasureIndexes.push(fi);
    } else if (!isFinite(fitAlpha) || fitAlpha > 0.001) {
      fitMeasureIndexes.push(fi);
    }
  }
  if (!fitMeasureIndexes.length) fitMeasureIndexes.push(activeLine);
  return {
    payload: payload,
    layoutOverride: layoutOverride,
    baseCanvasW: baseCanvasW,
    maxCanvasW: maxCanvasW,
    entries: entries,
    lines: lines,
    activeLine: activeLine,
    canvasHeight: H,
    ctx: ctx,
    maxLines: maxLines,
    lockedFontSize: lockedFontSize,
    fitMeasureIndexes: fitMeasureIndexes,
    layoutMeasureBaseSize: 128,
    layoutBaseWidthCache: {},
    measureCursor: 0,
    completedPhases: 0,
    totalPhases: fitMeasureIndexes.length + 1,
    lastPhase: '',
    result: null,
    done: false
  };
}

function lyricMaskLayoutCacheKey(text, weight) {
  return lyricEntryWeight({ weight: weight }) + '|' + String(text || '');
}

function measureLyricMaskLayoutBaseEntry(state, index) {
  var entry = state.entries[index] || {};
  var text = state.lines[index] || '';
  var weight = lyricEntryWeight(entry);
  var cacheKey = lyricMaskLayoutCacheKey(text, weight);
  var baseWidth = state.layoutBaseWidthCache[cacheKey];
  if (!isFinite(baseWidth)) {
    baseWidth = lyricMeasureTextAtSize(state.ctx, text, state.layoutMeasureBaseSize, weight);
    state.layoutBaseWidthCache[cacheKey] = baseWidth;
  }
  return baseWidth;
}

function scaledLyricMaskLayoutWidth(state, index, size) {
  var entry = state.entries[index] || {};
  var cacheKey = lyricMaskLayoutCacheKey(state.lines[index] || '', lyricEntryWeight(entry));
  var baseWidth = state.layoutBaseWidthCache[cacheKey];
  if (!isFinite(baseWidth)) baseWidth = measureLyricMaskLayoutBaseEntry(state, index);
  return baseWidth * (Math.max(0.01, Number(size) || state.layoutMeasureBaseSize) * (entry.scale || 1) / state.layoutMeasureBaseSize);
}

function finishLyricMaskLayoutBuild(state) {
  if (!state || !state.done) return null;
  return state.result;
}

function finalizeLyricMaskLayoutBuild(state) {
  var layoutOverride = state.layoutOverride;
  var payload = state.payload;
  var entries = state.entries;
  var lines = state.lines;
  var activeLine = state.activeLine;
  var fitMeasureIndexes = state.fitMeasureIndexes;
  var baseCanvasW = state.baseCanvasW;
  var maxCanvasW = state.maxCanvasW;
  var H = state.canvasHeight;
  var ctx = state.ctx;
  var maxWidth = baseCanvasW - 88;
  var fontSize = isFinite(state.lockedFontSize) && state.lockedFontSize > 0 ? clampRange(state.lockedFontSize, 42, 160) : 128;
  var widest = 1;
  function measureWidestAtSize(size) {
    var measured = 1;
    for (var li = 0; li < fitMeasureIndexes.length; li++) {
      measured = Math.max(measured, scaledLyricMaskLayoutWidth(state, fitMeasureIndexes[li], size));
    }
    return measured;
  }
  function lyricMaskLayoutFits(size, measuredWidth) {
    var testLineHeight = size * (lines.length > 1 ? 0.98 : 1.0) * lyricLineHeightFactor();
    var testBlockH = size + (lines.length - 1) * testLineHeight;
    return measuredWidth <= maxWidth && testBlockH <= H - 76;
  }
  if (!isFinite(state.lockedFontSize) || state.lockedFontSize <= 0) {
    var minFont = state.maxLines > 2 ? 46 : 42;
    var fitBaseSize = 128;
    var minimumStepFont = fitBaseSize;
    while (minimumStepFont > minFont) minimumStepFont -= 4;
    var baseWidest = measureWidestAtSize(fitBaseSize);
    var baseLineHeight = fitBaseSize * (lines.length > 1 ? 0.98 : 1.0) * lyricLineHeightFactor();
    var baseBlockH = fitBaseSize + (lines.length - 1) * baseLineHeight;
    var fitRatio = Math.min(1, maxWidth / Math.max(1, baseWidest), (H - 76) / Math.max(1, baseBlockH));
    var estimatedFont = Math.floor((fitBaseSize * Math.max(0.01, fitRatio)) / 4) * 4;
    fontSize = Math.max(minimumStepFont, Math.min(fitBaseSize, estimatedFont || minimumStepFont));
    widest = measureWidestAtSize(fontSize);
    while (fontSize + 4 <= fitBaseSize) {
      var nextFontSize = fontSize + 4;
      var nextWidest = measureWidestAtSize(nextFontSize);
      if (!lyricMaskLayoutFits(nextFontSize, nextWidest)) break;
      fontSize = nextFontSize;
      widest = nextWidest;
    }
    while (fontSize > minimumStepFont && !lyricMaskLayoutFits(fontSize, widest)) {
      fontSize -= 4;
      widest = measureWidestAtSize(fontSize);
    }
  }
  ctx.font = lyricFontCss(fontSize);
  widest = 1;
  var widestMeasureIndex = fitMeasureIndexes[0];
  for (var mi = 0; mi < fitMeasureIndexes.length; mi++) {
    var measureIndex = fitMeasureIndexes[mi];
    var measuredLineWidth = scaledLyricMaskLayoutWidth(state, measureIndex, fontSize);
    if (measuredLineWidth > widest) {
      widest = measuredLineWidth;
      widestMeasureIndex = measureIndex;
    }
  }
  var widestEntry = entries[widestMeasureIndex] || {};
  widest = Math.max(1, lyricMeasureTextAtSize(ctx, lines[widestMeasureIndex] || '', fontSize * (widestEntry.scale || 1), lyricEntryWeight(widestEntry)));
  var canvasWidthPad = Math.max(220, fontSize * 2.2);
  var neededCanvasW = Math.ceil(Math.min(maxCanvasW, Math.max(baseCanvasW, widest + canvasWidthPad)));
  var W = neededCanvasW;
  var drawMaxWidth = W - 48;
  ctx.font = lyricFontCss(fontSize);
  var width = Math.min(drawMaxWidth, widest);
  var fitScaleX = widest > drawMaxWidth ? Math.max(0.01, drawMaxWidth / widest) : 1;
  if (fitScaleX < 1) width = Math.min(drawMaxWidth, widest * fitScaleX);
  var lockedLineHeight = Number(layoutOverride.lineHeight);
  var lineHeight = isFinite(lockedLineHeight) && lockedLineHeight > 0
    ? lockedLineHeight
    : fontSize * (lines.length > 1 ? 0.98 : 1.0) * lyricLineHeightFactor() * (lines.length > 1 ? lyricContextSpreadValue() : 1);
  var activeEntry = entries[activeLine] || {};
  var activeTextWidth = activeLine === widestMeasureIndex
    ? widest
    : Math.max(1, lyricMeasureTextAtSize(ctx, lines[activeLine] || '', fontSize * (activeEntry.scale || 1), lyricEntryWeight(activeEntry)));
  var activeWidth = Math.min(drawMaxWidth, activeTextWidth * fitScaleX);
  var blockH = fontSize + (lines.length - 1) * lineHeight;
  var activeBaseline = H / 2 + fontSize * 0.36;
  var y0 = activeBaseline - activeLine * lineHeight;
  var blockTop = y0 - fontSize * 0.84;
  var blockBottom = y0 + (lines.length - 1) * lineHeight + fontSize * 0.24;
  var padY = 22;
  if (blockTop < padY) y0 += padY - blockTop;
  if (blockBottom > H - padY) y0 -= blockBottom - (H - padY);
  state.result = {
    payload: payload,
    entries: entries,
    lines: lines,
    activeLine: activeLine,
    canvasWidth: W,
    canvasHeight: H,
    fontSize: fontSize,
    lineHeight: lineHeight,
    fitScaleX: fitScaleX,
    textWidth: width,
    activeTextWidth: activeWidth,
    textHeight: blockH,
    lineY0: y0,
    textMin: (W / 2 - activeWidth / 2) / W,
    textMax: (W / 2 + activeWidth / 2) / W
  };
  state.done = true;
  state.lastPhase = 'finalize';
  state.completedPhases += 1;
  return state.result;
}

function stepLyricMaskLayoutBuild(state, maxEntries) {
  if (!state || state.done) return true;
  var limit = Math.max(1, Number(maxEntries) || 1);
  var measured = 0;
  while (state.measureCursor < state.fitMeasureIndexes.length && measured < limit) {
    measureLyricMaskLayoutBaseEntry(state, state.fitMeasureIndexes[state.measureCursor]);
    state.measureCursor += 1;
    state.completedPhases += 1;
    state.lastPhase = 'entry';
    measured += 1;
  }
  if (measured > 0) return false;
  finalizeLyricMaskLayoutBuild(state);
  return true;
}

function measureLyricMaskLayout(input, layoutOverride) {
  var state = beginLyricMaskLayoutBuild(input, layoutOverride);
  while (!stepLyricMaskLayoutBuild(state, 1024)) { /* synchronous compatibility path */ }
  return finishLyricMaskLayoutBuild(state);
}
function lyricStableHash(text) {
  text = String(text == null ? '' : text);
  var hash = 2166136261;
  for (var i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function lyricSeededRandom(seed) {
  var state = (Number(seed) >>> 0) || 0x6d2b79f5;
  return function () {
    state += 0x6d2b79f5;
    var value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function lyricMaskStoneSeed(lines, entries, fontSize) {
  var signature = (lines || []).join('\u241e') + '|' + Math.round(Number(fontSize) || 0) + '|';
  for (var i = 0; i < (entries || []).length; i++) {
    var entry = entries[i] || {};
    signature += (entry.translationLine ? 't' : 'p') + ':' + lyricEntryWeight(entry) + ':' + Math.round((Number(entry.scale) || 1) * 1000) + '|';
  }
  return lyricStableHash(signature);
}
function applyStonePrintTexture(ctx, W, H, fontSize, randomFn) {
  if (normalizeLyricFontKey(fx && fx.lyricFont) !== 'stone-song') return;
  var random = typeof randomFn === 'function' ? randomFn : Math.random;
  var size = clampRange(fontSize || 128, 42, 180);
  var bandTop = H * 0.10;
  var bandH = H * 0.80;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';

  var noiseW = 300, noiseH = 110;
  var noise = host.createCanvas();
  noise.width = noiseW; noise.height = noiseH;
  var nctx = noise.getContext('2d');
  var img = nctx.createImageData(noiseW, noiseH);
  for (var p = 0; p < noiseW * noiseH; p++) {
    var x0 = p % noiseW;
    var y0 = Math.floor(p / noiseW);
    var vein = Math.sin(x0 * 0.19 + y0 * 0.043) * 0.10 + Math.sin(y0 * 0.31) * 0.06;
    var r = random() + vein;
    var a = 0;
    if (r > 0.82) a = 78 + random() * 92;
    else if (r > 0.62) a = 22 + random() * 54;
    else if (r > 0.48) a = 4 + random() * 24;
    img.data[p * 4] = 255;
    img.data[p * 4 + 1] = 255;
    img.data[p * 4 + 2] = 255;
    img.data[p * 4 + 3] = a;
  }
  nctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 0.34;
  ctx.drawImage(noise, 0, bandTop, W, bandH);

  var chips = Math.round(size * 7.2);
  for (var i = 0; i < chips; i++) {
    var x = random() * W;
    var y = bandTop + random() * bandH;
    var w = 0.7 + random() * (size * 0.052);
    var h = 0.45 + random() * (size * 0.026);
    ctx.globalAlpha = 0.16 + random() * 0.36;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((random() - 0.5) * 0.38);
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }

  ctx.lineCap = 'round';
  for (var s = 0; s < 44; s++) {
    var sx = random() * W;
    var sy = bandTop + random() * bandH;
    ctx.globalAlpha = 0.09 + random() * 0.16;
    ctx.lineWidth = 0.45 + random() * 1.2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + 10 + random() * 86, sy + (random() - 0.5) * 4.8);
    ctx.stroke();
  }

  for (var c = 0; c < 26; c++) {
    var cx = random() * W;
    var cy = bandTop + random() * bandH;
    var radius = 1.8 + random() * (size * 0.060);
    ctx.globalAlpha = 0.08 + random() * 0.18;
    ctx.beginPath();
    ctx.ellipse(cx, cy, radius * (0.7 + random() * 1.4), radius * (0.25 + random() * 0.55), random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
return {seed:lyricMaskStoneSeed,stone(ctx,w,h,size,seed){applyStonePrintTexture(ctx,w,h,size,lyricSeededRandom(seed));},measure:measureLyricMaskLayout,draw:lyricFillText,stroke:lyricStrokeText,measureText:lyricMeasureTextAtSize,texture(ctx,layout){
const seed=lyricMaskStoneSeed(layout.lines,layout.entries,layout.fontSize);
applyStonePrintTexture(ctx,layout.canvasWidth,layout.canvasHeight,layout.fontSize,lyricSeededRandom(seed));
}};
}

function builtinLyricFontKeyPattern() {
  return /^(sans|hei|song|bold-song|stone-song|kai-song|serif-en|gothic|editorial|humanist|round|mono|display)$/;
}
export const builtinLyricFontOptions=[{"value":"sans","label":"默认"},{"value":"hei","label":"黑体"},{"value":"song","label":"宋体"},{"value":"bold-song","label":"粗宋"},{"value":"stone-song","label":"石印宋"},{"value":"kai-song","label":"楷宋"},{"value":"serif-en","label":"Serif"},{"value":"gothic","label":"Gothic"},{"value":"editorial","label":"Editorial"},{"value":"humanist","label":"Humanist"},{"value":"mono","label":"等宽"},{"value":"display","label":"标题"}];
export const lyricTextureQualityOptions=[{"value":1,"title":"1 倍基础纹理，节省显存，适合低配设备或超长歌词","label":"1×","detail":"标清"},{"value":2,"title":"2 倍可见歌词纹理，兼顾清晰度与流畅度","label":"2×","detail":"高清"},{"value":3,"title":"3 倍可见歌词纹理，适合大屏或歌词放大","label":"3×","detail":"超清"},{"value":4,"title":"4 倍可见歌词纹理，使用受控高清缓存以保护显存","label":"4×","detail":"极致"}];
export function normalizeBuiltinLyricFont(value,fallback='sans'){return typeof value==='string'&&builtinLyricFontKeyPattern().test(value)?value:fallback;}
export function createBuiltinLyricFontRuntime(font,weight=900){
const fx={lyricFont:font,lyricWeight:weight};
const clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
const customLyricFontRecordForKey=()=>null;
function quotedCssFontFamily(name) {
  return '"' + String(name || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function normalizeLyricFontKey(value) {
  value = String(value || 'sans');
  if (builtinLyricFontKeyPattern().test(value)) return value;
  if (customLyricFontRecordForKey(value)) return value;
  return 'sans';
}

function lyricFontStackForKey(key) {
  key = normalizeLyricFontKey(key);
  var customFont = customLyricFontRecordForKey(key);
  if (customFont) return quotedCssFontFamily(customFont.family) + ',"Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif';
  if (key === 'hei') return '"Noto Sans SC","Microsoft YaHei",SimHei,"PingFang SC",sans-serif';
  if (key === 'song') return '"Noto Serif SC","Source Han Serif SC",SimSun,"Songti SC",serif';
  if (key === 'bold-song') return '"Source Han Serif SC Heavy","Source Han Serif SC","Noto Serif SC Black","Noto Serif SC","STZhongsong","SimSun",serif';
  if (key === 'stone-song') return '"FZYaSongS-B-GB","FZCuSong-B09S","Source Han Serif SC Heavy","Noto Serif SC Black","STZhongsong","SimSun",serif';
  if (key === 'kai-song') return '"Kaiti SC","STKaiti","KaiTi","Source Han Serif SC","Noto Serif SC",serif';
  if (key === 'serif-en') return 'Georgia,"Times New Roman","Noto Serif SC","Source Han Serif SC",serif';
  if (key === 'gothic') return '"UnifrakturCook","UnifrakturMaguntia","Old English Text MT","Blackletter","Cinzel Decorative","Noto Serif SC",serif';
  if (key === 'editorial') return '"Didot","Bodoni 72","Libre Baskerville",Georgia,"Noto Serif SC",serif';
  if (key === 'humanist') return '"Avenir Next","Segoe UI","Inter","Noto Sans SC","PingFang SC",sans-serif';
  if (key === 'round') return '"HarmonyOS Sans SC","Microsoft YaHei UI","PingFang SC","Noto Sans SC",sans-serif';
  if (key === 'mono') return '"JetBrains Mono",Consolas,"Noto Sans SC","Microsoft YaHei",monospace';
  if (key === 'display') return '"Alibaba PuHuiTi","Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif';
  return 'Inter,"Noto Sans SC","PingFang SC","Microsoft YaHei",Arial,sans-serif';
}

function lyricFontWeightValue() {
  if (normalizeLyricFontKey(fx && fx.lyricFont) === 'stone-song') return 900;
  return Math.round(clampRange(Number(fx && fx.lyricWeight) || 900, 500, 900) / 50) * 50;
}
return {stack:()=>lyricFontStackForKey(fx.lyricFont),weight:lyricFontWeightValue};
}

export function normalizeLyricTextureClarity(v) {
 const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));
  var value = Number(v);
  if (!isFinite(value)) value = Number(lyricPresentationDefaults.lyricTextureClarity) || 1;
  // Compatibility with the short-lived 1 / 1.25 / 1.5 experiment.  New
  // archives store the user-facing raster multiplier directly as 1..4.
  if (Math.abs(value - 1.25) < 0.001) return 2;
  if (Math.abs(value - 1.5) < 0.001) return 4;
  return clampRange(Math.round(value), 1, 4);
}