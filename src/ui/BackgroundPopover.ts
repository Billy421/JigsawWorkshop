import {
  BACKGROUND_PRESETS,
  getBackgroundPreset,
  recommendBackgroundPresetForImage,
} from '../core/Background';
import { Settings } from '../core/Settings';
import { colorToHex, hexToColor } from '../core/types';

export interface BackgroundPopoverCallbacks {
  onBeforeOpen: () => void;
  onChanged: (markDirty: boolean) => void;
  getActiveImage: () => HTMLCanvasElement | null;
}

export class BackgroundPopover {
  private readonly btn = document.getElementById('btn-background')!;
  private readonly popover = document.getElementById('background-popover')!;
  private readonly closeBtn = document.getElementById('btn-bg-close')!;
  private readonly solidColorInp = document.getElementById('bg-solid-color') as HTMLInputElement;
  private readonly chkVignette = document.getElementById('chk-bg-vignette') as HTMLInputElement;
  private readonly chkContactShadows = document.getElementById('chk-bg-contact-shadows') as HTMLInputElement;
  private readonly chkLiftAnimation = document.getElementById('chk-bg-lift-animation') as HTMLInputElement;
  private readonly chkCutEdgeThickness = document.getElementById('chk-bg-cut-edge-thickness') as HTMLInputElement;
  private readonly chkAuto = document.getElementById('chk-bg-autocontrast') as HTMLInputElement;
  private readonly btnAutoNow = document.getElementById('btn-bg-auto-now') as HTMLButtonElement;

  constructor(private readonly callbacks: BackgroundPopoverCallbacks) {
    this.initEvents();
    this.refresh();
  }

  public open(): void {
    this.callbacks.onBeforeOpen();
    const hintEl = document.getElementById('bg-auto-hint');
    if (hintEl) hintEl.textContent = '';
    this.refresh();
    this.popover.classList.remove('hidden');
  }

  public close(): void {
    this.popover.classList.add('hidden');
  }

  public isOpen(): boolean {
    return !this.popover.classList.contains('hidden');
  }

  public refresh(): void {
    const grid = document.getElementById('bg-preset-grid');
    if (!grid) return;
    const settings = Settings.instance;
    const activeId = settings.backgroundPreset;

    grid.innerHTML = '';
    for (const preset of BACKGROUND_PRESETS) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bg-preset-card' + (preset.id === activeId ? ' active' : '');
      card.title = preset.description;

      const swatch = document.createElement('span');
      swatch.className = 'bg-preset-swatch';
      swatch.style.background =
        preset.id === 'solid' ? colorToHex(settings.backColor) : preset.swatchCss;

      const label = document.createElement('span');
      label.className = 'bg-preset-name';
      label.textContent = preset.label;

      card.append(swatch, label);
      card.addEventListener('click', () => {
        settings.backgroundPreset = preset.id;
        const hintEl = document.getElementById('bg-auto-hint');
        if (hintEl) hintEl.textContent = '';
        this.refresh();
        this.callbacks.onChanged(true);
      });
      grid.appendChild(card);
    }

    const solidRow = document.getElementById('bg-solid-row');
    if (solidRow) solidRow.classList.toggle('hidden', activeId !== 'solid');
    this.solidColorInp.value = colorToHex(settings.backColor);
    this.chkVignette.checked = settings.backgroundVignette;
    this.chkContactShadows.checked = settings.contactShadows;
    this.chkLiftAnimation.checked = settings.liftAnimation;
    this.chkCutEdgeThickness.checked = settings.cutEdgeThickness;
    this.chkAuto.checked = settings.autoContrastBackground;
    this.btnAutoNow.disabled = !this.callbacks.getActiveImage();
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

    this.solidColorInp.addEventListener('input', () => {
      const prevA = Settings.instance.backColor.a;
      Settings.instance.backColor = hexToColor(this.solidColorInp.value, prevA);
      Settings.instance.backgroundPreset = 'solid';
      this.refresh();
      this.callbacks.onChanged(true);
    });

    this.chkVignette.addEventListener('change', () => {
      Settings.instance.backgroundVignette = this.chkVignette.checked;
      this.callbacks.onChanged(false);
    });

    this.chkContactShadows.addEventListener('change', () => {
      Settings.instance.contactShadows = this.chkContactShadows.checked;
      this.callbacks.onChanged(false);
    });

    this.chkLiftAnimation.addEventListener('change', () => {
      Settings.instance.liftAnimation = this.chkLiftAnimation.checked;
      this.callbacks.onChanged(false);
    });

    this.chkCutEdgeThickness.addEventListener('change', () => {
      Settings.instance.cutEdgeThickness = this.chkCutEdgeThickness.checked;
      this.callbacks.onChanged(false);
    });

    this.chkAuto.addEventListener('change', () => {
      Settings.instance.autoContrastBackground = this.chkAuto.checked;
    });

    this.btnAutoNow.addEventListener('click', () => {
      const image = this.callbacks.getActiveImage();
      if (!image) return;
      const { presetId, stats } = recommendBackgroundPresetForImage(image);
      Settings.instance.backgroundPreset = presetId;
      const preset = getBackgroundPreset(presetId);
      const hintEl = document.getElementById('bg-auto-hint');
      if (hintEl) {
        const lumaPct = Math.round(stats.meanLuminance * 100);
        hintEl.textContent = `Bildhelligkeit ${lumaPct} % → ${preset.label} gewählt`;
      }
      this.refresh();
      this.callbacks.onChanged(true);
    });
  }
}
