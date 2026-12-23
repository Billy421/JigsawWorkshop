import { Settings } from './Settings';

export type ClickSoundStyle = 'cardboard' | 'wood';

export class Sound {
  private static _ctx: AudioContext | null = null;
  private static _noiseBuffer: AudioBuffer | null = null;
  private static _noiseBufferCtx: AudioContext | null = null;
  private static _unlockListenersAttached = false;
  private static readonly _unlockEvents = ['pointerdown', 'mousedown', 'touchstart', 'keydown'] as const;
  private static readonly _onUserGesture = () => {
    Sound.unlock();
  };

  private static attachUnlockListeners(): void {
    if (this._unlockListenersAttached || typeof window === 'undefined') return;
    this._unlockListenersAttached = true;
    for (const evt of this._unlockEvents) {
      window.addEventListener(evt, this._onUserGesture, { capture: true, passive: true });
    }
  }

  private static removeUnlockListeners(): void {
    if (!this._unlockListenersAttached || typeof window === 'undefined') return;
    this._unlockListenersAttached = false;
    for (const evt of this._unlockEvents) {
      window.removeEventListener(evt, this._onUserGesture, { capture: true });
    }
  }

  public static async preload(): Promise<void> {
    this.attachUnlockListeners();
  }

  public static unlock(): void {
    try {
      const ctx = this.getContext();
      if (ctx.state === 'running') {
        this.removeUnlockListeners();
      } else if (ctx.state === 'suspended') {
        ctx.resume()
          .then(() => {
            if (this._ctx?.state === 'running') {
              this.removeUnlockListeners();
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore unlock errors when audio is unavailable
    }
  }

  private static getContext(): AudioContext {
    if (!this._ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this._ctx = new AudioCtx();
    }
    return this._ctx;
  }

  private static getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this._noiseBuffer && this._noiseBufferCtx === ctx) {
      return this._noiseBuffer;
    }
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.max(1, Math.floor(sampleRate * 0.035));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._noiseBuffer = buffer;
    this._noiseBufferCtx = ctx;
    return buffer;
  }

  private static playOnContext(ctx: AudioContext, volume: number, style: ClickSoundStyle): void {
    try {
      const t0 = ctx.currentTime;
      const jitter = 0.96 + Math.random() * 0.08;

      if (style === 'wood') {
        const bodyOsc = ctx.createOscillator();
        const bodyGain = ctx.createGain();
        bodyOsc.type = 'triangle';
        bodyOsc.frequency.setValueAtTime(520 * jitter, t0);
        bodyOsc.frequency.exponentialRampToValueAtTime(250 * jitter, t0 + 0.055);
        bodyGain.gain.setValueAtTime(0.32 * volume, t0);
        bodyGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), t0 + 0.06);
        bodyOsc.connect(bodyGain);
        bodyGain.connect(ctx.destination);
        bodyOsc.start(t0);
        bodyOsc.stop(t0 + 0.065);

        const tapOsc = ctx.createOscillator();
        const tapGain = ctx.createGain();
        tapOsc.type = 'sine';
        tapOsc.frequency.setValueAtTime(1180 * jitter, t0);
        tapOsc.frequency.exponentialRampToValueAtTime(620 * jitter, t0 + 0.032);
        tapGain.gain.setValueAtTime(0.16 * volume, t0);
        tapGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), t0 + 0.035);
        tapOsc.connect(tapGain);
        tapGain.connect(ctx.destination);
        tapOsc.start(t0);
        tapOsc.stop(t0 + 0.04);
        return;
      }

      // Cardboard click: dry paper-edge friction + soft damped body + subtle snap impulse
      if (typeof ctx.createBuffer === 'function' && typeof ctx.createBiquadFilter === 'function') {
        const noiseSrc = ctx.createBufferSource();
        noiseSrc.buffer = this.getNoiseBuffer(ctx);

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1800 * jitter, t0);
        filter.Q.setValueAtTime(1.4, t0);

        const noiseGain = ctx.createGain();
        noiseGain.gain.setValueAtTime(0.0001, t0);
        noiseGain.gain.linearRampToValueAtTime(0.18 * volume, t0 + 0.003);
        noiseGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), t0 + 0.028);

        noiseSrc.connect(filter);
        filter.connect(noiseGain);
        noiseGain.connect(ctx.destination);
        noiseSrc.start(t0);
        noiseSrc.stop(t0 + 0.032);
      }

      const bodyOsc = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      bodyOsc.type = 'sine';
      bodyOsc.frequency.setValueAtTime(280 * jitter, t0);
      bodyOsc.frequency.exponentialRampToValueAtTime(115 * jitter, t0 + 0.035);
      bodyGain.gain.setValueAtTime(0.24 * volume, t0);
      bodyGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), t0 + 0.04);
      bodyOsc.connect(bodyGain);
      bodyGain.connect(ctx.destination);
      bodyOsc.start(t0);
      bodyOsc.stop(t0 + 0.045);

      const tSnap = t0 + 0.005;
      const snapOsc = ctx.createOscillator();
      const snapGain = ctx.createGain();
      snapOsc.type = 'triangle';
      snapOsc.frequency.setValueAtTime(700 * jitter, tSnap);
      snapOsc.frequency.exponentialRampToValueAtTime(320 * jitter, tSnap + 0.014);
      snapGain.gain.setValueAtTime(0.1 * volume, tSnap);
      snapGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.001 * volume), tSnap + 0.016);
      snapOsc.connect(snapGain);
      snapGain.connect(ctx.destination);
      snapOsc.start(tSnap);
      snapOsc.stop(tSnap + 0.02);
    } catch {
      // audio blocked before user gesture
    }
  }

  public static click(volumeOverride?: number, style: ClickSoundStyle = 'cardboard'): void {
    const rawVolume = volumeOverride !== undefined ? volumeOverride : Settings.instance.effectiveClickVolume;
    const volume = Number.isFinite(rawVolume) ? Math.max(0, Math.min(1, rawVolume)) : 0;
    if (volume <= 0) return;

    try {
      const ctx = this.getContext();
      if (ctx.state === 'suspended') {
        ctx.resume()
          .then(() => {
            if (this._ctx?.state === 'running') {
              this.removeUnlockListeners();
            }
            this.playOnContext(ctx, volume, style);
          })
          .catch(() => {});
        return;
      }
      this.playOnContext(ctx, volume, style);
    } catch {
      // audio blocked before user gesture
    }
  }

  private static playCompleteOnContext(ctx: AudioContext, volume: number, style: ClickSoundStyle): void {
    try {
      const t0 = ctx.currentTime + 0.12;
      const minGain = Math.max(0.0001, 0.0008 * volume);

      if (style === 'wood') {
        let dest: AudioNode = ctx.destination;
        if (typeof ctx.createBiquadFilter === 'function') {
          const filter = ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(1900, t0);
          filter.Q.setValueAtTime(0.7, t0);
          filter.connect(ctx.destination);
          dest = filter;
        }

        const freqs = [349.23, 440.0, 523.25, 698.46];
        const durations = [0.85, 0.92, 1.0, 1.25];
        for (let i = 0; i < freqs.length; i++) {
          const freq = freqs[i];
          const dur = durations[i];
          const noteT = t0 + i * 0.095;

          const bodyOsc = ctx.createOscillator();
          const bodyGain = ctx.createGain();
          bodyOsc.type = 'triangle';
          bodyOsc.frequency.setValueAtTime(freq, noteT);
          bodyGain.gain.setValueAtTime(0.0001, noteT);
          bodyGain.gain.linearRampToValueAtTime(0.19 * volume, noteT + 0.008);
          bodyGain.gain.exponentialRampToValueAtTime(minGain, noteT + dur);
          bodyOsc.connect(bodyGain);
          bodyGain.connect(dest);
          bodyOsc.start(noteT);
          bodyOsc.stop(noteT + dur + 0.04);

          const malletOsc = ctx.createOscillator();
          const malletGain = ctx.createGain();
          malletOsc.type = 'sine';
          malletOsc.frequency.setValueAtTime(freq * 3.98, noteT);
          malletGain.gain.setValueAtTime(0.0001, noteT);
          malletGain.gain.linearRampToValueAtTime(0.055 * volume, noteT + 0.003);
          malletGain.gain.exponentialRampToValueAtTime(minGain, noteT + 0.055);
          malletOsc.connect(malletGain);
          malletGain.connect(dest);
          malletOsc.start(noteT);
          malletOsc.stop(noteT + 0.07);
        }
        return;
      }

      // Cardboard completion: warm C-major celesta/chime arpeggio
      const rootOsc = ctx.createOscillator();
      const rootGain = ctx.createGain();
      rootOsc.type = 'sine';
      rootOsc.frequency.setValueAtTime(261.63, t0);
      rootGain.gain.setValueAtTime(0.0001, t0);
      rootGain.gain.linearRampToValueAtTime(0.085 * volume, t0 + 0.025);
      rootGain.gain.exponentialRampToValueAtTime(minGain, t0 + 1.45);
      rootOsc.connect(rootGain);
      rootGain.connect(ctx.destination);
      rootOsc.start(t0);
      rootOsc.stop(t0 + 1.5);

      const freqs = [523.25, 659.25, 783.99, 1046.5];
      const durations = [0.95, 1.05, 1.15, 1.45];
      for (let i = 0; i < freqs.length; i++) {
        const freq = freqs[i];
        const dur = durations[i];
        const noteT = t0 + i * 0.09;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, noteT);
        gain.gain.setValueAtTime(0.0001, noteT);
        gain.gain.linearRampToValueAtTime(0.145 * volume, noteT + 0.012);
        gain.gain.exponentialRampToValueAtTime(minGain, noteT + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(noteT);
        osc.stop(noteT + dur + 0.04);

        const overOsc = ctx.createOscillator();
        const overGain = ctx.createGain();
        overOsc.type = 'sine';
        overOsc.frequency.setValueAtTime(freq * 2, noteT);
        overGain.gain.setValueAtTime(0.0001, noteT);
        overGain.gain.linearRampToValueAtTime(0.03 * volume, noteT + 0.01);
        overGain.gain.exponentialRampToValueAtTime(minGain, noteT + dur * 0.45);
        overOsc.connect(overGain);
        overGain.connect(ctx.destination);
        overOsc.start(noteT);
        overOsc.stop(noteT + dur * 0.45 + 0.04);
      }
    } catch {
      // audio blocked before user gesture
    }
  }

  public static complete(volumeOverride?: number, style: ClickSoundStyle = 'cardboard'): void {
    const rawVolume = volumeOverride !== undefined ? volumeOverride : Settings.instance.effectiveClickVolume;
    const volume = Number.isFinite(rawVolume) ? Math.max(0, Math.min(1, rawVolume)) : 0;
    if (volume <= 0) return;

    try {
      const ctx = this.getContext();
      if (ctx.state === 'suspended') {
        ctx.resume()
          .then(() => {
            if (this._ctx?.state === 'running') {
              this.removeUnlockListeners();
            }
            this.playCompleteOnContext(ctx, volume, style);
          })
          .catch(() => {});
        return;
      }
      this.playCompleteOnContext(ctx, volume, style);
    } catch {
      // audio blocked before user gesture
    }
  }
}
