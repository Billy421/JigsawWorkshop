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

  public static click(): void {
    try {
      const ctx = this.getContext();
      if (this._buffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._buffer;
        src.connect(ctx.destination);
        src.start(0);
        return;
      }
      // Fallback: short crisp click
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(900, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 0.04);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.05);
    } catch {
      // audio blocked before user gesture
    }
  }
}
