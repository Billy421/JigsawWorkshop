import { waitForPaint } from '../core/AsyncTask';

export interface LoadingOverlayStartOptions {
  title: string;
  subtitle?: string;
  stage?: string;
  /** Optional initial determinate progress in [0, 1]; omit/null for indeterminate. */
  progress?: number | null;
  /** Show immediately instead of waiting for the short flicker-avoidance delay. */
  immediate?: boolean;
}

export interface LoadingOverlayUpdateOptions {
  title?: string;
  subtitle?: string;
  stage?: string;
  /** Determinate progress in [0, 1], or null for indeterminate. */
  progress?: number | null;
}

const DEFAULT_SHOW_DELAY_MS = 120;

export class LoadingOverlay {
  private readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly progressEl: HTMLProgressElement;
  private readonly stageEl: HTMLElement;
  private readonly pctEl: HTMLElement;

  private active = false;
  private visible = false;
  private showTimer: number | undefined;
  private lastTitle = '';
  private lastSubtitle = '';
  private lastStage = '';
  private lastPctText = '';
  private lastProgressValue: number | null | undefined = undefined;

  constructor(private readonly onVisibilityChanged?: () => void) {
    this.root = document.getElementById('loading-overlay')!;
    this.titleEl = document.getElementById('loading-title')!;
    this.subtitleEl = document.getElementById('loading-subtitle')!;
    this.progressEl = document.getElementById('loading-progress') as HTMLProgressElement;
    this.stageEl = document.getElementById('loading-stage')!;
    this.pctEl = document.getElementById('loading-pct')!;
  }

  public isActive(): boolean {
    return this.active;
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public begin(options: LoadingOverlayStartOptions): void {
    this.clearShowTimer();
    const wasActive = this.active;
    this.active = true;

    this.applyContent({
      title: options.title,
      subtitle: options.subtitle ?? '',
      stage: options.stage ?? '',
      progress: options.progress ?? null,
    });

    if (options.immediate) {
      this.showNow();
    } else if (!this.visible) {
      this.showTimer = window.setTimeout(() => {
        this.showTimer = undefined;
        if (this.active) {
          this.showNow();
        }
      }, DEFAULT_SHOW_DELAY_MS);
    }

    if (!wasActive) {
      this.onVisibilityChanged?.();
    }
  }

  /**
   * Immediately reveals a pending (delayed) overlay and waits one paint frame so
   * the browser visibly renders it before heavy synchronous/chunked work begins.
   */
  public async ensureVisibleAndPaint(): Promise<void> {
    if (!this.active) return;
    if (!this.visible) {
      this.showNow();
    }
    await waitForPaint();
  }

  public update(options: LoadingOverlayUpdateOptions): void {
    if (!this.active) return;
    this.applyContent(options);
  }

  public end(): void {
    this.clearShowTimer();
    if (!this.active && !this.visible) return;
    this.active = false;
    this.visible = false;
    this.root.classList.add('hidden');
    this.root.setAttribute('aria-hidden', 'true');
    this.onVisibilityChanged?.();
  }

  private clearShowTimer(): void {
    if (this.showTimer !== undefined) {
      window.clearTimeout(this.showTimer);
      this.showTimer = undefined;
    }
  }

  private showNow(): void {
    this.clearShowTimer();
    if (this.visible) return;
    this.visible = true;
    this.root.classList.remove('hidden');
    this.root.removeAttribute('aria-hidden');
  }

  private applyContent(options: LoadingOverlayUpdateOptions): void {
    if (options.title !== undefined && options.title !== this.lastTitle) {
      this.lastTitle = options.title;
      this.titleEl.textContent = options.title;
    }

    if (options.subtitle !== undefined && options.subtitle !== this.lastSubtitle) {
      this.lastSubtitle = options.subtitle;
      this.subtitleEl.textContent = options.subtitle;
      this.subtitleEl.classList.toggle('hidden', options.subtitle.length === 0);
    }

    if (options.stage !== undefined && options.stage !== this.lastStage) {
      this.lastStage = options.stage;
      this.stageEl.textContent = options.stage;
    }

    if (options.progress !== undefined) {
      if (options.progress === null || !Number.isFinite(options.progress)) {
        if (this.lastProgressValue !== null) {
          this.lastProgressValue = null;
          this.progressEl.removeAttribute('value');
        }
        if (this.lastPctText !== '') {
          this.lastPctText = '';
          this.pctEl.textContent = '';
          this.pctEl.classList.add('hidden');
        }
      } else {
        const clamped = Math.max(0, Math.min(1, options.progress));
        const pct = Math.round(clamped * 100);
        if (this.lastProgressValue !== pct) {
          this.lastProgressValue = pct;
          this.progressEl.value = pct;
        }
        const pctText = `${pct} %`;
        if (this.lastPctText !== pctText) {
          this.lastPctText = pctText;
          this.pctEl.textContent = pctText;
          this.pctEl.classList.remove('hidden');
        }
      }
    }
  }
}
