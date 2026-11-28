// Mineradio GPL-3.0-only. Generated pure settings; see shelf-upstream.json.
export const shelfPresentationDefaults={
  "shelfDetailOffsetX": 0,
  "shelfDetailOffsetY": 0,
  "shelfDetailOffsetZ": 0,
  "shelfDetailScale": 1.35,
  "shelfDetailAngleX": 0,
  "shelfDetailAngleY": -13,
  "shelfDetailRowGap": 1,
  "shelfDetailOpenDuration": 0.6,
  "shelfDetailCloseDuration": 0.18,
  "shelfDetailRowDuration": 0.72,
  "shelfDetailIntroStrength": 1,
  "shelfDetailParallax": 1,
  "shelfSummonOpenDuration": 0.91,
  "shelfSummonCloseDuration": 0.46,
  "shelfSummonSlide": 1.9,
  "shelfSummonStagger": 1,
  "shelfSummonScale": 1,
  "shelfSummonParallax": 1,
  "shelfCameraEnterSpeed": 0.24,
  "shelfCameraExitSpeed": 0.24
};
export const shelfPresentationBounds={
  "shelfDetailOffsetX": [
    -4.8,
    4.8
  ],
  "shelfDetailOffsetY": [
    -3.6,
    3.6
  ],
  "shelfDetailOffsetZ": [
    -3.6,
    3.6
  ],
  "shelfDetailScale": [
    0.72,
    1.35
  ],
  "shelfDetailAngleX": [
    -24,
    24
  ],
  "shelfDetailAngleY": [
    -28,
    28
  ],
  "shelfDetailRowGap": [
    0.72,
    1.32
  ],
  "shelfDetailOpenDuration": [
    0.12,
    1.2
  ],
  "shelfDetailCloseDuration": [
    0.08,
    0.8
  ],
  "shelfDetailRowDuration": [
    0.16,
    1.6
  ],
  "shelfDetailIntroStrength": [
    0,
    1.8
  ],
  "shelfDetailParallax": [
    0,
    1.8
  ],
  "shelfSummonOpenDuration": [
    0.08,
    2
  ],
  "shelfSummonCloseDuration": [
    0.08,
    1.6
  ],
  "shelfSummonSlide": [
    0,
    4
  ],
  "shelfSummonStagger": [
    0,
    3
  ],
  "shelfSummonScale": [
    0,
    3
  ],
  "shelfSummonParallax": [
    0,
    2.5
  ],
  "shelfCameraEnterSpeed": [
    0.2,
    1.5
  ],
  "shelfCameraExitSpeed": [
    0.2,
    1.5
  ]
};
export function createShelfSettings(fx){const fxDefaults=shelfPresentationDefaults;const clampRange=(v,min,max)=>Math.max(min,Math.min(max,v));
function normalizedShelfNumber(key, fallback, min, max) {
  var value = fx && fx[key] != null ? Number(fx[key]) : fallback;
  if (!isFinite(value)) value = fallback;
  return clampRange(value, min, max);
}
function shelfDetailSettings() {
  return {
    x: normalizedShelfNumber('shelfDetailOffsetX', fxDefaults.shelfDetailOffsetX, -4.8, 4.8),
    y: normalizedShelfNumber('shelfDetailOffsetY', fxDefaults.shelfDetailOffsetY, -3.6, 3.6),
    z: normalizedShelfNumber('shelfDetailOffsetZ', fxDefaults.shelfDetailOffsetZ, -3.6, 3.6),
    scale: normalizedShelfNumber('shelfDetailScale', fxDefaults.shelfDetailScale, 0.72, 1.35),
    rx: normalizedShelfNumber('shelfDetailAngleX', fxDefaults.shelfDetailAngleX, -24, 24) * Math.PI / 180,
    ry: normalizedShelfNumber('shelfDetailAngleY', fxDefaults.shelfDetailAngleY, -28, 28) * Math.PI / 180,
    rowGap: normalizedShelfNumber('shelfDetailRowGap', fxDefaults.shelfDetailRowGap, 0.72, 1.32),
    openDuration: normalizedShelfNumber('shelfDetailOpenDuration', fxDefaults.shelfDetailOpenDuration, 0.12, 1.2),
    closeDuration: normalizedShelfNumber('shelfDetailCloseDuration', fxDefaults.shelfDetailCloseDuration, 0.08, 0.8),
    rowDuration: normalizedShelfNumber('shelfDetailRowDuration', fxDefaults.shelfDetailRowDuration, 0.16, 1.6),
    intro: normalizedShelfNumber('shelfDetailIntroStrength', fxDefaults.shelfDetailIntroStrength, 0, 1.8),
    parallax: normalizedShelfNumber('shelfDetailParallax', fxDefaults.shelfDetailParallax, 0, 1.8)
  };
}
function shelfSummonSettings() {
  return {
    openDuration: normalizedShelfNumber('shelfSummonOpenDuration', fxDefaults.shelfSummonOpenDuration, 0.08, 2),
    closeDuration: normalizedShelfNumber('shelfSummonCloseDuration', fxDefaults.shelfSummonCloseDuration, 0.08, 1.6),
    slide: normalizedShelfNumber('shelfSummonSlide', fxDefaults.shelfSummonSlide, 0, 4),
    stagger: normalizedShelfNumber('shelfSummonStagger', fxDefaults.shelfSummonStagger, 0, 3),
    scale: normalizedShelfNumber('shelfSummonScale', fxDefaults.shelfSummonScale, 0, 3),
    parallax: normalizedShelfNumber('shelfSummonParallax', fxDefaults.shelfSummonParallax, 0, 2.5),
    cameraEnterSpeed: normalizedShelfNumber('shelfCameraEnterSpeed', fxDefaults.shelfCameraEnterSpeed, 0.2, 1.5),
    cameraExitSpeed: normalizedShelfNumber('shelfCameraExitSpeed', fxDefaults.shelfCameraExitSpeed, 0.2, 1.5)
  };
}
function durationEaseFactor(seconds, dt) {
  seconds = Math.max(0.016, Number(seconds) || 0.016);
  dt = Math.max(1 / 240, Number(dt) || 1 / 60);
  return clampRange(1 - Math.exp(-dt / seconds), 0.001, 1);
}
return {detail:shelfDetailSettings(),summon:shelfSummonSettings(),ease:durationEaseFactor};}
