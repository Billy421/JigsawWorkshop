import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  BACKGROUND_PRESETS,
  computeImageColorStats,
  getBackgroundPreset,
  getBackgroundPresetDescription,
  getBackgroundPresetLabel,
  isValidBackgroundPresetId,
  recommendBackgroundPreset,
} from '../src/core/Background';
import { Bounds } from '../src/core/Bounds';
import {
  COMPLETION_TOTAL_MS,
  CompletionCelebration,
  evaluateCompletionTimeline,
} from '../src/core/CompletionCelebration';
import {
  PUZZLE_SHAPES,
  computeCropSourceRect,
  computeMaxPieceSliderValue,
  computePuzzleGrid,
  getPuzzleShapeName,
} from '../src/core/PuzzleShapes';
import { WHIMSY_THEMES, getWhimsyThemeName } from '../src/core/WhimsyShapes';
import {
  de,
  detectBrowserLocale,
  en,
  getLocale,
  getUrlLocale,
  normalizeLocale,
  onLocaleChange,
  resolveInitialLocale,
  setLocale,
  t,
} from '../src/i18n';
import { Jigsaw } from '../src/core/Jigsaw';
import { Settings } from '../src/core/Settings';
import { Sound } from '../src/core/Sound';
import { hasUrlOption } from '../src/core/UrlOptions';
import {
  computeWheelZoomScale,
  normalizeWheelPixels,
  WheelRotationAccumulator,
} from '../src/core/WheelInput';
import {
  buildBoxPreviewHints,
  computeBoxPreviewPosition,
  computeBoxPreviewViewport,
  formatBoxPreviewCount,
} from '../src/ui/BoxPreviewPopover';
import { buildDropTargetCursorCss, buildDropTargetCursorSvg } from '../src/ui/DropTargetCursor';
import { HELP_SECTIONS, HELP_SECTIONS_BY_LOCALE } from '../src/ui/HelpModal';
import { AppDialog, AppDialogElementLike, AppDialogElements, AppDialogInputLike } from '../src/ui/AppDialog';
import { computeAnchoredPopoverPosition } from '../src/ui/PopoverPosition';
import {
  clampReferencePanelRect,
  computeInitialReferencePanelRect,
  computeReferenceDrawRect,
  computeReferenceImageTransform,
  computeResizedReferencePanelRect,
  getReferenceImageDimensions,
  shouldLoadFullReferenceImage,
} from '../src/ui/ReferenceImagePanel';
import { Box } from '../src/core/Box';
import { Tile } from '../src/core/Tile';
import { BackgroundRenderer } from '../src/gl/BackgroundRenderer';
import { SceneCache } from '../src/gl/SceneCache';
import { PrimitiveRenderer, SHADOW_BUFFER_SCALE } from '../src/gl/PrimitiveRenderer';
import { JigsawRenderer } from '../src/gl/JigsawRenderer';
import { RenderContext } from '../src/gl/RenderContext';
import { Matrix2D, rgba } from '../src/core/types';
import {
  ViewBookmark,
  ViewHistory,
  applyViewBookmark,
  areViewBookmarksNearlyEqual,
  captureViewBookmark,
  computeBoundsViewBookmark,
  interpolateViewBookmark,
} from '../src/core/ViewHistory';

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

type FakeAudioContextState = 'running' | 'suspended' | 'interrupted' | 'closed';

function createFakeAudioContext(initialState: FakeAudioContextState = 'running') {
  const peakGains: number[] = [];
  const startTimes: number[] = [];
  let oscStarts = 0;
  let noiseStarts = 0;
  let resumeCalls = 0;
  let closeCalls = 0;
  const oscTypes: string[] = [];
  let resolveResume: (() => void) | null = null;
  let rejectResume: ((err?: unknown) => void) | null = null;
  const listeners = new Map<string, Set<() => void>>();

  const makeAudioParam = (trackPeak = false) => ({
    setValueAtTime: (v: number) => {
      if (trackPeak && v > 0.001) peakGains.push(v);
    },
    linearRampToValueAtTime: (v: number) => {
      if (trackPeak && v > 0.001) peakGains.push(v);
    },
    exponentialRampToValueAtTime: () => {},
  });

  const emitStateChange = () => {
    const set = listeners.get('statechange');
    if (set) {
      for (const fn of set) fn();
    }
  };

  const ctx = {
    state: initialState as string,
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    addEventListener: (event: string, listener: () => void) => {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
    },
    removeEventListener: (event: string, listener: () => void) => {
      listeners.get(event)?.delete(listener);
    },
    resume: () => {
      resumeCalls++;
      return new Promise<void>((resolve, reject) => {
        resolveResume = () => {
          ctx.state = 'running';
          emitStateChange();
          resolve();
        };
        rejectResume = (err?: unknown) => {
          reject(err ?? new Error('resume failed'));
        };
      });
    },
    close: () => {
      closeCalls++;
      ctx.state = 'closed';
      emitStateChange();
      return Promise.resolve();
    },
    createBuffer: (_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => ({
      buffer: null as unknown,
      connect: () => {},
      start: (when?: number) => {
        noiseStarts++;
        startTimes.push(when ?? ctx.currentTime);
      },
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
        start: (when?: number) => {
          oscStarts++;
          oscTypes.push(osc.type);
          startTimes.push(when ?? ctx.currentTime);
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
    get startTimes() { return startTimes; },
    get oscStarts() { return oscStarts; },
    get oscTypes() { return oscTypes; },
    get noiseStarts() { return noiseStarts; },
    get resumeCalls() { return resumeCalls; },
    get closeCalls() { return closeCalls; },
    resolveResume: () => resolveResume?.(),
    rejectResume: (err?: unknown) => rejectResume?.(err),
    emitStateChange,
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

interface SoundTestInternals {
  _ctx: unknown;
  _trackedCtx: unknown;
  _noiseBuffer: unknown;
  _noiseBufferCtx: unknown;
  _silentBuffer: unknown;
  _silentBufferCtx: unknown;
  _listenersAttached: boolean;
  _contextStale: boolean;
  _needsWakeCheck: boolean;
  _lastRunningWallMs: number;
  _lastRunningAudioTime: number;
  _lastRecoveryStartWallMs: number;
  _lastRecoveryCompleteWallMs: number;
  _lastRecreateWallMs: number;
  _lastAudioActivityWallMs: number;
  _lastPrimeWallMs: number;
  _lastGestureWallMs: number;
  _pendingResume: unknown;
  _livenessTimer: ReturnType<typeof setTimeout> | null;
  _now: () => number;
  _resumeTimeoutMs: number;
  _livenessProbeDelayMs: number;
  onDeviceChange: () => void;
  onWakeEvent: () => void;
}

function withSoundTestHarness(run: (si: SoundTestInternals, setFakeWindow: (ctor: unknown) => void) => void | Promise<void>) {
  const s = Settings.instance;
  const origVol = s.clickVolume;
  const origMuted = s.clickMuted;
  const si = Sound as unknown as SoundTestInternals;
  const snap = {
    _ctx: si._ctx,
    _trackedCtx: si._trackedCtx,
    _noiseBuffer: si._noiseBuffer,
    _noiseBufferCtx: si._noiseBufferCtx,
    _silentBuffer: si._silentBuffer,
    _silentBufferCtx: si._silentBufferCtx,
    _listenersAttached: si._listenersAttached,
    _contextStale: si._contextStale,
    _needsWakeCheck: si._needsWakeCheck,
    _lastRunningWallMs: si._lastRunningWallMs,
    _lastRunningAudioTime: si._lastRunningAudioTime,
    _lastRecoveryStartWallMs: si._lastRecoveryStartWallMs,
    _lastRecoveryCompleteWallMs: si._lastRecoveryCompleteWallMs,
    _lastRecreateWallMs: si._lastRecreateWallMs,
    _lastAudioActivityWallMs: si._lastAudioActivityWallMs,
    _lastPrimeWallMs: si._lastPrimeWallMs,
    _lastGestureWallMs: si._lastGestureWallMs,
    _pendingResume: si._pendingResume,
    _livenessTimer: si._livenessTimer,
    _now: si._now,
    _resumeTimeoutMs: si._resumeTimeoutMs,
    _livenessProbeDelayMs: si._livenessProbeDelayMs,
  };
  const g = globalThis as unknown as { window?: unknown };
  const hadWindow = 'window' in g;
  const origWindow = g.window;

  const resetTracking = () => {
    if (si._livenessTimer !== null) {
      clearTimeout(si._livenessTimer);
      si._livenessTimer = null;
    }
    si._trackedCtx = null;
    si._noiseBuffer = null;
    si._noiseBufferCtx = null;
    si._silentBuffer = null;
    si._silentBufferCtx = null;
    si._contextStale = false;
    si._needsWakeCheck = false;
    si._lastRunningWallMs = 0;
    si._lastRunningAudioTime = 0;
    si._lastRecoveryStartWallMs = 0;
    si._lastRecoveryCompleteWallMs = 0;
    si._lastRecreateWallMs = 0;
    si._lastAudioActivityWallMs = 0;
    si._lastPrimeWallMs = 0;
    si._lastGestureWallMs = 0;
    si._pendingResume = null;
  };

  resetTracking();
  s.clickVolume = 0.5;
  s.clickMuted = false;

  const setFakeWindow = (ctor: unknown) => {
    g.window = {
      AudioContext: ctor,
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };
  };

  const restore = () => {
    if (si._livenessTimer !== null) {
      clearTimeout(si._livenessTimer);
      si._livenessTimer = null;
    }
    Object.assign(si, snap);
    if (hadWindow) {
      g.window = origWindow;
    } else {
      delete g.window;
    }
    s.clickVolume = origVol;
    s.clickMuted = origMuted;
  };

  try {
    const result = run(si, setFakeWindow);
    if (result && typeof (result as Promise<void>).finally === 'function') {
      return result.finally(restore);
    }
    restore();
  } catch (err) {
    restore();
    throw err;
  }
}

test('Sound recovers from interrupted AudioContext and schedules post-recovery lead-in', async () => {
  await withSoundTestHarness(async (si) => {
    let nowMs = 10_000;
    si._now = () => nowMs;

    const fake = createFakeAudioContext('interrupted');
    si._ctx = fake.ctx;

    Sound.click();
    assert.equal(fake.resumeCalls, 1);
    assert.equal(fake.oscStarts, 0);

    fake.resolveResume();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(fake.noiseStarts, 1);
    assert.equal(fake.oscStarts, 2);
    assert.ok(fake.startTimes[0] > fake.ctx.currentTime, 'expected post-recovery lead-in delay');
  });
});

test('Sound recreates a closed AudioContext on Sound.click()', () => {
  withSoundTestHarness((si, setFakeWindow) => {
    let nowMs = 10_000;
    si._now = () => nowMs;

    const fresh = createFakeAudioContext('running');
    setFakeWindow(function () { return fresh.ctx; });

    const closed = createFakeAudioContext('closed');
    si._ctx = closed.ctx;

    Sound.click();
    assert.equal(closed.closeCalls, 1);
    assert.equal(si._ctx, fresh.ctx);
    assert.equal(fresh.noiseStarts, 1);
    assert.equal(fresh.oscStarts, 2);
    assert.ok(fresh.startTimes[0] > 0, 'expected lead-in after recreation');
  });
});

test('Sound detects standby clock drift on a running context and recreates it', () => {
  withSoundTestHarness((si, setFakeWindow) => {
    let nowMs = 10_000;
    si._now = () => nowMs;

    const fresh = createFakeAudioContext('running');
    setFakeWindow(function () { return fresh.ctx; });

    const stale = createFakeAudioContext('running');
    stale.ctx.currentTime = 1.0;
    si._ctx = stale.ctx;

    // First click establishes running baseline
    Sound.click();
    assert.equal(stale.oscStarts, 2);
    assert.equal(stale.closeCalls, 0);

    // Simulate 10 seconds of wall clock passing while audio clock only advanced 0.1s (standby)
    nowMs += 10_000;
    stale.ctx.currentTime = 1.1;

    Sound.click();
    assert.equal(stale.closeCalls, 1);
    assert.equal(si._ctx, fresh.ctx);
    assert.equal(fresh.noiseStarts, 1);
    assert.equal(fresh.oscStarts, 2);
  });
});

test('Sound detects a frozen running AudioContext and recreates it', () => {
  withSoundTestHarness((si, setFakeWindow) => {
    let nowMs = 10_000;
    si._now = () => nowMs;

    const fresh = createFakeAudioContext('running');
    setFakeWindow(function () { return fresh.ctx; });

    const frozen = createFakeAudioContext('running');
    frozen.ctx.currentTime = 5.0;
    si._ctx = frozen.ctx;

    // Establish baseline
    Sound.click();
    assert.equal(frozen.oscStarts, 2);
    assert.equal(frozen.closeCalls, 0);

    // Advance wall clock by 500ms while currentTime stays completely frozen
    nowMs += 500;
    Sound.click();
    assert.equal(frozen.closeCalls, 1);
    assert.equal(si._ctx, fresh.ctx);
    assert.equal(fresh.noiseStarts, 1);
    assert.equal(fresh.oscStarts, 2);
  });
});

test('Sound recreates AudioContext when resume() rejects or hangs past timeout', async () => {
  // Case 1: resume() rejects
  await withSoundTestHarness(async (si, setFakeWindow) => {
    let nowMs = 10_000;
    si._now = () => nowMs;

    const fresh = createFakeAudioContext('running');
    setFakeWindow(function () { return fresh.ctx; });

    const broken = createFakeAudioContext('suspended');
    si._ctx = broken.ctx;

    Sound.click();
    assert.equal(broken.resumeCalls, 1);

    broken.rejectResume(new Error('device gone'));
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(broken.closeCalls, 1);
    assert.equal(si._ctx, fresh.ctx);
    assert.equal(fresh.noiseStarts, 1);
    assert.equal(fresh.oscStarts, 2);
  });

  // Case 2: resume() hangs past _resumeTimeoutMs
  await withSoundTestHarness(async (si, setFakeWindow) => {
    let nowMs = 20_000;
    si._now = () => nowMs;
    si._resumeTimeoutMs = 25;

    const fresh = createFakeAudioContext('running');
    setFakeWindow(function () { return fresh.ctx; });

    const hung = createFakeAudioContext('suspended');
    si._ctx = hung.ctx;

    Sound.click();
    assert.equal(hung.resumeCalls, 1);

    await new Promise((resolve) => setTimeout(resolve, 60));

    assert.equal(hung.closeCalls, 1);
    assert.equal(si._ctx, fresh.ctx);
    assert.equal(fresh.noiseStarts, 1);
    assert.equal(fresh.oscStarts, 2);
  });
});

test('Sound marks context stale on devicechange or failed wake liveness probe and recreates on next unlock/click', async () => {
  // devicechange
  withSoundTestHarness((si, setFakeWindow) => {
    let nowMs = 10_000;
    si._now = () => nowMs;

    const fresh = createFakeAudioContext('running');
    setFakeWindow(function () { return fresh.ctx; });

    const old = createFakeAudioContext('running');
    si._ctx = old.ctx;
    Sound.click();
    assert.equal(old.closeCalls, 0);

    si.onDeviceChange();
    Sound.unlock();

    assert.equal(old.closeCalls, 1);
    assert.equal(si._ctx, fresh.ctx);
    assert.ok(fresh.noiseStarts >= 1, 'expected silent prime buffer on unlock after recreate');
  });

  // wake liveness probe failure
  await withSoundTestHarness(async (si, setFakeWindow) => {
    let nowMs = 10_000;
    si._now = () => nowMs;
    si._livenessProbeDelayMs = 20;

    const fresh = createFakeAudioContext('running');
    setFakeWindow(function () { return fresh.ctx; });

    const stalled = createFakeAudioContext('running');
    stalled.ctx.currentTime = 2.0;
    si._ctx = stalled.ctx;
    Sound.click();

    // Wake event triggers liveness probe; currentTime does not advance
    si.onWakeEvent();
    await new Promise((resolve) => setTimeout(resolve, 50));

    Sound.click();
    assert.equal(stalled.closeCalls, 1);
    assert.equal(si._ctx, fresh.ctx);
    assert.equal(fresh.oscStarts, 2);
  });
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

  // Structured hint rows in both German and English
  const origLocale = getLocale();
  try {
    setLocale('de', { silent: true });
    assert.deepEqual(buildBoxPreviewHints(1, true, false), [
      { trigger: 'Taste 1', action: 'Teil in Box legen' },
      { trigger: 'Rechts-/Mittelklick', action: 'Als Zielbox aktivieren' },
    ]);
    assert.deepEqual(buildBoxPreviewHints(1, false, false), [
      { trigger: 'Klick', action: 'Box anzeigen' },
      { trigger: 'Taste 1', action: 'Teil in Box legen' },
      { trigger: 'Rechts-/Mittelklick', action: 'Als Zielbox aktivieren' },
    ]);
    assert.deepEqual(buildBoxPreviewHints(1, true, true), [
      { trigger: 'Rechts-/Mittelklick / Esc', action: 'Zielbox beenden' },
    ]);
    assert.deepEqual(buildBoxPreviewHints(0, false, false), [
      { trigger: 'Klick', action: 'Freie Teile anzeigen' },
      { trigger: 'Taste 0', action: 'Aus Box lösen' },
      { trigger: 'Rechts-/Mittelklick', action: 'Teile aus Boxen lösen' },
    ]);

    setLocale('en', { silent: true });
    assert.deepEqual(buildBoxPreviewHints(1, true, false), [
      { trigger: 'Key 1', action: 'Move piece to box' },
      { trigger: 'Right-/middle-click', action: 'Set as drop target' },
    ]);
    assert.deepEqual(buildBoxPreviewHints(1, false, true), [
      { trigger: 'Click', action: 'View box' },
      { trigger: 'Right-/middle-click / Esc', action: 'Exit drop-target' },
    ]);
    assert.deepEqual(buildBoxPreviewHints(0, true, false), [
      { trigger: 'Key 0', action: 'Remove from box' },
      { trigger: 'Right-/middle-click', action: 'Remove from boxes' },
    ]);
  } finally {
    setLocale(origLocale, { silent: true });
  }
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

test('PrimitiveRenderer.dispose deletes GL resources and is idempotent', () => {
  const deleted = {
    programs: [] as unknown[],
    vaos: [] as unknown[],
    buffers: [] as unknown[],
    fbos: [] as unknown[],
    textures: [] as unknown[],
    rbos: [] as unknown[],
  };
  const gl = {
    deleteProgram: (p: unknown) => deleted.programs.push(p),
    deleteVertexArray: (v: unknown) => deleted.vaos.push(v),
    deleteBuffer: (b: unknown) => deleted.buffers.push(b),
    deleteFramebuffer: (f: unknown) => deleted.fbos.push(f),
    deleteTexture: (t: unknown) => deleted.textures.push(t),
    deleteRenderbuffer: (r: unknown) => deleted.rbos.push(r),
  } as unknown as WebGL2RenderingContext;

  const pr = PrimitiveRenderer as unknown as Record<string, unknown>;
  const keys = [
    '_gl',
    '_colorProgram', '_colorVao', '_colorVbo',
    '_textureProgram', '_textureVao', '_textureVbo',
    '_vcProgram', '_vcVao', '_vcVbo',
    '_dcProgram', '_dcVao', '_dcVbo',
    '_ceProgram',
    '_rbProgram', '_rbVao', '_rbVbo',
    '_blurProgram', '_blurQuadVao', '_blurQuadVbo',
    '_shadowFboA', '_shadowTexA', '_shadowFboB', '_shadowTexB',
    '_shadowMsaaFbo', '_shadowMsaaRb',
    '_shadowW', '_shadowH', '_shadowTargetFbo',
    '_wireframeEbo', '_wireframeEboVertCapacity',
  ];
  const saved: Record<string, unknown> = {};
  for (const k of keys) saved[k] = pr[k];

  const colorProg = { name: 'colorProg' };
  const blurProg = { name: 'blurProg' };
  const colorVao = { name: 'colorVao' };
  const colorVbo = { name: 'colorVbo' };
  const fboA = { name: 'fboA' };
  const texA = { name: 'texA' };
  const fboB = { name: 'fboB' };
  const texB = { name: 'texB' };
  const msaaFbo = { name: 'msaaFbo' };
  const msaaRb = { name: 'msaaRb' };
  const wireframeEbo = { name: 'wireframeEbo' };

  try {
    for (const k of keys) pr[k] = null;
    pr._gl = gl;
    pr._colorProgram = colorProg;
    pr._blurProgram = blurProg;
    pr._colorVao = colorVao;
    pr._colorVbo = colorVbo;
    pr._shadowFboA = fboA;
    pr._shadowTexA = texA;
    pr._shadowFboB = fboB;
    pr._shadowTexB = texB;
    pr._shadowMsaaFbo = msaaFbo;
    pr._shadowMsaaRb = msaaRb;
    pr._shadowW = 600;
    pr._shadowH = 400;
    pr._wireframeEbo = wireframeEbo;
    pr._wireframeEboVertCapacity = 3000;

    PrimitiveRenderer.dispose(gl);
    assert.deepEqual(deleted.programs, [colorProg, blurProg]);
    assert.deepEqual(deleted.vaos, [colorVao]);
    assert.deepEqual(deleted.buffers, [colorVbo, wireframeEbo]);
    assert.deepEqual(deleted.fbos, [fboA, fboB, msaaFbo]);
    assert.deepEqual(deleted.textures, [texA, texB]);
    assert.deepEqual(deleted.rbos, [msaaRb]);
    assert.equal(pr._gl, null);
    assert.equal(pr._colorProgram, null);
    assert.equal(pr._shadowW, 0);
    assert.equal(pr._shadowH, 0);
    assert.equal(pr._wireframeEbo, null);
    assert.equal(pr._wireframeEboVertCapacity, 0);

    // Second call is a no-op
    PrimitiveRenderer.dispose(gl);
    assert.equal(deleted.programs.length, 2);
    assert.equal(deleted.fbos.length, 3);
  } finally {
    for (const k of keys) pr[k] = saved[k];
  }
});

test('BackgroundRenderer.dispose deletes GL resources and is idempotent', () => {
  const deleted = {
    programs: [] as unknown[],
    vaos: [] as unknown[],
    buffers: [] as unknown[],
    textures: [] as unknown[],
  };
  const gl = {
    deleteProgram: (p: unknown) => deleted.programs.push(p),
    deleteVertexArray: (v: unknown) => deleted.vaos.push(v),
    deleteBuffer: (b: unknown) => deleted.buffers.push(b),
    deleteTexture: (t: unknown) => deleted.textures.push(t),
  } as unknown as WebGL2RenderingContext;

  const br = BackgroundRenderer as unknown as {
    _gl: unknown;
    _program: unknown;
    _vao: unknown;
    _vbo: unknown;
    _dummyWhiteTex: unknown;
    _textures: Map<string, unknown>;
  };
  const savedGl = br._gl;
  const savedProgram = br._program;
  const savedVao = br._vao;
  const savedVbo = br._vbo;
  const savedDummy = br._dummyWhiteTex;
  const savedTextures = new Map(br._textures);

  const prog = { name: 'bgProg' };
  const vao = { name: 'bgVao' };
  const vbo = { name: 'bgVbo' };
  const dummy = { name: 'dummyTex' };
  const presetTex = { name: 'feltTex' };

  try {
    br._gl = gl;
    br._program = prog;
    br._vao = vao;
    br._vbo = vbo;
    br._dummyWhiteTex = dummy;
    br._textures.clear();
    br._textures.set('felt-green', presetTex);

    BackgroundRenderer.dispose(gl);
    assert.deepEqual(deleted.programs, [prog]);
    assert.deepEqual(deleted.vaos, [vao]);
    assert.deepEqual(deleted.buffers, [vbo]);
    assert.deepEqual(deleted.textures, [dummy, presetTex]);
    assert.equal(br._gl, null);
    assert.equal(br._program, null);
    assert.equal(br._textures.size, 0);

    // Second call is a no-op
    BackgroundRenderer.dispose(gl);
    assert.equal(deleted.textures.length, 2);
  } finally {
    br._gl = savedGl;
    br._program = savedProgram;
    br._vao = savedVao;
    br._vbo = savedVbo;
    br._dummyWhiteTex = savedDummy;
    br._textures.clear();
    for (const [k, v] of savedTextures) br._textures.set(k, v);
  }
});

test('Box.disposeContext and Tile.disposeContext delete cached GL resources cleanly', () => {
  const deletedTextures: unknown[] = [];
  const deletedPrograms: unknown[] = [];
  const gl = {
    deleteTexture: (t: unknown) => deletedTextures.push(t),
    deleteProgram: (p: unknown) => deletedPrograms.push(p),
  } as unknown as WebGL2RenderingContext;

  const boxStatic = Box as unknown as { _numbersGl: unknown; _numbersTexture: unknown };
  const tileStatic = Tile as unknown as { _texGl: unknown; _texProgram: unknown };
  const savedBoxGl = boxStatic._numbersGl;
  const savedBoxTex = boxStatic._numbersTexture;
  const savedTileGl = tileStatic._texGl;
  const savedTileProg = tileStatic._texProgram;

  const numTex = { name: 'numbersTex' };
  const texProg = { name: 'tileTexProg' };

  try {
    boxStatic._numbersGl = gl;
    boxStatic._numbersTexture = numTex;
    tileStatic._texGl = gl;
    tileStatic._texProgram = texProg;

    Box.disposeContext(gl);
    Tile.disposeContext(gl);
    assert.deepEqual(deletedTextures, [numTex]);
    assert.deepEqual(deletedPrograms, [texProg]);
    assert.equal(boxStatic._numbersGl, null);
    assert.equal(boxStatic._numbersTexture, null);
    assert.equal(tileStatic._texGl, null);
    assert.equal(tileStatic._texProgram, null);

    // Idempotent
    Box.disposeContext(gl);
    Tile.disposeContext(gl);
    assert.equal(deletedTextures.length, 1);
    assert.equal(deletedPrograms.length, 1);
  } finally {
    boxStatic._numbersGl = savedBoxGl;
    boxStatic._numbersTexture = savedBoxTex;
    tileStatic._texGl = savedTileGl;
    tileStatic._texProgram = savedTileProg;
  }
});

test('SceneCache.ensure caches GL limits, skips getParameter on fast path, and updateIfNeeded passes targetFbo', () => {
  const cache = new SceneCache();
  let getParamCalls = 0;
  const fboA = { name: 'resolveFbo' };
  const fboB = { name: 'msaaFbo' };
  let fboCount = 0;
  const gl = {
    MAX_RENDERBUFFER_SIZE: 0x84e8,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_SAMPLES: 0x8d57,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    RENDERBUFFER: 0x8d41,
    COLOR_ATTACHMENT0: 0x8ce0,
    DEPTH_ATTACHMENT: 0x8d00,
    DEPTH_COMPONENT24: 0x81a6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    TEXTURE_2D: 0x0de1,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_BUFFER_BIT: 0x4000,
    getParameter: (p: number) => {
      getParamCalls++;
      if (p === 0x8d57) return 4;
      return 4096;
    },
    createFramebuffer: () => (fboCount++ === 0 ? fboA : fboB),
    createTexture: () => ({}),
    createRenderbuffer: () => ({}),
    bindTexture: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    bindRenderbuffer: () => {},
    renderbufferStorageMultisample: () => {},
    renderbufferStorage: () => {},
    framebufferRenderbuffer: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    deleteFramebuffer: () => {},
    deleteTexture: () => {},
    deleteRenderbuffer: () => {},
    blitFramebuffer: () => {},
    viewport: () => {},
  } as unknown as WebGL2RenderingContext;

  assert.equal(cache.ensure(gl, 800, 600), true);
  assert.equal(getParamCalls, 3);

  // Same-size fast path must NOT call getParameter again
  assert.equal(cache.ensure(gl, 800, 600), true);
  assert.equal(getParamCalls, 3);

  // Resize reuses cached GL limits without calling getParameter again
  fboCount = 0;
  assert.equal(cache.ensure(gl, 1024, 768), true);
  assert.equal(getParamCalls, 3);

  let receivedTargetFbo: WebGLFramebuffer | null | undefined;
  cache.updateIfNeeded(gl, 1024, 768, new Matrix2D(), true, false, true, true, true, 1, 0, (targetFbo) => {
    receivedTargetFbo = targetFbo;
  });
  assert.equal(receivedTargetFbo, fboB);
});

test('PrimitiveRenderer.beginSoftShadowPass skips FRAMEBUFFER_BINDING query when targetFbo is explicit', () => {
  const customFbo = { name: 'customTargetFbo' } as unknown as WebGLFramebuffer;
  const boundFbos: (WebGLFramebuffer | null)[] = [];
  let bindingQueries = 0;
  const gl = {
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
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
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLES: 0x0004,
    getParameter: (p: number) => {
      if (p === 0x8ca6) bindingQueries++;
      return 0;
    },
    createTexture: () => ({}),
    createFramebuffer: () => ({}),
    bindTexture: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    bindFramebuffer: (_t: number, fbo: WebGLFramebuffer | null) => {
      boundFbos.push(fbo);
    },
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    deleteFramebuffer: () => {},
    deleteTexture: () => {},
    deleteRenderbuffer: () => {},
    viewport: () => {},
    disable: () => {},
    enable: () => {},
    blendFuncSeparate: () => {},
    clearColor: () => {},
    clear: () => {},
    useProgram: () => {},
    bindVertexArray: () => {},
    activeTexture: () => {},
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform4f: () => {},
    drawArrays: () => {},
  } as unknown as WebGL2RenderingContext;

  const pr = PrimitiveRenderer as unknown as Record<string, unknown>;
  const keys = [
    '_gl', '_colorProgram', '_colorColorLoc', '_blurProgram', '_blurTexLoc', '_blurDirLoc',
    '_blurTexelLoc', '_blurRadiusLoc', '_blurColorLoc', '_blurQuadVao',
    '_shadowFboA', '_shadowTexA', '_shadowFboB', '_shadowTexB',
    '_shadowMsaaFbo', '_shadowMsaaRb', '_shadowW', '_shadowH', '_shadowTargetFbo',
  ];
  const saved: Record<string, unknown> = {};
  for (const k of keys) saved[k] = pr[k];

  try {
    for (const k of keys) pr[k] = null;
    pr._gl = gl;
    pr._colorProgram = {};
    pr._colorColorLoc = {};
    pr._blurProgram = {};
    pr._blurQuadVao = {};
    pr._shadowW = 0;
    pr._shadowH = 0;

    // Explicit non-null targetFbo
    assert.equal(PrimitiveRenderer.beginSoftShadowPass(gl, 400, 300, customFbo), true);
    assert.equal(bindingQueries, 0);
    PrimitiveRenderer.endSoftShadowPass(gl, 400, 300, 4, rgba(0, 0, 0, 100));
    assert.equal(boundFbos.at(-1), customFbo);

    // Explicit null targetFbo
    boundFbos.length = 0;
    assert.equal(PrimitiveRenderer.beginSoftShadowPass(gl, 400, 300, null), true);
    assert.equal(bindingQueries, 0);
    PrimitiveRenderer.endSoftShadowPass(gl, 400, 300, 4, rgba(0, 0, 0, 100));
    assert.equal(boundFbos.at(-1), null);
  } finally {
    for (const k of keys) pr[k] = saved[k];
  }
});

test('Settings liftedShadows defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.liftedShadows;
  try {
    assert.equal(s.liftedShadows, true);
    s.liftedShadows = false;
    assert.equal(s.liftedShadows, false);
    s.liftedShadows = true;
    assert.equal(s.liftedShadows, true);
  } finally {
    s.liftedShadows = orig;
  }
});

test('JigsawRenderer skips lifted shadow drawing when Settings.liftedShadows is false', () => {
  const s = Settings.instance;
  const origLiftedShadows = s.liftedShadows;
  const origBeginSoftShadowPass = PrimitiveRenderer.beginSoftShadowPass;

  let softShadowCalls = 0;
  let fallbackShadowCalls = 0;

  const fakeGroup = {
    tiles: [] as Tile[],
    drawShadow: () => {
      fallbackShadowCalls++;
    },
  };
  const liftedGroups = new Set([fakeGroup]);
  const fakeJigsaw = { width: 100, height: 100 };
  const renderer = new JigsawRenderer(fakeJigsaw as never) as unknown as {
    drawLiftedShadows: (context: RenderContext, groups: ReadonlySet<unknown>, liftFactor?: number) => void;
  };
  const fakeContext = {
    gl: {},
    view: [1, 0, 0, 0, 0, 1],
    viewportWidth: 800,
    viewportHeight: 600,
    isVisible: () => true,
  } as unknown as RenderContext;

  try {
    PrimitiveRenderer.beginSoftShadowPass = () => {
      softShadowCalls++;
      return false;
    };

    s.liftedShadows = false;
    renderer.drawLiftedShadows(fakeContext, liftedGroups, 1);
    assert.equal(softShadowCalls, 0);
    assert.equal(fallbackShadowCalls, 0);

    s.liftedShadows = true;
    renderer.drawLiftedShadows(fakeContext, liftedGroups, 1);
    assert.equal(softShadowCalls, 1);
    assert.equal(fallbackShadowCalls, 1);
  } finally {
    s.liftedShadows = origLiftedShadows;
    PrimitiveRenderer.beginSoftShadowPass = origBeginSoftShadowPass;
  }
});

test('Sound.complete plays material-specific chords, respects mute/volume, and resumes suspended context', async () => {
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
    s.clickVolume = 0.5;
    s.clickMuted = true;
    const fake = createFakeAudioContext('running');
    soundInternals._ctx = fake.ctx;
    soundInternals._noiseBuffer = null;
    soundInternals._noiseBufferCtx = null;

    // Muted -> silent
    Sound.complete(undefined, 'cardboard');
    Sound.complete(undefined, 'wood');
    assert.equal(fake.oscStarts, 0);

    // Zero volume -> silent
    s.clickMuted = false;
    s.clickVolume = 0;
    Sound.complete(undefined, 'cardboard');
    assert.equal(fake.oscStarts, 0);

    // Cardboard: 1 root + 4 notes * (fundamental + overtone) = 9 sine oscillators
    s.clickVolume = 0.5;
    Sound.complete(undefined, 'cardboard');
    assert.equal(fake.oscStarts, 9);
    assert.equal(fake.oscTypes.filter((t) => t !== 'sine').length, 0);

    // Wood: 4 notes * (triangle fundamental + sine mallet overtone) = 8 oscillators
    const beforeWood = fake.oscStarts;
    Sound.complete(undefined, 'wood');
    assert.equal(fake.oscStarts - beforeWood, 8);
    assert.ok(fake.oscTypes.slice(beforeWood).includes('triangle'));
    assert.ok(fake.oscTypes.slice(beforeWood).includes('sine'));

    // Suspended context -> resumes before playing
    const suspendedFake = createFakeAudioContext('suspended');
    soundInternals._ctx = suspendedFake.ctx;
    Sound.complete(0.4, 'cardboard');
    assert.equal(suspendedFake.resumeCalls, 1);
    assert.equal(suspendedFake.oscStarts, 0);
    suspendedFake.resolveResume();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(suspendedFake.oscStarts, 9);
  } finally {
    soundInternals._ctx = origCtx;
    soundInternals._noiseBuffer = origNoiseBuf;
    soundInternals._noiseBufferCtx = origNoiseBufCtx;
    s.clickVolume = origVol;
    s.clickMuted = origMuted;
  }
});

test('CompletionCelebration timeline evaluates phases accurately and honors reducedMotion', () => {
  const s0 = evaluateCompletionTimeline(0);
  assert.equal(s0.cameraT, 0);
  assert.equal(s0.cutLineOpacity, 1);
  assert.equal(s0.sweepIntensity, 0);
  assert.equal(s0.done, false);

  const sMidCam = evaluateCompletionTimeline(425);
  assert.ok(sMidCam.cameraT > 0.4 && sMidCam.cameraT < 0.6);
  assert.equal(sMidCam.cutLineOpacity, 1);

  const sSweep1 = evaluateCompletionTimeline(1180);
  assert.equal(sSweep1.cameraT, 1);
  assert.equal(sSweep1.cutLineOpacity, 0);
  assert.ok(sSweep1.sweepIntensity > 0.3);
  assert.ok(sSweep1.sweepProgress > 0.4 && sSweep1.sweepProgress < 0.6);

  const sSweep2 = evaluateCompletionTimeline(2200);
  assert.equal(sSweep2.cutLineOpacity, 0);
  assert.ok(sSweep2.sweepIntensity > 0.12 && sSweep2.sweepIntensity <= 0.17);

  const sFadeIn = evaluateCompletionTimeline(3000);
  assert.ok(sFadeIn.cutLineOpacity > 0.4 && sFadeIn.cutLineOpacity < 0.6);
  assert.equal(sFadeIn.sweepIntensity, 0);
  assert.equal(sFadeIn.done, false);

  const sDone = evaluateCompletionTimeline(COMPLETION_TOTAL_MS);
  assert.equal(sDone.cameraT, 1);
  assert.equal(sDone.cutLineOpacity, 1);
  assert.equal(sDone.sweepIntensity, 0);
  assert.equal(sDone.done, true);

  const sReduced = evaluateCompletionTimeline(100, true);
  assert.deepEqual(sReduced, {
    cameraT: 1,
    cutLineOpacity: 1,
    sweepProgress: 0,
    sweepIntensity: 0,
    done: true,
  });
});

test('CompletionCelebration smoothly uprights a rotated single completed group and centers camera', () => {
  const fakeCanvas = { width: 400, height: 200 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('celebrate-test.jpg', fakeCanvas, 2, 1, true, false, false);
  assert.equal(jigsaw.getSingleCompletedGroup(), null);

  // Merge the two groups into one completed group
  const groups = [...jigsaw.tileGroups];
  assert.equal(groups.length, 2);
  const [g0, g1] = groups;
  const g0Pos = g0.tiles[0].matrix;
  const g1Pos = g1.tiles[0].matrix;
  g1.move(g0Pos.dx + jigsaw.width - g1Pos.dx, g0Pos.dy - g1Pos.dy);
  assert.equal(g1.checkMatch(jigsaw, false), true);
  assert.equal(jigsaw.getTileGroupsLeft(), 1);

  const completed = jigsaw.getSingleCompletedGroup();
  assert.ok(completed !== null);

  // Rotate the completed group by 45 degrees around its center
  const boundsBefore = completed.calculateBounds()!;
  completed.rotate(
    (boundsBefore.xMin + boundsBefore.xMax) * 0.5,
    (boundsBefore.yMin + boundsBefore.yMax) * 0.5,
    45
  );
  const startMat = completed.getPuzzleMatrix();
  assert.ok(Math.abs(Math.atan2(startMat.m12, startMat.m11)) > 0.7);

  const viewMatrix = new Matrix2D(0.5, 0, 0, 0.5, 10, 20);
  const celebration = CompletionCelebration.create(jigsaw, completed, viewMatrix, 800, 600, 1000, false);
  assert.ok(celebration !== null);

  // Intermediate frame rotates partway and is active
  const mid = celebration.update(1425, viewMatrix, 800, 600);
  assert.equal(mid.active, true);
  assert.equal(mid.finishedNow, false);
  assert.equal(celebration.didMutatePuzzle, true);
  const midAngle = Math.abs(Math.atan2(completed.getPuzzleMatrix().m12, completed.getPuzzleMatrix().m11));
  assert.ok(midAngle > 0.1 && midAngle < 0.7, `expected intermediate angle, got ${midAngle}`);

  // Final frame uprights to ~0 deg and centers the camera on the upright bounds
  const fin = celebration.update(1000 + COMPLETION_TOTAL_MS, viewMatrix, 800, 600);
  assert.equal(fin.active, false);
  assert.equal(fin.finishedNow, true);
  assert.equal(fin.cutLineOpacity, 1);
  assert.equal(fin.sweep, null);

  const finalAngle = Math.abs(Math.atan2(completed.getPuzzleMatrix().m12, completed.getPuzzleMatrix().m11));
  assert.ok(finalAngle < 1e-4, `expected upright angle ~0, got ${finalAngle}`);

  const uprightBounds = completed.calculateBounds()!;
  const worldCenter = {
    x: (uprightBounds.xMin + uprightBounds.xMax) * 0.5,
    y: (uprightBounds.yMin + uprightBounds.yMax) * 0.5,
  };
  const screenCenter = viewMatrix.transformPoint(worldCenter);
  assert.ok(Math.abs(screenCenter.x - 400) < 1e-3, `expected screenCenter.x ~400, got ${screenCenter.x}`);
  assert.ok(Math.abs(screenCenter.y - 300) < 1e-3, `expected screenCenter.y ~300, got ${screenCenter.y}`);
});

test('style.css references only CSS custom properties declared in :root', () => {
  const css = readFileSync(resolve('src/style.css'), 'utf8');
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  assert.ok(rootMatch, 'expected :root block in src/style.css');
  const declared = new Set<string>();
  for (const m of rootMatch[1].matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
    declared.add(m[1]);
  }
  const missing = new Set<string>();
  for (const m of css.matchAll(/var\((--[a-zA-Z0-9_-]+)\)/g)) {
    if (!declared.has(m[1])) missing.add(m[1]);
  }
  assert.deepEqual([...missing], [], `undefined CSS variables in src/style.css: ${[...missing].join(', ')}`);
});

test('Settings showBoxBackground defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.showBoxBackground;
  try {
    assert.equal(s.showBoxBackground, true);
    s.showBoxBackground = false;
    assert.equal(s.showBoxBackground, false);
    s.showBoxBackground = true;
    assert.equal(s.showBoxBackground, true);
  } finally {
    s.showBoxBackground = orig;
  }
});

test('Settings showBoxNames defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.showBoxNames;
  try {
    assert.equal(s.showBoxNames, true);
    s.showBoxNames = false;
    assert.equal(s.showBoxNames, false);
    s.showBoxNames = true;
    assert.equal(s.showBoxNames, true);
  } finally {
    s.showBoxNames = orig;
  }
});

test('computeAnchoredPopoverPosition aligns right edge and clamps within viewport', () => {
  // Normal right-aligned position in wide viewport
  assert.deepEqual(
    computeAnchoredPopoverPosition({ left: 900, right: 1000, bottom: 40 }, 348, 1280, 12, 6),
    { left: 652, top: 46 }
  );

  // Wrapped toolbar button near left edge clamps to left margin instead of going negative
  assert.deepEqual(
    computeAnchoredPopoverPosition({ left: 10, right: 110, bottom: 82 }, 348, 1024, 12, 6),
    { left: 12, top: 88 }
  );

  // Anchor beyond right edge clamps to right margin
  assert.deepEqual(
    computeAnchoredPopoverPosition({ left: 990, right: 1050, bottom: 40 }, 348, 1024, 12, 6),
    { left: 664, top: 46 }
  );

  // Viewport narrower than popover stays anchored at left margin
  assert.deepEqual(
    computeAnchoredPopoverPosition({ left: 20, right: 120, bottom: 40 }, 348, 320, 12, 6),
    { left: 12, top: 46 }
  );
});

test('ReferenceImagePanel geometry helpers compute aspect-aware rect, clamp bounds, and bound pan', () => {
  // Landscape image docks in bottom-right corner within margins
  const land = computeInitialReferencePanelRect(1600, 1000, 1280, 720, 16, 32);
  assert.equal(land.x + land.width, 1280 - 16);
  assert.equal(land.y + land.height, 720 - 16);
  assert.ok(land.width >= 200 && land.width <= 340);
  assert.ok(land.height >= 160 && land.height <= 320);

  // Portrait image fits taller aspect ratio
  const port = computeInitialReferencePanelRect(800, 1600, 1280, 720, 16, 32);
  assert.equal(port.x + port.width, 1280 - 16);
  assert.equal(port.y + port.height, 720 - 16);
  assert.ok(port.height > land.height);

  // Clamping keeps dragged/oversized panel inside container
  const clamped = clampReferencePanelRect({ x: -100, y: 900, width: 1200, height: 800 }, 640, 480, 12);
  assert.equal(clamped.x, 12);
  assert.equal(clamped.y + clamped.height, 480 - 12);
  assert.ok(clamped.width <= 640 - 24);
  assert.ok(clamped.height <= 480 - 24);

  // At 1x zoom, pan is clamped to 0 and image is centered
  const tf1 = computeReferenceImageTransform(1000, 500, 280, 180, 1, 999, -999, 6);
  assert.equal(tf1.panX, 0);
  assert.equal(tf1.panY, 0);
  assert.ok(Math.abs((tf1.ox + tf1.dw * 0.5) - 140) < 1e-6);
  assert.ok(Math.abs((tf1.oy + tf1.dh * 0.5) - 90) < 1e-6);

  // When zoomed in, panning is allowed but bounded to the image overflow
  const tfZ = computeReferenceImageTransform(1000, 500, 280, 180, 3, 9999, -9999, 6);
  assert.ok(tfZ.dw > 280);
  assert.ok(tfZ.panX > 0 && tfZ.panX <= (tfZ.dw - 280) * 0.5 + 1e-6);
  assert.ok(tfZ.panY < 0 && tfZ.panY >= -(tfZ.dh - 180) * 0.5 - 1e-6);

  // Aspect-locked resize preserves image aspect ratio when dragging horizontally or vertically
  const headerH = 32;
  const pad2 = 12;
  const start = { x: 100, y: 100, width: 312, height: 194 }; // image 300x150 (2:1)
  const rHoriz = computeResizedReferencePanelRect(start, 100, 0, 1600, 800, 1280, 720, true, headerH, 12);
  assert.ok(Math.abs((rHoriz.width - pad2) / (rHoriz.height - headerH - pad2) - 2) < 0.02);

  const rVert = computeResizedReferencePanelRect(start, 0, 80, 1600, 800, 1280, 720, true, headerH, 12);
  assert.ok(Math.abs((rVert.width - pad2) / (rVert.height - headerH - pad2) - 2) < 0.02);

  // Aspect-locked resize clamped by max bounds still keeps aspect ratio
  const rClamped = computeResizedReferencePanelRect(start, 900, 900, 1600, 800, 1280, 720, true, headerH, 12);
  assert.ok(rClamped.width <= 760 && rClamped.height <= 600);
  assert.ok(Math.abs((rClamped.width - pad2) / (rClamped.height - headerH - pad2) - 2) < 0.02);

  // Free resize allows independent width and height changes
  const rFree = computeResizedReferencePanelRect(start, 120, 10, 1600, 800, 1280, 720, false, headerH, 12);
  assert.equal(rFree.width, 432);
  assert.equal(rFree.height, 204);
});

test('ReferenceImagePanel full-resolution helpers detect downscaled previews and clip draw rects accurately', () => {
  // Prefer naturalWidth/naturalHeight when available (HTMLImageElement), otherwise width/height (Canvas/ImageBitmap)
  assert.deepEqual(
    getReferenceImageDimensions({ naturalWidth: 4000, naturalHeight: 3000, width: 400, height: 300 } as HTMLImageElement),
    { width: 4000, height: 3000 }
  );
  assert.deepEqual(
    getReferenceImageDimensions({ width: 1024, height: 768 } as HTMLCanvasElement),
    { width: 1024, height: 768 }
  );

  // Detect downscaled preview vs already full-res source
  assert.equal(shouldLoadFullReferenceImage(4000, 3000, null), true);
  assert.equal(
    shouldLoadFullReferenceImage(4000, 3000, { width: 1024, height: 768 } as HTMLCanvasElement),
    true
  );
  assert.equal(
    shouldLoadFullReferenceImage(4000, 3000, { width: 4000, height: 3000 } as HTMLCanvasElement),
    false
  );
  assert.equal(
    shouldLoadFullReferenceImage(800, 600, { naturalWidth: 800, naturalHeight: 600, width: 200, height: 150 } as HTMLImageElement),
    false
  );
  assert.equal(shouldLoadFullReferenceImage(0, 0, null), false);

  // At 100% zoom, full source image is drawn inside padding
  const tfFit = computeReferenceImageTransform(4000, 3000, 760, 570, 1, 0, 0, 6);
  const drawFit = computeReferenceDrawRect(4000, 3000, 760, 570, tfFit, 1);
  assert.ok(drawFit);
  assert.equal(drawFit.sx, 0);
  assert.equal(drawFit.sy, 0);
  assert.ok(Math.abs(drawFit.sw - 4000) < 1e-9);
  assert.ok(Math.abs(drawFit.sh - 3000) < 1e-9);

  // At 600% zoom on a large panel, only ~1/6 of source image is sampled with exact scale parity
  const tfZoom = computeReferenceImageTransform(4000, 3000, 760, 570, 6, 0, 0, 6);
  const drawZoom = computeReferenceDrawRect(4000, 3000, 760, 570, tfZoom, 1);
  assert.ok(drawZoom);
  assert.ok(drawZoom.sx >= 0 && drawZoom.sy >= 0);
  assert.ok(drawZoom.sx + drawZoom.sw <= 4000 + 1e-9);
  assert.ok(drawZoom.sy + drawZoom.sh <= 3000 + 1e-9);
  assert.ok(Math.abs(drawZoom.sw / 4000 - 1 / 6) < 0.02);
  assert.ok(Math.abs(drawZoom.sw / drawZoom.dw - 4000 / tfZoom.dw) < 1e-9);
  assert.ok(Math.abs(drawZoom.sh / drawZoom.dh - 3000 / tfZoom.dh) < 1e-9);

  // Extreme corner pan stays strictly inside [0, srcWidth] x [0, srcHeight]
  const tfCorner = computeReferenceImageTransform(4000, 3000, 760, 570, 6, 99999, -99999, 6);
  const drawCorner = computeReferenceDrawRect(4000, 3000, 760, 570, tfCorner, 1);
  assert.ok(drawCorner);
  assert.ok(drawCorner.sx >= 0 && drawCorner.sx <= 1e-6);
  assert.ok(drawCorner.sy + drawCorner.sh >= 3000 - 1e-6);
  assert.ok(drawCorner.sy + drawCorner.sh <= 3000);

  // Zero-sized inputs safely return null
  assert.equal(computeReferenceDrawRect(0, 3000, 760, 570, tfFit), null);
  assert.equal(computeReferenceDrawRect(4000, 3000, 0, 570, tfFit), null);
});

test('WheelInput normalizes wheel modes, smooths trackpad zoom/pinch, and accumulates rotation', () => {
  // normalizeWheelPixels handles pixel, line, and page modes and clamps spikes
  assert.equal(normalizeWheelPixels(0, 0), 0);
  assert.equal(normalizeWheelPixels(12, 0), 12);
  assert.equal(normalizeWheelPixels(3, 1), 120);
  assert.equal(normalizeWheelPixels(-1, 2), -120);
  assert.equal(normalizeWheelPixels(999, 0), 240);
  assert.equal(normalizeWheelPixels(-999, 0), -240);

  // Zoom direction: negative deltaY zooms in (>1), positive zooms out (<1)
  const zoomIn = computeWheelZoomScale(-120, 0, false, false);
  const zoomOut = computeWheelZoomScale(120, 0, false, false);
  assert.ok(zoomIn > 1);
  assert.ok(zoomOut < 1);
  assert.ok(Math.abs(zoomIn * zoomOut - 1) < 1e-9);

  // Small trackpad delta zooms smoothly (smaller step than classic notch)
  const smallZoomIn = computeWheelZoomScale(-8, 0, false, false);
  assert.ok(smallZoomIn > 1 && smallZoomIn < zoomIn);

  // Trackpad pinch (ctrlKey + small pixel delta) is amplified vs normal small delta
  const pinchZoomIn = computeWheelZoomScale(-8, 0, true, false);
  assert.ok(pinchZoomIn > smallZoomIn);

  // Alt fine zoom is gentler than normal zoom
  const fineZoomIn = computeWheelZoomScale(-120, 0, false, true);
  assert.ok(fineZoomIn > 1 && fineZoomIn < zoomIn);

  // WheelRotationAccumulator: discrete notches emit 1 immediate step
  const acc = new WheelRotationAccumulator(45, 250);
  const g1 = { id: 1 };
  const g2 = { id: 2 };
  assert.equal(acc.consume(120, 0, g1, 1000), 1);
  assert.equal(acc.consume(-120, 0, g1, 1010), -1);
  assert.equal(acc.consume(1, 1, g1, 1020), 1);

  // Small trackpad deltas accumulate until threshold (45px)
  assert.equal(acc.consume(20, 0, g1, 2000), 0);
  assert.equal(acc.consume(20, 0, g1, 2010), 0);
  assert.equal(acc.consume(10, 0, g1, 2020), 1); // total 50 -> 1 step, remainder 5

  // Direction reversal resets accumulator
  assert.equal(acc.consume(-30, 0, g1, 2030), 0);
  assert.equal(acc.consume(-20, 0, g1, 2040), -1); // -50 -> -1 step

  // Target change resets accumulator
  assert.equal(acc.consume(35, 0, g1, 3000), 0);
  assert.equal(acc.consume(35, 0, g2, 3010), 0);
  assert.equal(acc.consume(15, 0, g2, 3020), 1);

  // Timeout resets accumulator
  assert.equal(acc.consume(40, 0, g2, 4000), 0);
  assert.equal(acc.consume(10, 0, g2, 4500), 0);
});

function createFakeDialogElement(initialHidden = false): {
  el: AppDialogElementLike;
  emit: (type: string, e?: { preventDefault?: () => void; target?: unknown }) => void;
  focused: () => number;
} {
  const classes = new Set<string>(initialHidden ? ['hidden'] : []);
  const listeners = new Map<string, Array<(e: { preventDefault?: () => void; target?: unknown }) => void>>();
  let focusCount = 0;
  const el: AppDialogElementLike = {
    classList: {
      add: (...tokens) => { for (const t of tokens) classes.add(t); },
      remove: (...tokens) => { for (const t of tokens) classes.delete(t); },
      contains: (t) => classes.has(t),
      toggle: (t, force) => {
        const next = force ?? !classes.has(t);
        if (next) classes.add(t);
        else classes.delete(t);
        return next;
      },
    },
    textContent: '',
    className: '',
    addEventListener: (type, listener) => {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    focus: () => { focusCount++; },
  };
  return {
    el,
    emit: (type, e = {}) => {
      for (const l of listeners.get(type) ?? []) l(e);
    },
    focused: () => focusCount,
  };
}

test('AppDialog supports alert, danger confirm, prompt, cancel, and FIFO queuing', async () => {
  const modal = createFakeDialogElement(true);
  const title = createFakeDialogElement();
  const message = createFakeDialogElement();
  const inputBase = createFakeDialogElement(true);
  let selected = 0;
  const attrs = new Map<string, string>();
  const input: AppDialogInputLike = {
    ...inputBase.el,
    value: '',
    placeholder: '',
    select: () => { selected++; },
    setAttribute: (name, value) => { attrs.set(name, value); },
    removeAttribute: (name) => { attrs.delete(name); },
  };
  const form = createFakeDialogElement();
  const btnClose = createFakeDialogElement();
  const btnCancel = createFakeDialogElement(true);
  const btnConfirm = createFakeDialogElement();

  const elements: AppDialogElements = {
    modal: modal.el,
    title: title.el,
    message: message.el,
    input,
    form: form.el,
    btnClose: btnClose.el,
    btnCancel: btnCancel.el,
    btnConfirm: btnConfirm.el,
  };

  let visibilityChanges = 0;
  const dialog = new AppDialog(elements);
  dialog.setOnVisibilityChanged(() => { visibilityChanges++; });

  // Alert resolves on form submit
  const pAlert = dialog.alert({ title: 'Fehler', message: 'Boom', tone: 'error' });
  assert.equal(dialog.isOpen(), true);
  assert.equal(visibilityChanges, 1);
  assert.equal(title.el.textContent, 'Fehler');
  assert.equal(message.el.classList.contains('is-error'), true);
  assert.equal(btnCancel.el.classList.contains('hidden'), true);
  form.emit('submit', { preventDefault: () => {} });
  await pAlert;
  assert.equal(dialog.isOpen(), false);
  assert.equal(visibilityChanges, 2);

  // Queue confirm (danger) followed by prompt
  const pConfirm = dialog.confirm({
    title: 'Löschen',
    message: 'Wirklich?',
    confirmLabel: 'Löschen',
    danger: true,
  });
  const pPrompt = dialog.prompt({
    title: 'Umbenennen',
    message: 'Neuer Name:',
    defaultValue: 'Alt',
    maxLength: 32,
  });

  // Danger confirm is active first, focuses cancel button
  assert.equal(dialog.isOpen(), true);
  assert.equal(btnConfirm.el.className, 'btn btn-danger');
  assert.equal(btnCancel.focused(), 1);
  assert.equal(dialog.closeActiveAsCancel(), true);
  assert.equal(await pConfirm, false);

  // Queued prompt immediately takes over with pre-filled value, maxlength, and selection
  assert.equal(dialog.isOpen(), true);
  assert.equal(input.value, 'Alt');
  assert.equal(attrs.get('maxlength'), '32');
  assert.equal(selected, 1);
  input.value = 'Neu';
  form.emit('submit', { preventDefault: () => {} });
  assert.equal(await pPrompt, 'Neu');
  assert.equal(dialog.isOpen(), false);

  // Prompt without maxLength removes attribute; empty submit resolves '' (not null)
  const pPromptEmpty = dialog.prompt('Name?', 'Test');
  assert.equal(attrs.has('maxlength'), false);
  input.value = '';
  form.emit('submit', { preventDefault: () => {} });
  assert.equal(await pPromptEmpty, '');

  // Prompt cancel resolves null
  const pPromptCancel = dialog.prompt('Name?', 'Test');
  btnCancel.emit('click');
  assert.equal(await pPromptCancel, null);
});

test('src/ does not use native browser alert(), confirm(), or prompt()', () => {
  const collectTsFiles = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) out.push(...collectTsFiles(full));
      else if (entry.endsWith('.ts')) out.push(full);
    }
    return out;
  };

  const nativeCallRe = /(?<![.\w])(alert|confirm|prompt)\s*\(/;
  const hits: string[] = [];
  for (const file of collectTsFiles(resolve('src'))) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || /^public\s+(alert|confirm|prompt)\s*\(/.test(trimmed)) return;
      if (nativeCallRe.test(line)) {
        hits.push(`${file}:${idx + 1}: ${trimmed}`);
      }
    });
  }
  assert.deepEqual(hits, [], `Found native browser dialogs in src/:\n${hits.join('\n')}`);
});

test('computeMaxPieceSliderValue enforces minimumPieceResolution and absolute 10,000 piece cap', () => {
  const minRes = Settings.instance.minimumPieceResolution;
  const maxPieces = Settings.instance.maxPieces;
  assert.equal(minRes, 50);
  assert.equal(maxPieces, 10000);

  const violatesLimit = (effW: number, effH: number, nx: number, ny: number): boolean =>
    Math.floor(effW / nx) < minRes || Math.floor(effH / ny) < minRes || nx * ny > maxPieces;

  // 1. High-res rectangular square (10000 x 10000 -> capped at exact 100 x 100 = 10,000)
  const squareCfg = {
    hasShapePoints: false,
    shapeAspect: 1,
    imageWidthGreaterOrEqualHeight: true,
    imageAspectNormalized: 1,
  };
  const squareMax = computeMaxPieceSliderValue(10000, 10000, minRes, squareCfg, maxPieces);
  const squareGrid = computePuzzleGrid(squareMax, squareCfg);
  assert.deepEqual(squareGrid, { nx: 100, ny: 100 });
  assert.equal(squareGrid.nx * squareGrid.ny, 10000);
  const squareNext = computePuzzleGrid(squareMax + 1, squareCfg);
  assert.ok(violatesLimit(10000, 10000, squareNext.nx, squareNext.ny));

  // 2. High-res rectangular landscape, 4:3, and portrait (all capped strictly <= 10,000)
  for (const [w, h] of [
    [10000, 8000],
    [12000, 9000],
    [6000, 10000],
  ]) {
    const isLandscape = w >= h;
    const cfg = {
      hasShapePoints: false,
      shapeAspect: isLandscape ? w / h : h / w,
      imageWidthGreaterOrEqualHeight: isLandscape,
      imageAspectNormalized: isLandscape ? w / h : h / w,
    };
    const maxVal = computeMaxPieceSliderValue(w, h, minRes, cfg, maxPieces);
    const g = computePuzzleGrid(maxVal, cfg);
    assert.ok(g.nx * g.ny <= maxPieces, `expected ${w}x${h} -> ${g.nx}x${g.ny} <= ${maxPieces}`);
    assert.ok(Math.floor(w / g.nx) >= minRes && Math.floor(h / g.ny) >= minRes);
    const gNext = computePuzzleGrid(maxVal + 1, cfg);
    assert.ok(violatesLimit(w, h, gNext.nx, gNext.ny));
  }

  // 3. Rounding boundary (999 x 501, minRes = 50): neither rx nor ry may drop below 50
  const boundCfg = {
    hasShapePoints: false,
    shapeAspect: 999 / 501,
    imageWidthGreaterOrEqualHeight: true,
    imageAspectNormalized: 999 / 501,
  };
  const boundMax = computeMaxPieceSliderValue(999, 501, minRes, boundCfg, maxPieces);
  const boundGrid = computePuzzleGrid(boundMax, boundCfg);
  assert.ok(Math.floor(999 / boundGrid.nx) >= minRes && Math.floor(501 / boundGrid.ny) >= minRes);
  const boundNext = computePuzzleGrid(boundMax + 1, boundCfg);
  assert.ok(violatesLimit(999, 501, boundNext.nx, boundNext.ny));

  // 4. Woodcut outer shapes (aspect >= 1 and < 1, incl. 0.25 clamp)
  for (const aspect of [4 / 3, 2.5, 0.8, 0.2]) {
    // Medium zoomed crop (bounded by minRes)
    const baseW = aspect >= 1 ? 4000 : 3000;
    const baseH = aspect >= 1 ? 3000 : 4000;
    const crop = computeCropSourceRect(baseW, baseH, aspect, aspect >= 1 ? 1.5 : 1.0, 0, 0);
    const effW = Math.max(1, Math.round(crop.sw));
    const effH = Math.max(1, Math.round(crop.sh));
    const shapeCfg = {
      hasShapePoints: true,
      shapeAspect: aspect,
      imageWidthGreaterOrEqualHeight: aspect >= 1,
      imageAspectNormalized: 4 / 3,
    };
    const medMax = computeMaxPieceSliderValue(effW, effH, minRes, shapeCfg, maxPieces);
    const medG = computePuzzleGrid(medMax, shapeCfg);
    assert.ok(medG.nx * medG.ny <= maxPieces);
    assert.ok(Math.floor(effW / medG.nx) >= minRes && Math.floor(effH / medG.ny) >= minRes);
    const medNext = computePuzzleGrid(medMax + 1, shapeCfg);
    assert.ok(violatesLimit(effW, effH, medNext.nx, medNext.ny));

    // High-res 10000 x 10000 (bounded by maxPieces = 10,000)
    const hiMax = computeMaxPieceSliderValue(10000, 10000, minRes, shapeCfg, maxPieces);
    const hiG = computePuzzleGrid(hiMax, shapeCfg);
    assert.ok(hiG.nx * hiG.ny <= maxPieces, `expected shape aspect ${aspect} -> ${hiG.nx}x${hiG.ny} <= ${maxPieces}`);
    assert.ok(Math.floor(10000 / hiG.nx) >= minRes && Math.floor(10000 / hiG.ny) >= minRes);
    const hiNext = computePuzzleGrid(hiMax + 1, shapeCfg);
    assert.ok(violatesLimit(10000, 10000, hiNext.nx, hiNext.ny));
  }

  // 5. Small image floor (80 x 80 -> maxVal = 2)
  assert.equal(computeMaxPieceSliderValue(80, 80, minRes, squareCfg, maxPieces), 2);
});

test('Settings debug flags toggle independently, compute unique debugRenderKey, and preserve drawBoundings compatibility', () => {
  const s = Settings.instance;
  const saved = {
    bc: s.debugBoundingCircle,
    pb: s.debugPolygonBounds,
    cb: s.debugClipBounds,
    gb: s.debugGridBounds,
    bfr: s.debugBoxFreeRectangles,
    hfr: s.debugHeldFreeRectangles,
    wf: s.debugWireframe,
    dwf: s.debugDieCutWireframe,
    cwf: s.debugCutEdgeWireframe,
  };
  try {
    s.disableAllDebugOptions();
    assert.equal(s.debugRenderKey, 0);
    assert.equal(s.hasTileDebugOverlay, false);
    assert.equal(s.hasBoxDebugOverlay, false);
    assert.equal(s.drawBoundings, false);

    // Each flag flips a distinct bit
    const seen = new Set<number>([0]);
    const toggles: Array<() => void> = [
      () => { s.debugBoundingCircle = true; },
      () => { s.debugPolygonBounds = true; },
      () => { s.debugClipBounds = true; },
      () => { s.debugGridBounds = true; },
      () => { s.debugBoxFreeRectangles = true; },
      () => { s.debugHeldFreeRectangles = true; },
      () => { s.debugWireframe = true; },
      () => { s.debugDieCutWireframe = true; },
      () => { s.debugCutEdgeWireframe = true; },
    ];
    for (const fn of toggles) {
      s.disableAllDebugOptions();
      fn();
      assert.equal(seen.has(s.debugRenderKey), false);
      seen.add(s.debugRenderKey);
    }
    assert.equal(seen.size, 10);

    // Wireframe alone does not set hasTileDebugOverlay / hasBoxDebugOverlay / drawBoundings
    s.disableAllDebugOptions();
    s.debugWireframe = true;
    assert.equal(s.hasTileDebugOverlay, false);
    assert.equal(s.hasBoxDebugOverlay, false);
    assert.equal(s.drawBoundings, false);

    // resetDebugOptions(true) enables the 6 bounding/free-rect flags and turns wireframes off
    s.resetDebugOptions(true);
    assert.equal(s.debugBoundingCircle, true);
    assert.equal(s.debugPolygonBounds, true);
    assert.equal(s.debugClipBounds, true);
    assert.equal(s.debugGridBounds, true);
    assert.equal(s.debugBoxFreeRectangles, true);
    assert.equal(s.debugHeldFreeRectangles, true);
    assert.equal(s.debugWireframe, false);
    assert.equal(s.debugDieCutWireframe, false);
    assert.equal(s.debugCutEdgeWireframe, false);
    assert.equal(s.hasTileDebugOverlay, true);
    assert.equal(s.hasBoxDebugOverlay, true);
    assert.equal(s.drawBoundings, true);

    // Backwards-compatible drawBoundings setter leaves wireframe untouched
    s.debugWireframe = true;
    s.drawBoundings = false;
    assert.equal(s.hasTileDebugOverlay, false);
    assert.equal(s.hasBoxDebugOverlay, false);
    assert.equal(s.debugWireframe, true);
  } finally {
    s.debugBoundingCircle = saved.bc;
    s.debugPolygonBounds = saved.pb;
    s.debugClipBounds = saved.cb;
    s.debugGridBounds = saved.gb;
    s.debugBoxFreeRectangles = saved.bfr;
    s.debugHeldFreeRectangles = saved.hfr;
    s.debugWireframe = saved.wf;
    s.debugDieCutWireframe = saved.dwf;
    s.debugCutEdgeWireframe = saved.cwf;
  }
});

test('SceneCache.updateIfNeeded invalidates on numeric debugRenderKey changes', () => {
  const cache = new SceneCache();
  const gl = {
    FRAMEBUFFER: 0x8d40,
    bindFramebuffer: () => {},
    viewport: () => {},
  } as unknown as WebGL2RenderingContext;
  const vm = new Matrix2D();
  let drawCount = 0;
  const drawFn = () => { drawCount++; };

  cache.updateIfNeeded(gl, 800, 600, vm, true, 0, true, true, true, 10, 0, drawFn);
  assert.equal(drawCount, 1);

  cache.updateIfNeeded(gl, 800, 600, vm, true, 0, true, true, true, 10, 0, drawFn);
  assert.equal(drawCount, 1);

  // Single bounding flag toggled (key 0 -> 1)
  cache.updateIfNeeded(gl, 800, 600, vm, true, 1, true, true, true, 10, 0, drawFn);
  assert.equal(drawCount, 2);

  // Wireframe toggled (key 1 -> 65)
  cache.updateIfNeeded(gl, 800, 600, vm, true, 65, true, true, true, 10, 0, drawFn);
  assert.equal(drawCount, 3);
});

test('Tile.drawBoundings renders only enabled overlays and skips all when disabled', () => {
  const s = Settings.instance;
  const saved = s.debugRenderKey;
  const origDrawLineLoop = PrimitiveRenderer.drawLineLoop;
  const origDrawRectangle = PrimitiveRenderer.drawRectangle;
  const calls: string[] = [];

  try {
    const tile = new Tile();
    tile.topPath = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    tile.rightPath = [{ x: 100, y: 0 }, { x: 100, y: 100 }];
    tile.bottomPath = [{ x: 100, y: 100 }, { x: 0, y: 100 }];
    tile.leftPath = [{ x: 0, y: 100 }, { x: 0, y: 0 }];
    tile.topLeft = { x: 0, y: 0 };
    tile.topRight = { x: 100, y: 0 };
    tile.bottomRight = { x: 100, y: 100 };
    tile.bottomLeft = { x: 0, y: 100 };
    tile.setDimensions(100, 100, { x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 });
    tile.triangulate();

    const ctx = new RenderContext(
      {} as WebGL2RenderingContext,
      new Float32Array(16),
      new Float32Array(16),
      800,
      600,
      new Bounds(-1000, -1000, 1000, 1000)
    );

    const colorTag = (c: { r: number; g: number; b: number }) => `${c.r},${c.g},${c.b}`;
    PrimitiveRenderer.drawLineLoop = (_gl, _mvp, color) => { calls.push(`circle:${colorTag(color)}`); };
    PrimitiveRenderer.drawRectangle = (_gl, _mvp, color) => { calls.push(`rect:${colorTag(color)}`); };

    s.disableAllDebugOptions();
    tile.drawBoundings(ctx);
    assert.deepEqual(calls, []);

    s.debugBoundingCircle = true;
    tile.drawBoundings(ctx);
    assert.deepEqual(calls, ['circle:255,0,0']);

    calls.length = 0;
    s.disableAllDebugOptions();
    s.debugPolygonBounds = true;
    tile.drawBoundings(ctx);
    assert.deepEqual(calls, ['rect:0,255,0']);

    calls.length = 0;
    s.disableAllDebugOptions();
    s.debugClipBounds = true;
    tile.drawBoundings(ctx);
    assert.deepEqual(calls, ['rect:0,0,255']);

    calls.length = 0;
    s.disableAllDebugOptions();
    s.debugGridBounds = true;
    tile.drawBoundings(ctx);
    assert.deepEqual(calls, ['rect:255,255,0']);
  } finally {
    PrimitiveRenderer.drawLineLoop = origDrawLineLoop;
    PrimitiveRenderer.drawRectangle = origDrawRectangle;
    s.debugBoundingCircle = (saved & 1) !== 0;
    s.debugPolygonBounds = (saved & 2) !== 0;
    s.debugClipBounds = (saved & 4) !== 0;
    s.debugGridBounds = (saved & 8) !== 0;
    s.debugBoxFreeRectangles = (saved & 16) !== 0;
    s.debugHeldFreeRectangles = (saved & 32) !== 0;
    s.debugWireframe = (saved & 64) !== 0;
  }
});

test('Box.drawBackground toggles static and held-group free rectangles independently', () => {
  const s = Settings.instance;
  const saved = s.debugRenderKey;
  const origFillRect = PrimitiveRenderer.fillRectangle;
  const origDrawRect = PrimitiveRenderer.drawRectangle;
  const origDrawThickRect = PrimitiveRenderer.drawThickRectangle;
  const origDrawRoundedBox = PrimitiveRenderer.drawRoundedBox;

  let staticDraws = 0;
  let heldDraws = 0;

  try {
    const fakeImage = { width: 200, height: 200 } as HTMLCanvasElement;
    const jigsaw = Jigsaw.createNew('box-debug-test.jpg', fakeImage, 2, 2, false, false, false);
    const box = new Box(1, 100);
    const g1 = jigsaw.getAllTiles()[0].tileGroup;
    const heldGroup = jigsaw.getAllTiles()[1].tileGroup;
    box.addTileGroup(g1);

    const view = new Float32Array(16);
    view[0] = 1; view[5] = 1; view[10] = 1; view[15] = 1;
    const ctx = new RenderContext(
      {} as WebGL2RenderingContext,
      new Float32Array(16),
      view,
      800,
      600,
      new Bounds(-1000, -1000, 1000, 1000)
    );

    PrimitiveRenderer.drawRoundedBox = () => {};
    PrimitiveRenderer.fillRectangle = () => {};
    PrimitiveRenderer.drawRectangle = () => { staticDraws++; };
    PrimitiveRenderer.drawThickRectangle = () => { heldDraws++; };

    s.disableAllDebugOptions();
    box.drawBackground(ctx, false, heldGroup);
    assert.equal(staticDraws, 0);
    assert.equal(heldDraws, 0);

    s.debugBoxFreeRectangles = true;
    box.drawBackground(ctx, false, heldGroup);
    assert.ok(staticDraws > 0);
    assert.equal(heldDraws, 0);

    staticDraws = 0;
    s.disableAllDebugOptions();
    s.debugHeldFreeRectangles = true;
    box.drawBackground(ctx, false, heldGroup);
    assert.equal(staticDraws, 0);
    assert.ok(heldDraws > 0);
  } finally {
    PrimitiveRenderer.fillRectangle = origFillRect;
    PrimitiveRenderer.drawRectangle = origDrawRect;
    PrimitiveRenderer.drawThickRectangle = origDrawThickRect;
    PrimitiveRenderer.drawRoundedBox = origDrawRoundedBox;
    s.debugBoundingCircle = (saved & 1) !== 0;
    s.debugPolygonBounds = (saved & 2) !== 0;
    s.debugClipBounds = (saved & 4) !== 0;
    s.debugGridBounds = (saved & 8) !== 0;
    s.debugBoxFreeRectangles = (saved & 16) !== 0;
    s.debugHeldFreeRectangles = (saved & 32) !== 0;
    s.debugWireframe = (saved & 64) !== 0;
  }
});

test('PrimitiveRenderer.drawWireframeVaoBatched builds triangle edge EBO and Tile.getWireframeColors adapts contrast', () => {
  const pr = PrimitiveRenderer as unknown as Record<string, unknown>;
  const savedEbo = pr._wireframeEbo;
  const savedCap = pr._wireframeEboVertCapacity;
  const savedPreset = Settings.instance.backgroundPreset;
  const savedBack = Settings.instance.backColor;

  let uploadedIndices: Uint32Array | null = null;
  let drawElementsCall: { mode: number; count: number; type: number; offset: number } | null = null;

  const gl = {
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    LINES: 0x0001,
    UNSIGNED_INT: 0x1405,
    createBuffer: () => ({ name: 'ebo' }),
    bindBuffer: () => {},
    bufferData: (_target: number, data: Uint32Array) => { uploadedIndices = data; },
    uniformMatrix4fv: () => {},
    uniform4f: () => {},
    bindVertexArray: () => {},
    drawElements: (mode: number, count: number, type: number, offset: number) => {
      drawElementsCall = { mode, count, type, offset };
    },
  } as unknown as WebGL2RenderingContext;

  try {
    pr._wireframeEbo = null;
    pr._wireframeEboVertCapacity = 0;

    PrimitiveRenderer.drawWireframeVaoBatched(
      gl,
      new Float32Array(16),
      0.2,
      0.6,
      1.0,
      1.0,
      {} as WebGLVertexArrayObject,
      9,
      6
    );

    assert.ok(uploadedIndices !== null);
    const idx = uploadedIndices as Uint32Array;
    assert.deepEqual(Array.from(idx.slice(0, 12)), [0, 1, 1, 2, 2, 0, 3, 4, 4, 5, 5, 3]);
    assert.deepEqual(drawElementsCall, {
      mode: 0x0001,
      count: 18,
      type: 0x1405,
      offset: 6 * 2 * 4,
    });

    // Contrast adaptation for dark vs. light background
    Settings.instance.backgroundPreset = 'solid';
    Settings.instance.backColor = rgba(20, 24, 32, 255);
    const darkColors = Tile.getWireframeColors();
    assert.equal(darkColors.meshColor.a, 255);
    assert.equal(darkColors.outlineColor.a, 255);
    assert.ok(darkColors.outlineColor.r > 200);

    Settings.instance.backColor = rgba(240, 240, 235, 255);
    const lightColors = Tile.getWireframeColors();
    assert.equal(lightColors.meshColor.a, 255);
    assert.equal(lightColors.outlineColor.a, 255);
    assert.ok(lightColors.outlineColor.r < 60);
  } finally {
    pr._wireframeEbo = savedEbo;
    pr._wireframeEboVertCapacity = savedCap;
    Settings.instance.backgroundPreset = savedPreset;
    Settings.instance.backColor = savedBack;
  }
});

test('JigsawRenderer skips shadows and draws wireframe lines when Settings.debugWireframe is true', () => {
  const s = Settings.instance;
  const savedWf = s.debugWireframe;
  const savedContact = s.contactShadows;
  const origBeginSoft = PrimitiveRenderer.beginSoftShadowPass;
  const origBeginWire = PrimitiveRenderer.beginWireframeBatch;
  const origBeginColor = PrimitiveRenderer.beginColorBatch;
  const origDrawWire = PrimitiveRenderer.drawIndexedWireframeVaoBatched;
  const origDrawDyn = PrimitiveRenderer.drawDynamicBatched;

  let softShadowCalls = 0;
  let wireframeDraws = 0;
  let perimeterDraws = 0;

  try {
    const fakeImage = { width: 200, height: 200 } as HTMLCanvasElement;
    const jigsaw = Jigsaw.createNew('wf-test.jpg', fakeImage, 1, 1, false, false, false);
    const tile = jigsaw.getAllTiles()[0];

    const gl = {
      BLEND: 0x0be2,
      SRC_ALPHA: 0x0302,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      ONE: 1,
      LINE_LOOP: 0x0002,
      UNSIGNED_SHORT: 0x1403,
      enable: () => {},
      blendFuncSeparate: () => {},
      bindVertexArray: () => {},
    } as unknown as WebGL2RenderingContext;

    // Pretend tile and renderer already uploaded static buffers/texture for this gl
    const tileInternal = tile as unknown as {
      _glPrepared: unknown;
      _trianglesVAO: unknown;
      _trianglesWireframeVAO: unknown;
      _trianglesIndexCount: number;
      _trianglesIndexType: number;
    };
    tileInternal._glPrepared = gl;
    tileInternal._trianglesVAO = {};
    tileInternal._trianglesWireframeVAO = {};
    tileInternal._trianglesIndexCount = 6;
    tileInternal._trianglesIndexType = 0x1403;

    const renderer = new JigsawRenderer(jigsaw);
    const rInternal = renderer as unknown as { _imageTexture: unknown; _atlasGl: unknown };
    rInternal._imageTexture = { gl, width: 100, height: 100, bind: () => {}, dispose: () => {} };
    rInternal._atlasGl = gl;

    const view = new Float32Array(16);
    view[0] = 1; view[5] = 1; view[10] = 1; view[15] = 1;
    const ctx = new RenderContext(
      gl,
      new Float32Array(16),
      view,
      800,
      600,
      new Bounds(-1000, -1000, 1000, 1000)
    );

    PrimitiveRenderer.beginSoftShadowPass = () => { softShadowCalls++; return false; };
    PrimitiveRenderer.beginWireframeBatch = () => {};
    PrimitiveRenderer.beginColorBatch = () => {};
    PrimitiveRenderer.drawIndexedWireframeVaoBatched = () => { wireframeDraws++; };
    PrimitiveRenderer.drawDynamicBatched = () => { perimeterDraws++; };

    s.contactShadows = true;
    s.debugWireframe = true;
    renderer.drawStaticForeground(ctx, true, new Set());
    assert.equal(softShadowCalls, 0);
    assert.equal(wireframeDraws, 1);
    assert.equal(perimeterDraws, 1);
  } finally {
    PrimitiveRenderer.beginSoftShadowPass = origBeginSoft;
    PrimitiveRenderer.beginWireframeBatch = origBeginWire;
    PrimitiveRenderer.beginColorBatch = origBeginColor;
    PrimitiveRenderer.drawIndexedWireframeVaoBatched = origDrawWire;
    PrimitiveRenderer.drawDynamicBatched = origDrawDyn;
    s.debugWireframe = savedWf;
    s.contactShadows = savedContact;
  }
});

test('Die-cut and cut-edge wireframe helpers set uFlatColor, adapt contrast, and override shaded passes', () => {
  const s = Settings.instance;
  const savedWf = s.debugWireframe;
  const savedDwf = s.debugDieCutWireframe;
  const savedCwf = s.debugCutEdgeWireframe;
  const savedContact = s.contactShadows;
  const savedPreset = s.backgroundPreset;
  const savedBack = s.backColor;

  const pr = PrimitiveRenderer as unknown as Record<string, unknown>;
  const savedGl = pr._gl;
  const savedEbo = pr._wireframeEbo;
  const savedCap = pr._wireframeEboVertCapacity;
  const savedFlatLoc = pr._ceFlatColorLoc;

  let flatColorArg: number[] | null = null;
  let drawElementsCall: { mode: number; count: number; type: number; offset: number } | null = null;

  const glMock = {
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    LINES: 0x0001,
    UNSIGNED_INT: 0x1405,
    enable: () => {},
    blendFuncSeparate: () => {},
    useProgram: () => {},
    uniform2f: () => {},
    uniform1f: () => {},
    uniform4f: (loc: unknown, r: number, g: number, b: number, a: number) => {
      if (loc === flatLocSentinel) flatColorArg = [r, g, b, a];
    },
    uniformMatrix4fv: () => {},
    createBuffer: () => ({ name: 'ebo' }),
    bindBuffer: () => {},
    bufferData: () => {},
    bindVertexArray: () => {},
    drawElements: (mode: number, count: number, type: number, offset: number) => {
      drawElementsCall = { mode, count, type, offset };
    },
  } as unknown as WebGL2RenderingContext;
  const flatLocSentinel = { name: 'uFlatColor' };

  const origBeginTex = Tile.beginTextureBatch;
  const origBeginDieCut = PrimitiveRenderer.beginDieCutBatch;
  const origBeginCutEdge = PrimitiveRenderer.beginCutEdgeBatch;
  const origBeginCutEdgeWf = PrimitiveRenderer.beginCutEdgeWireframeBatch;
  const origBeginWf = PrimitiveRenderer.beginWireframeBatch;
  const origDrawCutEdgeWf = PrimitiveRenderer.drawCutEdgeWireframeVaoBatched;
  const origDrawWf = PrimitiveRenderer.drawWireframeVaoBatched;

  try {
    pr._gl = glMock;
    pr._wireframeEbo = null;
    pr._wireframeEboVertCapacity = 0;
    pr._ceFlatColorLoc = flatLocSentinel;

    // 1. beginCutEdgeWireframeBatch sets uFlatColor; drawCutEdgeWireframeVaoBatched draws LINES
    PrimitiveRenderer.beginCutEdgeWireframeBatch(glMock, 0.01, 0.02, rgba(255, 64, 210, 255));
    assert.ok(flatColorArg !== null);
    assert.ok(Math.abs((flatColorArg as number[])[0] - 1) < 1e-6);
    assert.ok(Math.abs((flatColorArg as number[])[3] - 1) < 1e-6);

    PrimitiveRenderer.drawCutEdgeWireframeVaoBatched(
      glMock,
      new Float32Array(16),
      new Float32Array(16),
      {} as WebGLVertexArrayObject,
      12,
      0,
      0,
      6
    );
    assert.deepEqual(drawElementsCall, {
      mode: 0x0001,
      count: 24,
      type: 0x1405,
      offset: 6 * 2 * 4,
    });

    // 2. Contrast adaptation with opaque alpha = 255
    s.backgroundPreset = 'solid';
    s.backColor = rgba(20, 24, 32, 255);
    assert.equal(Tile.getDieCutWireframeColor().a, 255);
    assert.equal(Tile.getCutEdgeWireframeColor().a, 255);
    s.backColor = rgba(240, 240, 235, 255);
    assert.equal(Tile.getDieCutWireframeColor().a, 255);
    assert.equal(Tile.getCutEdgeWireframeColor().a, 255);
    assert.ok(Tile.getDieCutWireframeColor().r < 255);
    assert.ok(Tile.getCutEdgeWireframeColor().r < 255);

    // 3. Textured tile + both edge wireframes skips shaded die-cut & cut-edge passes
    const fakeImage = { width: 200, height: 200 } as HTMLCanvasElement;
    const jigsaw = Jigsaw.createNew('edge-wf-test.jpg', fakeImage, 1, 1, false, false, false);
    const tile = jigsaw.getAllTiles()[0];
    const glSolid = {
      DEPTH_TEST: 0x0b71,
      LEQUAL: 0x0203,
      DEPTH_BUFFER_BIT: 0x0100,
      BLEND: 0x0be2,
      SRC_ALPHA: 0x0302,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      ONE: 1,
      TRIANGLES: 0x0004,
      UNSIGNED_SHORT: 0x1403,
      clearDepth: () => {},
      clear: () => {},
      enable: () => {},
      disable: () => {},
      depthFunc: () => {},
      depthMask: () => {},
      blendFuncSeparate: () => {},
      bindVertexArray: () => {},
      uniformMatrix4fv: () => {},
      uniform1f: () => {},
      drawArrays: () => {},
      drawElements: () => {},
    } as unknown as WebGL2RenderingContext;

    const ti = tile as unknown as {
      _glPrepared: unknown;
      _trianglesVAO: unknown;
      _trianglesIndexCount: number;
      _trianglesIndexType: number;
      _dieCutVAO: unknown;
      _dieCutVertexCount: number;
      _cutEdgeGl: unknown;
      _cutEdgeKey: string;
      _cutEdgeVAO: unknown;
      _cutEdgeVertexCount: number;
    };
    ti._glPrepared = glSolid;
    ti._trianglesVAO = {};
    ti._trianglesIndexCount = 6;
    ti._trianglesIndexType = 0x1403;
    ti._dieCutVAO = {};
    ti._dieCutVertexCount = 6;
    ti._cutEdgeGl = glSolid;
    ti._cutEdgeKey = tile.outlineKey();
    ti._cutEdgeVAO = {};
    ti._cutEdgeVertexCount = 6;

    const renderer = new JigsawRenderer(jigsaw);
    const ri = renderer as unknown as { _imageTexture: unknown; _atlasGl: unknown };
    ri._imageTexture = { gl: glSolid, width: 100, height: 100, bind: () => {}, dispose: () => {} };
    ri._atlasGl = glSolid;

    const view = new Float32Array(16);
    view[0] = 1; view[5] = 1; view[10] = 1; view[15] = 1;
    const ctx = new RenderContext(
      glSolid,
      new Float32Array(16),
      view,
      800,
      600,
      new Bounds(-1000, -1000, 1000, 1000)
    );

    let shadedDieCut = 0;
    let shadedCutEdge = 0;
    let wfDieCut = 0;
    let wfCutEdge = 0;

    Tile.beginTextureBatch = () => {};
    PrimitiveRenderer.beginDieCutBatch = () => { shadedDieCut++; };
    PrimitiveRenderer.beginCutEdgeBatch = () => { shadedCutEdge++; };
    PrimitiveRenderer.beginCutEdgeWireframeBatch = () => {};
    PrimitiveRenderer.beginWireframeBatch = () => {};
    PrimitiveRenderer.drawCutEdgeWireframeVaoBatched = () => { wfCutEdge++; };
    PrimitiveRenderer.drawWireframeVaoBatched = () => { wfDieCut++; };

    s.contactShadows = false;
    s.debugWireframe = false;
    s.debugDieCutWireframe = true;
    s.debugCutEdgeWireframe = true;
    renderer.drawStaticForeground(ctx, true, new Set());

    assert.equal(shadedDieCut, 0);
    assert.equal(shadedCutEdge, 0);
    assert.equal(wfDieCut, 1);
    assert.equal(wfCutEdge, 1);
  } finally {
    Tile.beginTextureBatch = origBeginTex;
    PrimitiveRenderer.beginDieCutBatch = origBeginDieCut;
    PrimitiveRenderer.beginCutEdgeBatch = origBeginCutEdge;
    PrimitiveRenderer.beginCutEdgeWireframeBatch = origBeginCutEdgeWf;
    PrimitiveRenderer.beginWireframeBatch = origBeginWf;
    PrimitiveRenderer.drawCutEdgeWireframeVaoBatched = origDrawCutEdgeWf;
    PrimitiveRenderer.drawWireframeVaoBatched = origDrawWf;
    pr._gl = savedGl;
    pr._wireframeEbo = savedEbo;
    pr._wireframeEboVertCapacity = savedCap;
    pr._ceFlatColorLoc = savedFlatLoc;
    s.debugWireframe = savedWf;
    s.debugDieCutWireframe = savedDwf;
    s.debugCutEdgeWireframe = savedCwf;
    s.contactShadows = savedContact;
    s.backgroundPreset = savedPreset;
    s.backColor = savedBack;
  }
});

test('i18n dictionaries have identical keys, non-empty values, and matching placeholders', () => {
  const deKeys = Object.keys(de).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(enKeys, deKeys, 'de and en dictionaries must define identical keys');

  const placeholders = (text: string): string[] =>
    Array.from(new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))).sort();

  for (const key of deKeys as (keyof typeof de)[]) {
    const deVal = de[key];
    const enVal = en[key];
    assert.ok(deVal.trim().length > 0, `Empty de translation for key "${key}"`);
    assert.ok(enVal.trim().length > 0, `Empty en translation for key "${key}"`);
    assert.deepEqual(
      placeholders(enVal),
      placeholders(deVal),
      `Placeholder mismatch for key "${key}": de="${deVal}" vs en="${enVal}"`
    );
  }
});

test('i18n locale detection, URL override, Settings persistence, and live switching', () => {
  const origLocale = getLocale();
  const origSetting = Settings.instance.language;
  try {
    assert.equal(normalizeLocale('de-DE'), 'de');
    assert.equal(normalizeLocale('DE_AT'.replace('_', '-')), 'de');
    assert.equal(normalizeLocale('en-US'), 'en');
    assert.equal(normalizeLocale('fr-FR'), null);
    assert.equal(normalizeLocale(''), null);

    assert.equal(getUrlLocale('?lang=en&cheat'), 'en');
    assert.equal(getUrlLocale('?lang=de-CH'), 'de');
    assert.equal(getUrlLocale('?lang=es'), null);
    assert.equal(getUrlLocale('?cheat'), null);

    assert.equal(detectBrowserLocale(['de-DE', 'en-US']), 'de');
    assert.equal(detectBrowserLocale(['de-AT']), 'de');
    assert.equal(detectBrowserLocale(['en-GB', 'de-DE']), 'en');
    assert.equal(detectBrowserLocale(['fr-FR']), 'en');
    assert.equal(detectBrowserLocale([], ''), 'en');

    // Priority: URL > saved setting > browser
    assert.equal(resolveInitialLocale('de', '?lang=en', ['de-DE']), 'en');
    assert.equal(resolveInitialLocale('en', '', ['de-DE']), 'en');
    assert.equal(resolveInitialLocale('de', '', ['en-US']), 'de');
    assert.equal(resolveInitialLocale(null, '', ['de-DE']), 'de');
    assert.equal(resolveInitialLocale(null, '', ['en-US']), 'en');

    Settings.instance.language = 'en';
    assert.equal(Settings.instance.language, 'en');
    Settings.instance.language = 'de';
    assert.equal(Settings.instance.language, 'de');
    Settings.instance.language = null;
    assert.equal(Settings.instance.language, null);

    const events: string[] = [];
    const unsubscribe = onLocaleChange((loc) => events.push(loc));
    try {
      setLocale('en');
      assert.equal(getLocale(), 'en');
      assert.equal(t('toolbar.help'), 'Help');
      assert.equal(formatBoxPreviewCount(0, 0), 'Empty');
      assert.equal(formatBoxPreviewCount(1, 1), '1 piece');
      assert.equal(formatBoxPreviewCount(3, 8), '8 pieces · 3 groups');

      setLocale('de');
      assert.equal(getLocale(), 'de');
      assert.equal(t('toolbar.help'), 'Hilfe');
      assert.equal(formatBoxPreviewCount(0, 0), 'Leer');
      assert.deepEqual(events, ['en', 'de']);
    } finally {
      unsubscribe();
    }
    setLocale('en');
    assert.deepEqual(events, ['en', 'de'], 'unsubscribed listener must not be called');

    // Localized metadata helpers return valid non-empty strings in both locales
    for (const preset of BACKGROUND_PRESETS) {
      assert.ok(getBackgroundPresetLabel(preset.id, 'de').length > 0);
      assert.ok(getBackgroundPresetLabel(preset.id, 'en').length > 0);
      assert.ok(getBackgroundPresetDescription(preset.id, 'de').length > 0);
      assert.ok(getBackgroundPresetDescription(preset.id, 'en').length > 0);
    }
    for (const shape of PUZZLE_SHAPES) {
      assert.ok(getPuzzleShapeName(shape.id, 'de').length > 0);
      assert.ok(getPuzzleShapeName(shape.id, 'en').length > 0);
    }
    for (const theme of WHIMSY_THEMES) {
      assert.ok(getWhimsyThemeName(theme.id, 'de').length > 0);
      assert.ok(getWhimsyThemeName(theme.id, 'en').length > 0);
    }

    // Both German and English FAQ mention all online sources
    for (const loc of ['de', 'en'] as const) {
      const faq = HELP_SECTIONS_BY_LOCALE[loc].find((sec) => sec.id === 'faq');
      assert.ok(faq, `expected faq section for ${loc}`);
      const faqText = faq.blocks.flatMap((b) => b.paragraphs ?? []).join(' ');
      for (const token of ['Wikimedia Commons', 'SMK', 'NASA', 'Pexels', 'Pixabay', 'SAM']) {
        assert.ok(faqText.includes(token), `[${loc}] FAQ must mention "${token}"`);
      }
    }
  } finally {
    Settings.instance.language = origSetting;
    setLocale(origLocale, { silent: true });
  }
});

test('ViewHistory bookmark capture, apply, bounds fit, equality, and interpolation', () => {
  const m = new Matrix2D();
  assert.equal(captureViewBookmark(m, 0, 600), null);
  assert.equal(captureViewBookmark(m, 800, 0), null);

  const original: ViewBookmark = { centerX: 420, centerY: -180, scale: 1.5 };
  applyViewBookmark(m, original, 1000, 600);
  const roundTripped = captureViewBookmark(m, 1000, 600);
  assert.ok(roundTripped);
  assert.ok(Math.abs(roundTripped.centerX - original.centerX) < 1e-6);
  assert.ok(Math.abs(roundTripped.centerY - original.centerY) < 1e-6);
  assert.ok(Math.abs(roundTripped.scale - original.scale) < 1e-6);

  // Resized viewport keeps the same world center and zoom scale
  applyViewBookmark(m, original, 1600, 900);
  const resized = captureViewBookmark(m, 1600, 900);
  assert.ok(resized);
  assert.ok(Math.abs(resized.centerX - original.centerX) < 1e-6);
  assert.ok(Math.abs(resized.centerY - original.centerY) < 1e-6);
  assert.ok(Math.abs(resized.scale - original.scale) < 1e-6);

  // computeBoundsViewBookmark centers bounds with margin
  const bounds = new Bounds(100, 200, 500, 400);
  const fit = computeBoundsViewBookmark(bounds, 840, 440, 20);
  assert.ok(fit);
  assert.equal(fit.centerX, 300);
  assert.equal(fit.centerY, 300);
  assert.ok(Math.abs(fit.scale - 2) < 1e-6);
  assert.equal(computeBoundsViewBookmark(null, 800, 600), null);
  assert.equal(computeBoundsViewBookmark(new Bounds(10, 10, 10, 50), 800, 600), null);

  // areViewBookmarksNearlyEqual thresholds
  const base: ViewBookmark = { centerX: 0, centerY: 0, scale: 1 };
  assert.equal(areViewBookmarksNearlyEqual(base, { centerX: 5, centerY: 5, scale: 1.005 }), true);
  assert.equal(areViewBookmarksNearlyEqual(base, { centerX: 10, centerY: 0, scale: 1 }), false);
  assert.equal(areViewBookmarksNearlyEqual(base, { centerX: 0, centerY: 0, scale: 1.02 }), false);

  // interpolateViewBookmark endpoints, ease-out, and monotonic zoom
  const target: ViewBookmark = { centerX: 400, centerY: 200, scale: 4 };
  assert.deepEqual(interpolateViewBookmark(base, target, 0), base);
  assert.deepEqual(interpolateViewBookmark(base, target, 1), target);
  assert.deepEqual(interpolateViewBookmark(base, target, -0.5), base);
  assert.deepEqual(interpolateViewBookmark(base, target, 1.5), target);

  const mid1 = interpolateViewBookmark(base, target, 0.25);
  const mid2 = interpolateViewBookmark(base, target, 0.5);
  const mid3 = interpolateViewBookmark(base, target, 0.75);
  assert.ok(mid1.scale > base.scale && mid2.scale > mid1.scale && mid3.scale > mid2.scale && target.scale > mid3.scale);
  assert.ok(mid2.scale < (base.scale + target.scale) * 0.5 || mid2.centerX > base.centerX);
  assert.ok(mid1.centerX > base.centerX && mid2.centerX > mid1.centerX && mid3.centerX > mid2.centerX);
  assert.ok(mid1.centerY > base.centerY && mid2.centerY > mid1.centerY && mid3.centerY > mid2.centerY);

  // Ease-out: constant-scale transition covers > 50% in first half
  const panOnlyTarget: ViewBookmark = { centerX: 100, centerY: 0, scale: 1 };
  const panMid = interpolateViewBookmark(base, panOnlyTarget, 0.5);
  assert.ok(panMid.centerX > 50);
});

test('ViewHistory handles automatic jumps, marks, deduplication, and back/forward navigation', () => {
  const viewA: ViewBookmark = { centerX: 0, centerY: 0, scale: 1 };
  const viewB: ViewBookmark = { centerX: 400, centerY: 100, scale: 0.5 };
  const viewC: ViewBookmark = { centerX: -250, centerY: 300, scale: 2 };
  const viewPanned: ViewBookmark = { centerX: 120, centerY: 60, scale: 1 };

  const history = new ViewHistory(3);
  assert.equal(history.canBack(viewA), false);
  assert.equal(history.canForward(viewA), false);
  assert.equal(history.back(viewA), null);

  // Jump A -> B records A
  assert.equal(history.recordJump(viewA, viewB), true);
  assert.equal(history.backCount, 1);
  assert.equal(history.canBack(viewB), true);

  // Back from B returns A and puts B on forward stack
  assert.deepEqual(history.back(viewB), viewA);
  assert.equal(history.backCount, 0);
  assert.equal(history.forwardCount, 1);
  assert.equal(history.canForward(viewA), true);

  // No-op jump does NOT clear forward stack
  assert.equal(history.recordJump(viewA, { centerX: 2, centerY: 1, scale: 1.002 }), false);
  assert.equal(history.forwardCount, 1);

  // Panning between back and forward preserves forward stack and records panned spot on back
  assert.deepEqual(history.forward(viewPanned), viewB);
  assert.equal(history.forwardCount, 0);
  assert.deepEqual(history.back(viewB), viewPanned);

  // Mark edge case: lone marked entry equal to current keeps canBack false and does not delete mark
  history.clear();
  assert.equal(history.mark(viewA), true);
  assert.equal(history.mark({ centerX: 1, centerY: 1, scale: 1.001 }), false);
  assert.equal(history.backCount, 1);
  assert.equal(history.isCurrentMarked(viewA), true);
  assert.equal(history.canBack(viewA), false);
  assert.equal(history.back(viewA), null);
  assert.equal(history.backCount, 1, 'calling back on lone marked view must keep the mark intact');

  // Once user pans away from the marked view, Back becomes available and returns to the mark
  assert.equal(history.canBack(viewPanned), true);
  assert.deepEqual(history.back(viewPanned), viewA);
  assert.deepEqual(history.forward(viewA), viewPanned);

  // Mark while standing on top of an older entry: Back skips redundant top and returns older entry
  history.clear();
  history.recordJump(viewA, viewB);
  assert.equal(history.mark(viewB), true);
  assert.equal(history.backCount, 2);
  assert.equal(history.canBack(viewB), true);
  assert.deepEqual(history.back(viewB), viewA);
  assert.deepEqual(history.forward(viewA), viewB);

  // Max entries trimming
  history.clear();
  const v1: ViewBookmark = { centerX: 0, centerY: 0, scale: 1 };
  const v2: ViewBookmark = { centerX: 100, centerY: 0, scale: 1 };
  const v3: ViewBookmark = { centerX: 200, centerY: 0, scale: 1 };
  const v4: ViewBookmark = { centerX: 300, centerY: 0, scale: 1 };
  const v5: ViewBookmark = { centerX: 400, centerY: 0, scale: 1 };
  history.recordJump(v1, v2);
  history.recordJump(v2, v3);
  history.recordJump(v3, v4);
  history.recordJump(v4, v5);
  assert.equal(history.backCount, 3);
  assert.deepEqual(history.back(v5), v4);
  assert.deepEqual(history.back(v4), v3);
  assert.deepEqual(history.back(v3), v2);
  assert.equal(history.back(v2), null);
  // Suppress unused warning check via using viewC
  assert.equal(history.mark(viewC), true);
});

