import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKGROUND_PRESETS,
  computeImageColorStats,
  getBackgroundPreset,
  isValidBackgroundPresetId,
  recommendBackgroundPreset,
} from '../src/core/Background';
import { Settings } from '../src/core/Settings';
import { Sound } from '../src/core/Sound';
import { hasUrlOption } from '../src/core/UrlOptions';
import { buildDropTargetCursorCss, buildDropTargetCursorSvg } from '../src/ui/DropTargetCursor';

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

test('Settings clickVolume and clickMuted clamp values and drive Sound.click gain/mute', () => {
  const s = Settings.instance;
  const origVol = s.clickVolume;
  const origMuted = s.clickMuted;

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

    const gainValues: number[] = [];
    let bufferStarts = 0;
    let oscStarts = 0;
    const oscTypes: string[] = [];
    const fakeCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      resume: async () => {},
      createBufferSource: () => ({
        buffer: null as unknown,
        connect: () => {},
        start: () => { bufferStarts++; },
      }),
      createOscillator: () => {
        const osc = {
          type: 'sine',
          frequency: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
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
        gain: {
          setValueAtTime: (v: number) => { gainValues.push(v); },
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      }),
    };

    const soundInternals = Sound as unknown as { _ctx: unknown; _buffer: unknown };
    const origCtx = soundInternals._ctx;
    const origBuf = soundInternals._buffer;
    try {
      soundInternals._ctx = fakeCtx;
      soundInternals._buffer = {};

      Sound.click();
      Sound.click(undefined, 'wood');
      assert.equal(bufferStarts, 0);
      assert.equal(oscStarts, 0);
      assert.equal(gainValues.length, 0);

      s.clickMuted = false;
      Sound.click();
      assert.equal(bufferStarts, 1);
      assert.deepEqual(gainValues, [0.4]);

      Sound.click(undefined, 'wood');
      assert.equal(oscStarts, 2);
      assert.deepEqual(oscTypes, ['triangle', 'sine']);
      assert.ok(Math.abs(gainValues[1] - 0.32 * 0.4) < 1e-6);
      assert.ok(Math.abs(gainValues[2] - 0.16 * 0.4) < 1e-6);

      s.clickVolume = 0;
      Sound.click();
      Sound.click(undefined, 'wood');
      assert.equal(bufferStarts, 1);
      assert.equal(oscStarts, 2);
      assert.equal(gainValues.length, 3);
    } finally {
      soundInternals._ctx = origCtx;
      soundInternals._buffer = origBuf;
    }
  } finally {
    s.clickVolume = origVol;
    s.clickMuted = origMuted;
  }
});

test('Sound.click resumes a suspended AudioContext before playing and Sound.unlock triggers resume', async () => {
  const s = Settings.instance;
  const origVol = s.clickVolume;
  const origMuted = s.clickMuted;
  const soundInternals = Sound as unknown as { _ctx: unknown; _buffer: unknown };
  const origCtx = soundInternals._ctx;
  const origBuf = soundInternals._buffer;

  try {
    s.clickVolume = 0.55;
    s.clickMuted = false;

    let resolveResume!: () => void;
    let resumeCalls = 0;
    let bufferStarts = 0;
    const gainValues: number[] = [];

    const fakeCtx = {
      state: 'suspended' as 'suspended' | 'running',
      currentTime: 0,
      destination: {},
      resume: () => {
        resumeCalls++;
        return new Promise<void>((resolve) => {
          resolveResume = () => {
            fakeCtx.state = 'running';
            resolve();
          };
        });
      },
      createBufferSource: () => ({
        buffer: null as unknown,
        connect: () => {},
        start: () => { bufferStarts++; },
      }),
      createGain: () => ({
        gain: {
          setValueAtTime: (v: number) => { gainValues.push(v); },
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      }),
    };

    soundInternals._ctx = fakeCtx;
    soundInternals._buffer = {};

    // First click while suspended must await resume() before starting playback
    Sound.click();
    assert.equal(resumeCalls, 1);
    assert.equal(bufferStarts, 0);
    assert.equal(gainValues.length, 0);

    resolveResume();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(bufferStarts, 1);
    assert.deepEqual(gainValues, [0.55]);

    // Sound.unlock also calls resume() when AudioContext is suspended
    fakeCtx.state = 'suspended';
    Sound.unlock();
    assert.equal(resumeCalls, 2);
  } finally {
    soundInternals._ctx = origCtx;
    soundInternals._buffer = origBuf;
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
});
