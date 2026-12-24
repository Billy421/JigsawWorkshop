import { DEFAULT_BOX_COUNT, getBoxLabel } from '../core/Box';
import { Settings } from '../core/Settings';
import { Color, colorToHex, hexToColor } from '../core/types';

export interface ColorsModalCallbacks {
  onChanged: () => void;
  onBackgroundColorChanged: (rgbChanged: boolean) => void;
  getBoxCount?: () => number;
  onVisibilityChanged?: () => void;
}

export class ColorsModal {
  private readonly modal = document.getElementById('modal-colors')!;
  private readonly body = document.getElementById('colors-body')!;

  constructor(private readonly callbacks: ColorsModalCallbacks) {
    this.modal.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
  }

  public open(): void {
    this.body.replaceChildren();

    const addColorRow = (label: string, get: () => Color, set: (c: Color) => void) => {
      const row = document.createElement('div');
      row.className = 'color-row';
      const span = document.createElement('span');
      span.textContent = label;
      const inputs = document.createElement('div');
      inputs.className = 'color-inputs';

      const colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = colorToHex(get());

      const alphaInp = document.createElement('input');
      alphaInp.type = 'range';
      alphaInp.min = '0';
      alphaInp.max = '255';
      alphaInp.value = String(get().a);

      const update = () => {
        set(hexToColor(colorInp.value, parseInt(alphaInp.value, 10)));
        this.callbacks.onChanged();
      };
      colorInp.addEventListener('input', update);
      alphaInp.addEventListener('input', update);

      inputs.append(colorInp, alphaInp);
      row.append(span, inputs);
      this.body.appendChild(row);
    };

    addColorRow('Hintergrund / Bild-Deckkraft', () => Settings.instance.backColor, (c) => {
      const prev = Settings.instance.backColor;
      const rgbChanged = c.r !== prev.r || c.g !== prev.g || c.b !== prev.b;
      Settings.instance.backColor = c;
      if (rgbChanged && Settings.instance.backgroundPreset !== 'solid') {
        Settings.instance.backgroundPreset = 'solid';
      }
      this.callbacks.onBackgroundColorChanged(rgbChanged);
    });

    const boxCount = Math.max(DEFAULT_BOX_COUNT, this.callbacks.getBoxCount?.() ?? DEFAULT_BOX_COUNT);
    for (let i = 1; i <= boxCount; i++) {
      const idx = i;
      addColorRow(
        `Box ${getBoxLabel(idx)}`,
        () => Settings.instance.getBoxColor(idx),
        (c) => Settings.instance.setBoxColor(idx, c)
      );
    }

    const resetBtn = document.getElementById('btn-colors-reset');
    if (resetBtn) {
      resetBtn.onclick = () => {
        Settings.instance.resetBoxColors();
        this.open();
        this.callbacks.onChanged();
      };
    }

    this.modal.classList.remove('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  public close(): void {
    if (!this.isOpen()) return;
    this.modal.classList.add('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }
}
