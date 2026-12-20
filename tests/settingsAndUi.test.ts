import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BACKGROUND_PRESETS,
  computeImageColorStats,
  getBackgroundPreset,
  isValidBackgroundPresetId,
  recommendBackgroundPreset,
} from '../src/core/Background';
import { Bounds } from '../src/core/Bounds';
import { Settings } from '../src/core/Settings';
import { Sound } from '../src/core/Sound';
import { hasUrlOption } from '../src/core/UrlOptions';
import {
  computeBoxPreviewPosition,
  computeBoxPreviewViewport,
  formatBoxPreviewCount,
} from '../src/ui/BoxPreviewPopover';
import { buildDropTargetCursorCss, buildDropTargetCursorSvg } from '../src/ui/DropTargetCursor';
import { HELP_SECTIONS } from '../src/ui/HelpModal';
import { SceneCache } from '../src/gl/SceneCache';
import { PrimitiveRenderer, SHADOW_BUFFER_SCALE } from '../src/gl/PrimitiveRenderer';
import { Matrix2D } from '../src/core/types';

test('hasUrlOption parses boolean URL query flags accurately', () => {
  assert.equal(hasUrlOption('cheat', ''), false);
  assert.equal(hasUrlOption('cheat', '?perf'), false);
  assert.equal(hasUrlOption('cheat', '?cheat'), true);
  assert.equal(hasUrlOption('cheat', '?cheat='), true);
  assert.equal(hasUrlOption('cheat', '?cheat=1'), true);
  assert.equal(hasUrlOption('cheat', '?cheat=true'), true);
  assert.equal(hasUrlOption('cheat', '?perf&cheat'), true);
  assert.equal(hasUrlOption('cheat', '?cheat=0'), false);
  assert.equal(hasUrlOption('cheat', '?cheat=false'), false);
  assert.equal(hasUrlOption('cheat', '?cheat=off'), false);
  assert.equal(hasUrlOption('cheat', '?cheat=no'), false);
});

test('Background presets and automatic contrast recommendations adapt to image brightness and hue', () => {
  assert.equal(BACKGROUND_PRESETS.length, 15);
  for (const preset of BACKGROUND_PRESETS) {
    assert.equal(isValidBackgroundPresetId(preset.id), true);
    assert.equal(getBackgroundPreset(preset.id).id, preset.id);
  }
  assert.equal(isValidBackgroundPresetId('non-existent'), false);

  const makeSolidRgba = (r: number, g: number, b: number, count = 64): Uint8ClampedArray => {
    const arr = new Uint8ClampedArray(count * 4);
    for (let i = 0; i < count; i++) {
      arr[i * 4] = r;
      arr[i * 4 + 1] = g;
      arr[i * 4 + 2] = b;
      arr[i * 4 + 3] = 255;
    }
    return arr;
  };

  // Very dark cool night image -> light warm birch
  const darkCoolStats = computeImageColorStats(makeSolidRgba(20, 26, 48));
  assert.ok(darkCoolStats.meanLuminance < 0.2);
  assert.equal(darkCoolStats.darkRatio, 1);
  assert.equal(recommendBackgroundPreset(darkCoolStats), 'wood-birch');

  // Very dark warm chiaroscuro painting -> neutral watercolor paper
  const darkWarmStats = computeImageColorStats(makeSolidRgba(45, 28, 18));
  assert.equal(recommendBackgroundPreset(darkWarmStats), 'paper-coldpress');

  // Dark warm-toned image -> light travertine stone
  const darkMidWarmStats = computeImageColorStats(makeSolidRgba(105, 85, 65));
  assert.equal(recommendBackgroundPreset(darkMidWarmStats), 'stone-travertine');

  // Bright neutral snowy image -> dark slate stone
  const brightStats = computeImageColorStats(makeSolidRgba(232, 234, 236));
  assert.ok(brightStats.meanLuminance > 0.85);
  assert.equal(brightStats.brightRatio, 1);
  assert.equal(recommendBackgroundPreset(brightStats), 'stone-slate');

  // Bright warm sunset/sand image -> deep navy felt
  const brightWarmStats = computeImageColorStats(makeSolidRgba(235, 195, 140));
  assert.equal(recommendBackgroundPreset(brightWarmStats), 'felt-navy');

  // Medium-dark cool blue image -> warm cork
  const medDarkCoolStats = computeImageColorStats(makeSolidRgba(92, 112, 140));
  assert.equal(recommendBackgroundPreset(medDarkCoolStats), 'cork-warm');

  // Medium green forest/meadow -> burgundy felt (complementary contrast)
  const mediumGreenStats = computeImageColorStats(makeSolidRgba(90, 155, 95));
  assert.equal(recommendBackgroundPreset(mediumGreenStats), 'felt-burgundy');

  // Medium blue lake/sky -> warm dark walnut
  const mediumBlueStats = computeImageColorStats(makeSolidRgba(110, 138, 178));
  assert.equal(recommendBackgroundPreset(mediumBlueStats), 'wood-walnut');

  // Medium neutral image -> classic green felt
  const mediumNeutralStats = computeImageColorStats(makeSolidRgba(136, 138, 142));
  assert.equal(recommendBackgroundPreset(mediumNeutralStats), 'felt-green');
});

test('Settings autoSaveEnabled defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.autoSaveEnabled;
  try {
    assert.equal(typeof s.autoSaveEnabled, 'boolean');
    s.autoSaveEnabled = false;
    assert.equal(s.autoSaveEnabled, false);
    s.autoSaveEnabled = true;
    assert.equal(s.autoSaveEnabled, true);
  } finally {
    s.autoSaveEnabled = orig;
  }
});

test('Settings contactShadows defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.contactShadows;
  try {
    assert.equal(s.contactShadows, true);
    s.contactShadows = false;
    assert.equal(s.contactShadows, false);
    s.contactShadows = true;
    assert.equal(s.contactShadows, true);
  } finally {
    s.contactShadows = orig;
  }
});

test('Settings liftAnimation defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.liftAnimation;
  try {
    assert.equal(s.liftAnimation, true);
    s.liftAnimation = false;
    assert.equal(s.liftAnimation, false);
    s.liftAnimation = true;
    assert.equal(s.liftAnimation, true);
  } finally {
    s.liftAnimation = orig;
  }
});

test('Settings cutEdgeThickness defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.cutEdgeThickness;
  try {
    assert.equal(s.cutEdgeThickness, true);
    s.cutEdgeThickness = false;
    assert.equal(s.cutEdgeThickness, false);
    s.cutEdgeThickness = true;
    assert.equal(s.cutEdgeThickness, true);
  } finally {
    s.cutEdgeThickness = orig;
  }
});

function createFakeAudioContext(initialState: 'running' | 'suspended' = 'running') {
  const peakGains: number[] = [];
  let oscStarts = 0;
  let noiseStarts = 0;
  let resumeCalls = 0;
  const oscTypes: string[] = [];
  let resolveResume: (() => void) | null = null;

  const makeAudioParam = (trackPeak = false) => ({
    setValueAtTime: (v: number) => {
      if (trackPeak && v > 0.001) peakGains.push(v);
    },
    linearRampToValueAtTime: (v: number) => {
      if (trackPeak && v > 0.001) peakGains.push(v);
    },
    exponentialRampToValueAtTime: () => {},
  });

  const ctx = {
    state: initialState,
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    resume: () => {
      resumeCalls++;
      return new Promise<void>((resolve) => {
        resolveResume = () => {
          ctx.state = 'running';
          resolve();
        };
      });
    },
    createBuffer: (_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => ({
      buffer: null as unknown,
      connect: () => {},
      start: () => { noiseStarts++; },
      stop: () => {},
    }),
    createBiquadFilter: () => ({
      type: 'bandpass',
      frequency: makeAudioParam(false),
      Q: makeAudioParam(false),
      connect: () => {},
    }),
    createOscillator: () => {
      const osc = {
        type: 'triangle',
        frequency: makeAudioParam(false),
        connect: () => {},
        start: () => {
          oscStarts++;
          oscTypes.push(osc.type);
        },
        stop: () => {},
      };
      return osc;
    },
    createGain: () => ({
      gain: makeAudioParam(true),
      connect: () => {},
    }),
  };

  return {
    ctx,
    get peakGains() { return peakGains; },
    get oscStarts() { return oscStarts; },
    get oscTypes() { return oscTypes; },
    get noiseStarts() { return noiseStarts; },
    get resumeCalls() { return resumeCalls; },
    resolveResume: () => resolveResume?.(),
  };
}

test('Settings clickVolume and clickMuted clamp values and drive Sound.click synthesis/mute', () => {
  const s = Settings.instance;
  const origVol = s.clickVolume;
  const origMuted = s.clickMuted;
  const soundInternals = Sound as unknown as {
    _ctx: unknown;
    _noiseBuffer: unknown;
    _noiseBufferCtx: unknown;
  };
  const origCtx = soundInternals._ctx;
  const origNoiseBuf = soundInternals._noiseBuffer;
  const origNoiseBufCtx = soundInternals._noiseBufferCtx;

  try {
    s.clickVolume = 0.65;
    s.clickMuted = false;
    assert.equal(s.clickVolume, 0.65);
    assert.equal(s.effectiveClickVolume, 0.65);

    s.clickVolume = 2.5;
    assert.equal(s.clickVolume, 1);
    s.clickVolume = -0.3;
    assert.equal(s.clickVolume, 0);
    assert.equal(s.effectiveClickVolume, 0);

    s.clickVolume = 0.4;
    s.clickMuted = true;
    assert.equal(s.clickVolume, 0.4);
    assert.equal(s.effectiveClickVolume, 0);

    const fake = createFakeAudioContext('running');
    soundInternals._ctx = fake.ctx;
    soundInternals._noiseBuffer = null;
    soundInternals._noiseBufferCtx = null;

    // Muted -> no audio nodes started
    Sound.click();
    Sound.click(undefined, 'wood');
    assert.equal(fake.noiseStarts, 0);
    assert.equal(fake.oscStarts, 0);
    assert.equal(fake.peakGains.length, 0);

    // Unmuted cardboard -> 1 filtered noise burst + 2 oscillators (sine body + triangle snap)
    s.clickMuted = false;
    Sound.click(undefined, 'cardboard');
    assert.equal(fake.noiseStarts, 1);
    assert.equal(fake.oscStarts, 2);
    assert.deepEqual(fake.oscTypes, ['sine', 'triangle']);
    assert.equal(fake.peakGains.length, 3);
    assert.ok(Math.abs(fake.peakGains[0] - 0.18 * 0.4) < 1e-6);
    assert.ok(Math.abs(fake.peakGains[1] - 0.24 * 0.4) < 1e-6);
    assert.ok(Math.abs(fake.peakGains[2] - 0.1 * 0.4) < 1e-6);

    // Wood style -> 0 noise bursts + 2 oscillators (triangle body + sine tap)
    Sound.click(undefined, 'wood');
    assert.equal(fake.noiseStarts, 1);
    assert.equal(fake.oscStarts, 4);
    assert.deepEqual(fake.oscTypes, ['sine', 'triangle', 'triangle', 'sine']);
    assert.equal(fake.peakGains.length, 5);
    assert.ok(Math.abs(fake.peakGains[3] - 0.32 * 0.4) < 1e-6);
    assert.ok(Math.abs(fake.peakGains[4] - 0.16 * 0.4) < 1e-6);

    // Zero volume -> no further nodes started
    s.clickVolume = 0;
    Sound.click();
    Sound.click(undefined, 'wood');
    assert.equal(fake.noiseStarts, 1);
    assert.equal(fake.oscStarts, 4);
    assert.equal(fake.peakGains.length, 5);
  } finally {
    soundInternals._ctx = origCtx;
    soundInternals._noiseBuffer = origNoiseBuf;
    soundInternals._noiseBufferCtx = origNoiseBufCtx;
    s.clickVolume = origVol;
    s.clickMuted = origMuted;
  }
});

test('Sound.click resumes a suspended AudioContext before playing and Sound.unlock triggers resume', async () => {
  const s = Settings.instance;
  const origVol = s.clickVolume;
  const origMuted = s.clickMuted;
  const soundInternals = Sound as unknown as {
    _ctx: unknown;
    _noiseBuffer: unknown;
    _noiseBufferCtx: unknown;
  };
  const origCtx = soundInternals._ctx;
  const origNoiseBuf = soundInternals._noiseBuffer;
  const origNoiseBufCtx = soundInternals._noiseBufferCtx;

  try {
    s.clickVolume = 0.55;
    s.clickMuted = false;

    const fake = createFakeAudioContext('suspended');
    soundInternals._ctx = fake.ctx;
    soundInternals._noiseBuffer = null;
    soundInternals._noiseBufferCtx = null;

    // First click while suspended must await resume() before starting playback
    Sound.click();
    assert.equal(fake.resumeCalls, 1);
    assert.equal(fake.noiseStarts, 0);
    assert.equal(fake.oscStarts, 0);
    assert.equal(fake.peakGains.length, 0);

    fake.resolveResume();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(fake.noiseStarts, 1);
    assert.equal(fake.oscStarts, 2);
    assert.equal(fake.peakGains.length, 3);
    assert.ok(Math.abs(fake.peakGains[0] - 0.18 * 0.55) < 1e-6);

    // Sound.unlock also calls resume() when AudioContext is suspended
    fake.ctx.state = 'suspended';
    Sound.unlock();
    assert.equal(fake.resumeCalls, 2);
  } finally {
    soundInternals._ctx = origCtx;
    soundInternals._noiseBuffer = origNoiseBuf;
    soundInternals._noiseBufferCtx = origNoiseBufCtx;
    s.clickVolume = origVol;
    s.clickMuted = origMuted;
  }
});

test('DropTargetCursor builds a valid SVG cursor with box color, label, and contrast text', () => {
  const darkSvg = buildDropTargetCursorSvg(3, { r: 30, g: 60, b: 180, a: 255 });
  assert.ok(darkSvg.includes('width="32" height="32"'));
  assert.ok(darkSvg.includes('fill="rgb(30,60,180)"'));
  assert.ok(darkSvg.includes('stroke="#ffd54f"'));
  assert.ok(darkSvg.includes('fill="#ffffff">3</text>'));

  const lightSvg = buildDropTargetCursorSvg(0, { r: 245, g: 240, b: 210, a: 255 });
  assert.ok(lightSvg.includes('fill="rgb(245,240,210)"'));
  assert.ok(lightSvg.includes('fill="#181c24">0</text>'));

  const css = buildDropTargetCursorCss(9, { r: 200, g: 50, b: 50, a: 255 });
  assert.ok(css.startsWith('url("data:image/svg+xml,'));
  assert.ok(css.endsWith('") 2 2, default'));

  const letterASvg = buildDropTargetCursorSvg(10, { r: 236, g: 72, b: 153, a: 255 });
  assert.ok(letterASvg.includes('>A</text>'));
  const letterZSvg = buildDropTargetCursorSvg(35, { r: 80, g: 140, b: 220, a: 255 });
  assert.ok(letterZSvg.includes('>Z</text>'));
});

test('Settings supports extended box colors beyond 9 boxes', () => {
  const s = Settings.instance;
  const orig10 = s.getBoxColor(10);
  try {
    const c10 = s.getBoxColor(10);
    const c35 = s.getBoxColor(35);
    assert.ok(c10.a > 0 && c35.a > 0);
    s.setBoxColor(10, { r: 12, g: 34, b: 56, a: 40 });
    assert.deepEqual(s.getBoxColor(10), { r: 12, g: 34, b: 56, a: 40 });
  } finally {
    s.setBoxColor(10, orig10);
  }
});

test('BoxPreviewPopover viewport, positioning, and count formatting helpers', () => {
  // Wide box fits within horizontal padding and centers vertically
  const wideBounds = new Bounds(100, 50, 700, 250); // 600 x 200
  const wideVp = computeBoxPreviewViewport(wideBounds, 288, 196, 12, 1.25);
  assert.ok(Math.abs(wideVp.scale - 264 / 600) < 1e-6);
  const wideCenterX = 400 * wideVp.scale + wideVp.tx;
  const wideCenterY = 150 * wideVp.scale + wideVp.ty;
  assert.ok(Math.abs(wideCenterX - 144) < 1e-6);
  assert.ok(Math.abs(wideCenterY - 98) < 1e-6);

  // Small box respects maxScale
  const smallBounds = new Bounds(0, 0, 40, 40);
  const smallVp = computeBoxPreviewViewport(smallBounds, 288, 196, 12, 1.25);
  assert.equal(smallVp.scale, 1.25);

  // Positioning centers under anchor and clamps to viewport edges
  assert.deepEqual(
    computeBoxPreviewPosition({ left: 500, right: 524, bottom: 38 }, 308, 1200, 12),
    { left: 358, top: 46 }
  );
  assert.deepEqual(
    computeBoxPreviewPosition({ left: 10, right: 34, bottom: 38 }, 308, 1200, 12),
    { left: 12, top: 46 }
  );
  assert.deepEqual(
    computeBoxPreviewPosition({ left: 1160, right: 1184, bottom: 38 }, 308, 1200, 12),
    { left: 880, top: 46 }
  );

  // Count formatting
  assert.equal(formatBoxPreviewCount(0, 0), 'Leer');
  assert.equal(formatBoxPreviewCount(1, 1), '1 Teil');
  assert.equal(formatBoxPreviewCount(5, 5), '5 Teile');
  assert.equal(formatBoxPreviewCount(1, 2), '2 Teile · 1 Gruppe');
  assert.equal(formatBoxPreviewCount(3, 8), '8 Teile · 3 Gruppen');
});

test('PathEditorModal hints have no stray comment markers and HelpModal FAQ lists all online sources', () => {
  const pathEditorSrc = readFileSync(resolve('src/ui/PathEditorModal.ts'), 'utf8');
  const hintsMatch = pathEditorSrc.match(/const FEATURE_HINTS[\s\S]*?};/);
  assert.ok(hintsMatch, 'expected FEATURE_HINTS in PathEditorModal.ts');
  assert.equal(hintsMatch[0].includes('/*'), false, 'FEATURE_HINTS must not contain literal /* markers');

  const faq = HELP_SECTIONS.find((s) => s.id === 'faq');
  assert.ok(faq, 'expected faq section in HELP_SECTIONS');
  const faqText = faq.blocks.flatMap((b) => b.paragraphs ?? []).join(' ');
  for (const token of ['Wikimedia Commons', 'SMK', 'NASA', 'Pexels', 'Pixabay', 'SAM']) {
    assert.ok(faqText.includes(token), `FAQ must mention "${token}"`);
  }
});

test('SceneCache.updateIfNeeded invalidates when display flags or lifted group identity change', () => {
  const cache = new SceneCache();
  const gl = {
    FRAMEBUFFER: 0x8d40,
    bindFramebuffer: () => {},
    viewport: () => {},
  } as unknown as WebGL2RenderingContext;
  const vm = new Matrix2D();
  let drawCount = 0;
  const drawFn = () => { drawCount++; };

  cache.updateIfNeeded(gl, 800, 600, vm, true, false, true, true, true, 101, 0, drawFn);
  assert.equal(drawCount, 1);

  // Identical key -> cache hit
  cache.updateIfNeeded(gl, 800, 600, vm, true, false, true, true, true, 101, 0, drawFn);
  assert.equal(drawCount, 1);

  // contactShadows changed -> redraw
  cache.updateIfNeeded(gl, 800, 600, vm, true, false, false, true, true, 101, 0, drawFn);
  assert.equal(drawCount, 2);

  // cutEdgeThickness changed -> redraw
  cache.updateIfNeeded(gl, 800, 600, vm, true, false, false, false, true, 101, 0, drawFn);
  assert.equal(drawCount, 3);

  // showBoxBackground changed -> redraw
  cache.updateIfNeeded(gl, 800, 600, vm, true, false, false, false, false, 101, 0, drawFn);
  assert.equal(drawCount, 4);

  // liftedIdentityHash changed (different lifted group with same count) -> redraw
  cache.updateIfNeeded(gl, 800, 600, vm, true, false, false, false, false, 202, 0, drawFn);
  assert.equal(drawCount, 5);

  // liftedBoxIndex changed -> redraw
  cache.updateIfNeeded(gl, 800, 600, vm, true, false, false, false, false, 202, 3, drawFn);
  assert.equal(drawCount, 6);
});

test('PrimitiveRenderer uses half-resolution soft shadow FBOs', () => {
  assert.equal(SHADOW_BUFFER_SCALE, 0.5);
  const texSizes: [number, number][] = [];
  const gl = {
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    TEXTURE_2D: 0x0de1,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    MAX_SAMPLES: 0x8d57,
    DEPTH_TEST: 0x0b71,
    BLEND: 0x0be2,
    COLOR_BUFFER_BIT: 0x4000,
    getParameter: () => 0,
    createTexture: () => ({}),
    createFramebuffer: () => ({}),
    bindTexture: () => {},
    texImage2D: (_t: number, _l: number, _i: number, w: number, h: number) => {
      texSizes.push([w, h]);
    },
    texParameteri: () => {},
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    deleteFramebuffer: () => {},
    deleteTexture: () => {},
    deleteRenderbuffer: () => {},
    viewport: () => {},
    disable: () => {},
    clearColor: () => {},
    clear: () => {},
    useProgram: () => {},
    uniform4f: () => {},
  } as unknown as WebGL2RenderingContext;

  const pr = PrimitiveRenderer as unknown as { _gl: unknown; _colorProgram: unknown; _colorColorLoc: unknown };
  const origGl = pr._gl;
  const origProg = pr._colorProgram;
  const origLoc = pr._colorColorLoc;
  try {
    pr._gl = gl;
    pr._colorProgram = {};
    pr._colorColorLoc = {};
    const ok = PrimitiveRenderer.beginSoftShadowPass(gl, 1201, 801);
    assert.equal(ok, true);
    assert.deepEqual(texSizes, [[601, 401], [601, 401]]);
  } finally {
    pr._gl = origGl;
    pr._colorProgram = origProg;
    pr._colorColorLoc = origLoc;
  }
});
