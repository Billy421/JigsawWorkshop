import { Settings } from '../core/Settings';
import { getLocale, setLocale } from '../i18n';
import { computeAnchoredPopoverPosition } from './PopoverPosition';

export interface DisplayPopoverCallbacks {
  onBeforeOpen: () => void;
  onDisplayChanged: (markDirty: boolean) => void;
  getShowBoxBackground: () => boolean;
  setShowBoxBackground: (show: boolean) => void;
  onOpenBoxSettings?: () => void;
}

export class DisplayPopover {
  private readonly btn = document.getElementById('btn-display') as HTMLButtonElement;
  private readonly popover = document.getElementById('display-popover')!;
  private readonly closeBtn = document.getElementById('btn-display-close')!;
  private readonly chkCutLines = document.getElementById('chk-cutlines') as HTMLInputElement;
  private readonly chkCutEdgeThickness = document.getElementById('chk-bg-cut-edge-thickness') as HTMLInputElement;
  private readonly chkContactShadows = document.getElementById('chk-bg-contact-shadows') as HTMLInputElement;
  private readonly chkLiftedShadows = document.getElementById('chk-bg-lifted-shadows') as HTMLInputElement;
  private readonly chkLiftAnimation = document.getElementById('chk-bg-lift-animation') as HTMLInputElement;
  private readonly chkBoxBg = document.getElementById('chk-boxbg') as HTMLInputElement;
  private readonly chkBoxNames = document.getElementById('chk-boxnames') as HTMLInputElement;
  private readonly chkVignette = document.getElementById('chk-bg-vignette') as HTMLInputElement;
  private readonly chkAuto = document.getElementById('chk-bg-autocontrast') as HTMLInputElement;
  private readonly btnLangDe = document.getElementById('btn-lang-de') as HTMLButtonElement | null;
  private readonly btnLangEn = document.getElementById('btn-lang-en') as HTMLButtonElement | null;
  private readonly btnBoxes = document.getElementById('btn-display-boxes') as HTMLButtonElement;
  private readonly btnReset = document.getElementById('btn-display-reset') as HTMLButtonElement;

  constructor(private readonly callbacks: DisplayPopoverCallbacks) {
    this.initEvents();
    this.refresh();
  }

  public open(): void {
    this.callbacks.onBeforeOpen();
    this.refresh();
    const rect = this.btn.getBoundingClientRect();
    this.popover.classList.remove('hidden');
    const popoverWidth = this.popover.offsetWidth || 348;
    const pos = computeAnchoredPopoverPosition(rect, popoverWidth, window.innerWidth);
    this.popover.style.left = `${pos.left}px`;
    this.popover.style.right = 'auto';
    this.popover.style.top = `${pos.top}px`;
    this.btn.setAttribute('aria-expanded', 'true');
  }

  public close(): void {
    this.popover.classList.add('hidden');
    this.btn.setAttribute('aria-expanded', 'false');
  }

  public isOpen(): boolean {
    return !this.popover.classList.contains('hidden');
  }

  public refresh(): void {
    const settings = Settings.instance;
    const showBoxBg = this.callbacks.getShowBoxBackground();

    this.chkCutLines.checked = settings.showCutLines;
    this.chkCutEdgeThickness.checked = settings.cutEdgeThickness;
    this.chkContactShadows.checked = settings.contactShadows;
    this.chkLiftedShadows.checked = settings.liftedShadows;
    this.chkLiftAnimation.checked = settings.liftAnimation;
    this.chkBoxBg.checked = showBoxBg;
    this.chkBoxNames.checked = settings.showBoxNames;
    this.chkVignette.checked = settings.backgroundVignette;
    this.chkAuto.checked = settings.autoContrastBackground;

    const locale = getLocale();
    if (this.btnLangDe) {
      this.btnLangDe.classList.toggle('active', locale === 'de');
      this.btnLangDe.setAttribute('aria-pressed', String(locale === 'de'));
    }
    if (this.btnLangEn) {
      this.btnLangEn.classList.toggle('active', locale === 'en');
      this.btnLangEn.setAttribute('aria-pressed', String(locale === 'en'));
    }

    this.btnReset.disabled =
      settings.showCutLines &&
      settings.cutEdgeThickness &&
      settings.contactShadows &&
      settings.liftedShadows &&
      settings.liftAnimation &&
      showBoxBg &&
      settings.showBoxNames &&
      settings.backgroundVignette &&
      settings.autoContrastBackground;
  }

  private initEvents(): void {
    this.btn.addEventListener('click', (e) => {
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
      if (target && (this.popover.contains(target) || this.btn.contains(target))) return;
      this.close();
    });

    this.chkCutLines.addEventListener('change', () => {
      Settings.instance.showCutLines = this.chkCutLines.checked;
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.chkCutEdgeThickness.addEventListener('change', () => {
      Settings.instance.cutEdgeThickness = this.chkCutEdgeThickness.checked;
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.chkContactShadows.addEventListener('change', () => {
      Settings.instance.contactShadows = this.chkContactShadows.checked;
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.chkLiftedShadows.addEventListener('change', () => {
      Settings.instance.liftedShadows = this.chkLiftedShadows.checked;
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.chkLiftAnimation.addEventListener('change', () => {
      Settings.instance.liftAnimation = this.chkLiftAnimation.checked;
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.chkBoxBg.addEventListener('change', () => {
      this.callbacks.setShowBoxBackground(this.chkBoxBg.checked);
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.chkBoxNames.addEventListener('change', () => {
      Settings.instance.showBoxNames = this.chkBoxNames.checked;
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.btnBoxes.addEventListener('click', () => {
      this.close();
      this.callbacks.onOpenBoxSettings?.();
    });

    this.chkVignette.addEventListener('change', () => {
      Settings.instance.backgroundVignette = this.chkVignette.checked;
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });

    this.chkAuto.addEventListener('change', () => {
      Settings.instance.autoContrastBackground = this.chkAuto.checked;
      this.refresh();
    });

    this.btnLangDe?.addEventListener('click', () => {
      Settings.instance.language = 'de';
      setLocale('de');
      this.refresh();
    });

    this.btnLangEn?.addEventListener('click', () => {
      Settings.instance.language = 'en';
      setLocale('en');
      this.refresh();
    });

    this.btnReset.addEventListener('click', () => {
      const settings = Settings.instance;
      settings.showCutLines = true;
      settings.cutEdgeThickness = true;
      settings.contactShadows = true;
      settings.liftedShadows = true;
      settings.liftAnimation = true;
      settings.backgroundVignette = true;
      settings.autoContrastBackground = true;
      settings.showBoxNames = true;
      this.callbacks.setShowBoxBackground(true);
      this.refresh();
      this.callbacks.onDisplayChanged(false);
    });
  }
}
