import { Settings } from '../core/Settings';
import { ClickSoundStyle, Sound } from '../core/Sound';
import { t } from '../i18n';
import { computeAnchoredPopoverPosition } from './PopoverPosition';

export interface SoundPopoverCallbacks {
  onBeforeOpen: () => void;
  getClickStyle?: () => ClickSoundStyle;
}

export class SoundPopover {
  private readonly segment = document.getElementById('sound-segment')!;
  private readonly btnMute = document.getElementById('btn-sound-mute') as HTMLButtonElement;
  private readonly btnVolume = document.getElementById('btn-sound-volume') as HTMLButtonElement;
  private readonly popover = document.getElementById('sound-popover')!;
  private readonly closeBtn = document.getElementById('btn-sound-close')!;
  private readonly chkEnabled = document.getElementById('chk-sound-enabled') as HTMLInputElement;
  private readonly slider = document.getElementById('sound-volume-slider') as HTMLInputElement;
  private readonly btnTest = document.getElementById('btn-sound-test') as HTMLButtonElement;
  private readonly labelEl = document.getElementById('sound-volume-label');
  private readonly pctEl = document.getElementById('sound-popover-pct');

  private lastAudibleClickVolume = 1;

  constructor(private readonly callbacks: SoundPopoverCallbacks) {
    if (Settings.instance.clickVolume > 0) {
      this.lastAudibleClickVolume = Settings.instance.clickVolume;
    }
    this.initEvents();
    this.refresh();
  }

  public open(): void {
    this.callbacks.onBeforeOpen();
    this.refresh();
    const rect = this.segment.getBoundingClientRect();
    this.popover.classList.remove('hidden');
    const popoverWidth = this.popover.offsetWidth || 248;
    const pos = computeAnchoredPopoverPosition(rect, popoverWidth, window.innerWidth);
    this.popover.style.left = `${pos.left}px`;
    this.popover.style.right = 'auto';
    this.popover.style.top = `${pos.top}px`;
    this.btnVolume.setAttribute('aria-expanded', 'true');
  }

  public close(): void {
    this.popover.classList.add('hidden');
    this.btnVolume.setAttribute('aria-expanded', 'false');
  }

  public isOpen(): boolean {
    return !this.popover.classList.contains('hidden');
  }

  public refresh(): void {
    const settings = Settings.instance;
    const eff = settings.effectiveClickVolume;
    const isMuted = eff <= 0;
    const effPct = Math.round(eff * 100);
    const savedPct = Math.round(settings.clickVolume * 100);

    this.segment.classList.toggle('is-muted', isMuted);
    this.segment.classList.toggle('is-low', !isMuted && eff < 0.5);

    this.btnMute.setAttribute('aria-pressed', String(isMuted));
    this.btnMute.title = isMuted
      ? t('sound.unmuteTooltip')
      : t('sound.muteTooltip');

    if (this.labelEl) this.labelEl.textContent = isMuted ? t('common.off') : `${effPct} %`;
    this.chkEnabled.checked = !isMuted;
    this.slider.value = String(settings.clickMuted ? savedPct : effPct);
    this.slider.classList.toggle('is-muted', isMuted);
    if (this.pctEl) this.pctEl.textContent = isMuted ? t('common.off') : `${effPct} %`;
    this.btnTest.disabled = isMuted;
  }

  private getClickStyle(): ClickSoundStyle {
    return this.callbacks.getClickStyle?.() ?? 'cardboard';
  }

  private setSoundEnabled(enabled: boolean): void {
    if (enabled) {
      Settings.instance.clickMuted = false;
      if (Settings.instance.clickVolume <= 0) {
        Settings.instance.clickVolume = this.lastAudibleClickVolume > 0 ? this.lastAudibleClickVolume : 0.5;
      }
    } else {
      if (Settings.instance.clickVolume > 0) {
        this.lastAudibleClickVolume = Settings.instance.clickVolume;
      }
      Settings.instance.clickMuted = true;
    }
    this.refresh();
  }

  private initEvents(): void {
    this.btnMute.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setSoundEnabled(Settings.instance.effectiveClickVolume <= 0);
    });

    this.btnVolume.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.popover.classList.contains('hidden')) {
        this.open();
      } else {
        this.close();
      }
    });

    this.closeBtn.addEventListener('click', () => this.close());

    document.addEventListener('pointerdown', (e) => {
      if (this.popover.classList.contains('hidden')) return;
      const target = e.target as Node | null;
      if (target && (this.popover.contains(target) || this.segment.contains(target))) return;
      this.close();
    });

    this.chkEnabled.addEventListener('change', () => {
      this.setSoundEnabled(this.chkEnabled.checked);
    });

    this.slider.addEventListener('input', () => {
      const val = Number(this.slider.value) / 100;
      Settings.instance.clickVolume = val;
      if (val > 0) {
        this.lastAudibleClickVolume = val;
        Settings.instance.clickMuted = false;
      }
      this.refresh();
    });

    this.slider.addEventListener('change', () => {
      if (Settings.instance.effectiveClickVolume > 0) {
        Sound.click(undefined, this.getClickStyle());
      }
    });

    this.btnTest.addEventListener('click', () => {
      Sound.click(undefined, this.getClickStyle());
    });
  }
}
