import { Settings } from './Settings';

export type ClickSoundStyle = 'cardboard' | 'wood';

export class Sound {
  private static _ctx: AudioContext | null = null;
  private static _trackedCtx: AudioContext | null = null;
  private static _noiseBuffer: AudioBuffer | null = null;
  private static _noiseBufferCtx: AudioContext | null = null;
  private static _silentBuffer: AudioBuffer | null = null;
  private static _silentBufferCtx: AudioContext | null = null;
  private static _listenersAttached = false;
  private static _contextStale = false;
  private static _needsWakeCheck = false;
  private static _lastRunningWallMs = 0;
  private static _lastRunningAudioTime = 0;
  private static _lastRecoveryStartWallMs = 0;
  private static _lastRecoveryCompleteWallMs = 0;
  private static _lastRecreateWallMs = 0;
  private static _lastAudioActivityWallMs = 0;
  private static _lastPrimeWallMs = 0;
  private static _lastGestureWallMs = 0;
  private static _pendingResume: { ctx: AudioContext; promise: Promise<AudioContext | null> } | null = null;
  private static _livenessTimer: ReturnType<typeof setTimeout> | null = null;

  private static _now: () => number = () => Date.now();
  private static _resumeTimeoutMs = 350;
  private static _livenessProbeDelayMs = 200;

  private static readonly _unlockEvents = ['pointerdown', 'mousedown', 'touchstart', 'keydown'] as const;
  private static readonly _onUserGesture = () => {
    Sound.onUserGesture();
  };
  private static readonly _onWake = () => {
    Sound.onWakeEvent();
  };
  private static readonly _onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      Sound.onWakeEvent();
    }
  };
  private static readonly _onDeviceChange = () => {
    Sound.onDeviceChange();
  };

  private static attachLifecycleListeners(): void {
    if (this._listenersAttached || typeof window === 'undefined') return;
    this._listenersAttached = true;

    for (const evt of this._unlockEvents) {
      window.addEventListener(evt, this._onUserGesture, { capture: true, passive: true });
    }
    window.addEventListener('focus', this._onWake);
    window.addEventListener('pageshow', this._onWake);

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }

    try {
      const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
      if (mediaDevices && typeof mediaDevices.addEventListener === 'function') {
        mediaDevices.addEventListener('devicechange', this._onDeviceChange);
      }
    } catch {
      // ignore unavailable mediaDevices in restricted environments
    }
  }

  private static clearLivenessProbe(): void {
    if (this._livenessTimer !== null) {
      clearTimeout(this._livenessTimer);
      this._livenessTimer = null;
    }
  }

  private static getAudioContextCtor(): (new () => AudioContext) | null {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    return w.AudioContext || w.webkitAudioContext || null;
  }

  private static syncTrackedContext(ctx: AudioContext | null): void {
    if (this._trackedCtx === ctx) return;

    this.clearLivenessProbe();
    if (this._pendingResume && this._pendingResume.ctx !== ctx) {
      this._pendingResume = null;
    }

    this._trackedCtx = ctx;
    this._contextStale = false;
    this._lastRunningWallMs = 0;
    this._lastRunningAudioTime = 0;

    if (!ctx) return;

    const now = this._now();
    if (typeof ctx.addEventListener === 'function') {
      ctx.addEventListener('statechange', () => {
        if (this._ctx !== ctx) return;
        const t = this._now();
        const state = ctx.state as string;
        if (state === 'running') {
          this._lastRunningWallMs = t;
          this._lastRunningAudioTime = ctx.currentTime;
          this._lastRecoveryCompleteWallMs = t;
        } else if (state === 'closed') {
          this._contextStale = true;
          this._lastRunningWallMs = 0;
        } else {
          this._needsWakeCheck = true;
          this._lastRunningWallMs = 0;
        }
      });
    }

    if ((ctx.state as string) === 'running') {
      this._lastRunningWallMs = now;
      this._lastRunningAudioTime = ctx.currentTime;
    }
  }

  private static isClockStaleOrDrifted(ctx: AudioContext, now: number): boolean {
    if ((ctx.state as string) !== 'running' || this._lastRunningWallMs <= 0) {
      return false;
    }

    const wallDeltaSec = (now - this._lastRunningWallMs) / 1000;
    if (wallDeltaSec < 0) {
      this._lastRunningWallMs = now;
      this._lastRunningAudioTime = ctx.currentTime;
      return false;
    }

    const audioDeltaSec = ctx.currentTime - this._lastRunningAudioTime;

    // Standby / pause drift: wall clock jumped far ahead of the audio hardware clock
    if (wallDeltaSec >= 2.0 && wallDeltaSec - audioDeltaSec >= 1.5) {
      return true;
    }

    // Frozen clock: context reports 'running' but currentTime hasn't advanced
    if (now - this._lastRecoveryStartWallMs >= 500 && wallDeltaSec >= 0.35 && audioDeltaSec <= 0.001) {
      return true;
    }

    if (audioDeltaSec > 0.001) {
      this._lastRunningWallMs = now;
      this._lastRunningAudioTime = ctx.currentTime;
    }
    return false;
  }

  private static shouldRecreate(ctx: AudioContext, now: number, canRecreate: boolean): boolean {
    if ((ctx.state as string) === 'closed') return canRecreate;
    if (!canRecreate) return false;
    if (this._lastRecreateWallMs > 0 && now - this._lastRecreateWallMs < 1500) {
      return false;
    }
    return this._contextStale || this.isClockStaleOrDrifted(ctx, now);
  }

  private static recreateContext(now: number): AudioContext | null {
    const AudioCtx = this.getAudioContextCtor();
    if (!AudioCtx) return this._ctx;

    const oldCtx = this._ctx;
    if (oldCtx) {
      try {
        const res = oldCtx.close?.();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // ignore close errors on stale context
      }
    }

    this._noiseBuffer = null;
    this._noiseBufferCtx = null;
    this._silentBuffer = null;
    this._silentBufferCtx = null;
    this.clearLivenessProbe();
    this._pendingResume = null;

    const newCtx = new AudioCtx();
    this._ctx = newCtx;
    this.syncTrackedContext(newCtx);

    this._lastRecreateWallMs = now;
    this._lastRecoveryStartWallMs = now;
    this._contextStale = false;
    this._needsWakeCheck = false;
    if ((newCtx.state as string) === 'running') {
      this._lastRecoveryCompleteWallMs = now;
    }
    return newCtx;
  }

  private static primeContext(ctx: AudioContext): void {
    const now = this._now();
    if (this._lastPrimeWallMs > 0 && now - this._lastPrimeWallMs < 500) return;
    if (typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') return;

    try {
      let buffer = this._silentBuffer;
      if (!buffer || this._silentBufferCtx !== ctx) {
        const sampleRate = ctx.sampleRate || 44100;
        const length = Math.max(1, Math.floor(sampleRate * 0.05));
        buffer = ctx.createBuffer(1, length, sampleRate);
        this._silentBuffer = buffer;
        this._silentBufferCtx = ctx;
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(ctx.currentTime);
      this._lastPrimeWallMs = now;
    } catch {
      // ignore priming errors
    }
  }

  private static scheduleLivenessProbe(ctx: AudioContext): void {
    if (this._livenessTimer !== null) return;
    if ((ctx.state as string) !== 'running') return;
    if (this.getAudioContextCtor() === null) return;

    const startAudioTime = ctx.currentTime;
    const timer = setTimeout(() => {
      this._livenessTimer = null;
      if (this._ctx !== ctx || (ctx.state as string) !== 'running') return;
      if (ctx.currentTime <= startAudioTime + 0.001) {
        this._contextStale = true;
      } else {
        this._lastRunningWallMs = this._now();
        this._lastRunningAudioTime = ctx.currentTime;
        this._needsWakeCheck = false;
      }
    }, this._livenessProbeDelayMs);
    (timer as unknown as { unref?: () => void })?.unref?.();
    this._livenessTimer = timer;
  }

  private static resumeAndRun(
    ctx: AudioContext,
    allowRecreate: boolean,
    onReady?: (readyCtx: AudioContext) => void
  ): Promise<AudioContext | null> {
    if (this._pendingResume && this._pendingResume.ctx === ctx) {
      return this._pendingResume.promise.then((readyCtx) => {
        if (readyCtx && onReady) onReady(readyCtx);
        return readyCtx;
      });
    }

    const startNow = this._now();
    this._lastRecoveryStartWallMs = startNow;

    let settled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let resolvePending!: (result: AudioContext | null) => void;

    const promise = new Promise<AudioContext | null>((resolve) => {
      resolvePending = resolve;
    });

    const entry = { ctx, promise };
    this._pendingResume = entry;

    const finish = (readyCtx: AudioContext | null): void => {
      if (settled) return;
      settled = true;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (this._pendingResume === entry) {
        this._pendingResume = null;
      }
      resolvePending(readyCtx);
      if (readyCtx && onReady) {
        onReady(readyCtx);
      }
    };

    const fallbackRecreate = (): void => {
      if (settled) return;
      if (this._ctx !== ctx) {
        finish(this._ctx);
        return;
      }
      if (!allowRecreate || !this.getAudioContextCtor()) {
        this._contextStale = true;
        finish(null);
        return;
      }
      try {
        const fresh = this.recreateContext(this._now());
        if (!fresh) {
          finish(null);
          return;
        }
        if ((fresh.state as string) === 'running') {
          this._lastRecoveryCompleteWallMs = this._now();
          finish(fresh);
          return;
        }
        // Try resuming the freshly created context once
        const resumeRes = fresh.resume();
        if (resumeRes && typeof resumeRes.then === 'function') {
          resumeRes.then(
            () => {
              if (this._ctx === fresh && (fresh.state as string) === 'running') {
                this._lastRunningWallMs = this._now();
                this._lastRunningAudioTime = fresh.currentTime;
                this._lastRecoveryCompleteWallMs = this._now();
                finish(fresh);
              } else {
                finish(null);
              }
            },
            () => finish(null)
          );
        } else {
          finish(null);
        }
      } catch {
        finish(null);
      }
    };

    const timer = setTimeout(() => {
      timeoutId = null;
      fallbackRecreate();
    }, this._resumeTimeoutMs);
    (timer as unknown as { unref?: () => void })?.unref?.();
    timeoutId = timer;

    try {
      const resumePromise = ctx.resume();
      resumePromise.then(
        () => {
          if (settled) return;
          if (this._ctx !== ctx) {
            finish(this._ctx);
            return;
          }
          if ((ctx.state as string) === 'running') {
            const doneNow = this._now();
            this._lastRunningWallMs = doneNow;
            this._lastRunningAudioTime = ctx.currentTime;
            this._lastRecoveryCompleteWallMs = doneNow;
            this._contextStale = false;
            this._needsWakeCheck = false;
            finish(ctx);
          } else {
            fallbackRecreate();
          }
        },
        () => {
          fallbackRecreate();
        }
      );
    } catch {
      fallbackRecreate();
    }

    return promise;
  }

  private static onDeviceChange(): void {
    if (this._ctx !== null) {
      this._contextStale = true;
      this._needsWakeCheck = true;
    }
  }

  private static onWakeEvent(): void {
    this._needsWakeCheck = true;
    const ctx = this._ctx;
    if (!ctx) return;

    this.syncTrackedContext(ctx);
    const now = this._now();
    const state = ctx.state as string;
    if (state === 'closed') {
      this._contextStale = true;
    } else if (state !== 'running') {
      this.resumeAndRun(ctx, false);
    } else if (this.isClockStaleOrDrifted(ctx, now)) {
      this._contextStale = true;
    } else {
      this.scheduleLivenessProbe(ctx);
    }
  }

  private static onUserGesture(): void {
    const now = this._now();
    if (this._lastGestureWallMs > 0 && now - this._lastGestureWallMs < 50) {
      return;
    }
    this._lastGestureWallMs = now;
    if (!this._ctx && Settings.instance.effectiveClickVolume <= 0) {
      return;
    }
    this.unlockInternal(true);
  }

  private static unlockInternal(allowIdlePrime: boolean): void {
    try {
      let ctx = this.getContext();
      this.syncTrackedContext(ctx);
      const now = this._now();
      const canRecreate = this.getAudioContextCtor() !== null;
      let recreated = false;

      if (this.shouldRecreate(ctx, now, canRecreate)) {
        const fresh = this.recreateContext(now);
        if (fresh) {
          ctx = fresh;
          recreated = true;
        }
      }

      if ((ctx.state as string) !== 'running') {
        this.resumeAndRun(ctx, true, (readyCtx) => {
          this.primeContext(readyCtx);
          this.scheduleLivenessProbe(readyCtx);
        });
      } else if (
        recreated ||
        this._needsWakeCheck ||
        (allowIdlePrime && this._lastAudioActivityWallMs > 0 && now - this._lastAudioActivityWallMs >= 10000)
      ) {
        this._needsWakeCheck = false;
        this.primeContext(ctx);
        this.scheduleLivenessProbe(ctx);
      }
    } catch {
      // ignore unlock errors when audio is unavailable
    }
  }

  private static playWithRecovery(playFn: (ctx: AudioContext, startDelay: number) => void): void {
    try {
      let ctx = this.getContext();
      this.syncTrackedContext(ctx);
      const now = this._now();
      const canRecreate = this.getAudioContextCtor() !== null;
      let recovered = false;

      if (this.shouldRecreate(ctx, now, canRecreate)) {
        const fresh = this.recreateContext(now);
        if (fresh) {
          ctx = fresh;
          recovered = true;
        }
      }

      if ((ctx.state as string) === 'running') {
        const leadIn = recovered || (this._lastRecoveryCompleteWallMs > 0 && now - this._lastRecoveryCompleteWallMs < 250)
          ? 0.04
          : 0;
        this._lastAudioActivityWallMs = now;
        playFn(ctx, leadIn);
        if (this._needsWakeCheck) {
          this.scheduleLivenessProbe(ctx);
        }
        return;
      }

      this.resumeAndRun(ctx, true, (readyCtx) => {
        this._lastAudioActivityWallMs = this._now();
        playFn(readyCtx, 0.04);
      });
    } catch {
      // audio blocked before user gesture
    }
  }

  public static async preload(): Promise<void> {
    this.attachLifecycleListeners();
  }

  public static unlock(): void {
    this.attachLifecycleListeners();
    this.unlockInternal(false);
  }

  private static getContext(): AudioContext {
    this.attachLifecycleListeners();
    if (!this._ctx) {
      const AudioCtx = this.getAudioContextCtor();
      if (!AudioCtx) {
        throw new Error('AudioContext is not available');
      }
      this._ctx = new AudioCtx();
    }
    this.syncTrackedContext(this._ctx);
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

  private static playOnContext(ctx: AudioContext, volume: number, style: ClickSoundStyle, startDelay = 0): void {
    try {
      const t0 = ctx.currentTime + Math.max(0, startDelay);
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

    this.playWithRecovery((ctx, startDelay) => {
      this.playOnContext(ctx, volume, style, startDelay);
    });
  }

  private static playCompleteOnContext(ctx: AudioContext, volume: number, style: ClickSoundStyle, startDelay = 0): void {
    try {
      const t0 = ctx.currentTime + 0.12 + Math.max(0, startDelay);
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

    this.playWithRecovery((ctx, startDelay) => {
      this.playCompleteOnContext(ctx, volume, style, startDelay);
    });
  }
}
