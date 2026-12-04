import { Settings } from './Settings';

function decodeBase64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export class Sound {
  private static _ctx: AudioContext | null = null;
  private static _buffer: AudioBuffer | null = null;
  private static _loading = false;

  public static async preload(): Promise<void> {
    if (this._buffer || this._loading) return;
    this._loading = true;
    try {
      const ctx = this.getContext();
      const embeddedB64 = (globalThis as { __JIGSAW_CLICK_WAV_B64__?: string }).__JIGSAW_CLICK_WAV_B64__;
      if (embeddedB64) {
        this._buffer = await ctx.decodeAudioData(decodeBase64ToArrayBuffer(embeddedB64));
        return;
      }
      const resp = await fetch('./click1.wav');
      if (resp.ok) {
        const arr = await resp.arrayBuffer();
        this._buffer = await ctx.decodeAudioData(arr);
      }
    } catch {
      // fallback to synthesized click
    } finally {
      this._loading = false;
    }
  }

  private static getContext(): AudioContext {
    if (!this._ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this._ctx = new AudioCtx();
    }
    if (this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  public static click(volumeOverride?: number, style: 'cardboard' | 'wood' = 'cardboard'): void {
    const rawVolume = volumeOverride !== undefined ? volumeOverride : Settings.instance.effectiveClickVolume;
    const volume = Number.isFinite(rawVolume) ? Math.max(0, Math.min(1, rawVolume)) : 0;
    if (volume <= 0) return;

    try {
      const ctx = this.getContext();
      if (style === 'wood') {
        const t0 = ctx.currentTime;
        const bodyOsc = ctx.createOscillator();
        const bodyGain = ctx.createGain();
        bodyOsc.type = 'triangle';
        bodyOsc.frequency.setValueAtTime(520, t0);
        bodyOsc.frequency.exponentialRampToValueAtTime(250, t0 + 0.055);
        bodyGain.gain.setValueAtTime(0.32 * volume, t0);
        bodyGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), t0 + 0.06);
        bodyOsc.connect(bodyGain);
        bodyGain.connect(ctx.destination);
        bodyOsc.start(t0);
        bodyOsc.stop(t0 + 0.065);

        const tapOsc = ctx.createOscillator();
        const tapGain = ctx.createGain();
        tapOsc.type = 'sine';
        tapOsc.frequency.setValueAtTime(1180, t0);
        tapOsc.frequency.exponentialRampToValueAtTime(620, t0 + 0.032);
        tapGain.gain.setValueAtTime(0.16 * volume, t0);
        tapGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), t0 + 0.035);
        tapOsc.connect(tapGain);
        tapGain.connect(ctx.destination);
        tapOsc.start(t0);
        tapOsc.stop(t0 + 0.04);
        return;
      }

      if (this._buffer) {
        const src = ctx.createBufferSource();
        const gain = ctx.createGain();
        src.buffer = this._buffer;
        gain.gain.setValueAtTime(volume, ctx.currentTime);
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(0);
        return;
      }
      // Fallback: short crisp click
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(900, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 0.04);
      gain.gain.setValueAtTime(0.25 * volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), ctx.currentTime + 0.045);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.05);
    } catch {
      // audio blocked before user gesture
    }
  }
}
