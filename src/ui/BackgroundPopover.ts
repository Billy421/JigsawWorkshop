import {
  BACKGROUND_PRESETS,
  getBackgroundPresetDescription,
  getBackgroundPresetLabel,
  recommendBackgroundPresetForImage,
} from '../core/Background';
import { Settings } from '../core/Settings';
import { colorToHex, hexToColor } from '../core/types';
import { t } from '../i18n';
import { computeAnchoredPopoverPosition } from './PopoverPosition';

export interface BackgroundPopoverCallbacks {
  onBeforeOpen: () => void;
  onChanged: (markDirty: boolean) => void;
  getActiveImage: () => HTMLImageElement | HTMLCanvasElement | null;
}

export class BackgroundPopover {
  private readonly btn = document.getElementById('btn-background')!;
  private readonly popover = document.getElementById('background-popover')!;
  private readonly closeBtn = document.getElementById('btn-bg-close')!;
  private readonly solidColorInp = document.getElementById('bg-solid-color') as HTMLInputElement;
  private readonly btnAutoNow = document.getElementById('btn-bg-auto-now') as HTMLButtonElement;
  private readonly hintEl = document.getElementById('bg-auto-hint');

  constructor(private readonly callbacks: BackgroundPopoverCallbacks) {
    this.initEvents();
    this.refresh();
  }

  public open(): void {
    this.callbacks.onBeforeOpen();
    if (this.hintEl) this.hintEl.textContent = '';
    this.refresh();
    const rect = this.btn.getBoundingClientRect();
    this.popover.classList.remove('hidden');
    const popoverWidth = this.popover.offsetWidth || 344;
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

  public refreshLocale(): void {
    if (this.hintEl) this.hintEl.textContent = '';
    this.refresh();
  }

  public isOpen(): boolean {
    return !this.popover.classList.contains('hidden');
  }

  public refresh(): void {
    const grid = document.getElementById('bg-preset-grid');
    if (!grid) return;
    const settings = Settings.instance;
    const activeId = settings.backgroundPreset;

    grid.replaceChildren();
    for (const preset of BACKGROUND_PRESETS) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bg-preset-card' + (preset.id === activeId ? ' active' : '');
      card.title = getBackgroundPresetDescription(preset.id);

      const swatch = document.createElement('span');
      swatch.className = 'bg-preset-swatch';
      swatch.style.background =
        preset.id === 'solid' ? colorToHex(settings.backColor) : preset.swatchCss;

      const label = document.createElement('span');
      label.className = 'bg-preset-name';
      label.textContent = getBackgroundPresetLabel(preset.id);

      card.append(swatch, label);
      card.addEventListener('click', () => {
        settings.backgroundPreset = preset.id;
        if (this.hintEl) this.hintEl.textContent = '';
        this.refresh();
        this.callbacks.onChanged(true);
      });
      grid.appendChild(card);
    }

    const solidRow = document.getElementById('bg-solid-row');
    if (solidRow) solidRow.classList.toggle('hidden', activeId !== 'solid');
    this.solidColorInp.value = colorToHex(settings.backColor);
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

    this.btnAutoNow.addEventListener('click', () => {
      const image = this.callbacks.getActiveImage();
      if (!image) return;
      const { presetId, stats } = recommendBackgroundPresetForImage(image);
      Settings.instance.backgroundPreset = presetId;
      if (this.hintEl) {
        const lumaPct = Math.round(stats.meanLuminance * 100);
        this.hintEl.textContent = t('bg.autoHint', {
          pct: lumaPct,
          preset: getBackgroundPresetLabel(presetId),
        });
      }
      this.refresh();
      this.callbacks.onChanged(true);
    });
  }
}
