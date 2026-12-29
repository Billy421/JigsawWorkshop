import { DEFAULT_BOX_COUNT, getBoxLabel, MAX_BOX_NAME_LENGTH } from '../core/Box';
import { Settings } from '../core/Settings';
import { Color, colorToHex, hexToColor, isLightColor } from '../core/types';
import { t } from '../i18n';

export interface ColorsModalCallbacks {
  onChanged: (dirty?: boolean) => void;
  onBackgroundColorChanged: (rgbChanged: boolean) => void;
  getBoxCount?: () => number;
  hasActivePuzzle?: () => boolean;
  getBoxName?: (boxId: number) => string;
  setBoxName?: (boxId: number, name: string) => void;
  getBoxGroupCount?: (boxId: number) => number;
  removeExtraBox?: (boxId: number) => boolean;
  isCheatMode?: () => boolean;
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

  private applyBadgeColor(badge: HTMLElement, color: Color): void {
    const light = isLightColor(color);
    badge.style.background = `rgb(${color.r}, ${color.g}, ${color.b})`;
    badge.style.color = light ? '#181c24' : '#ffffff';
    badge.style.borderColor = light ? 'rgba(24, 28, 36, 0.28)' : 'rgba(255, 255, 255, 0.4)';
  }

  public open(): void {
    this.renderBody();
    this.modal.classList.remove('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  public refreshLocale(): void {
    if (!this.isOpen()) return;
    this.renderBody();
  }

  private renderBody(): void {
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
        this.callbacks.onChanged(false);
      };
      colorInp.addEventListener('input', update);
      alphaInp.addEventListener('input', update);

      inputs.append(colorInp, alphaInp);
      row.append(span, inputs);
      this.body.appendChild(row);
    };

    if (this.callbacks.isCheatMode?.()) {
      addColorRow(t('colors.backOpacity'), () => Settings.instance.backColor, (c) => {
        const prev = Settings.instance.backColor;
        const rgbChanged = c.r !== prev.r || c.g !== prev.g || c.b !== prev.b;
        Settings.instance.backColor = c;
        if (rgbChanged && Settings.instance.backgroundPreset !== 'solid') {
          Settings.instance.backgroundPreset = 'solid';
        }
        this.callbacks.onBackgroundColorChanged(rgbChanged);
      });
    }

    const hasPuzzle = this.callbacks.hasActivePuzzle?.() ?? false;
    if (!hasPuzzle) {
      const hint = document.createElement('div');
      hint.className = 'colors-hint';
      hint.textContent = t('colors.noPuzzleHint');
      this.body.appendChild(hint);
    }

    const boxCount = Math.max(DEFAULT_BOX_COUNT, this.callbacks.getBoxCount?.() ?? DEFAULT_BOX_COUNT);
    for (let i = 1; i <= boxCount; i++) {
      const idx = i;
      const label = getBoxLabel(idx);
      const currentColor = Settings.instance.getBoxColor(idx);

      const row = document.createElement('div');
      row.className = 'color-row box-settings-row';

      const badge = document.createElement('span');
      badge.className = 'color-box-badge';
      badge.textContent = label;
      this.applyBadgeColor(badge, currentColor);

      const nameWrap = document.createElement('div');
      nameWrap.className = 'box-name-wrap';
      if (hasPuzzle) {
        const nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.className = 'text-input box-name-input';
        nameInp.maxLength = MAX_BOX_NAME_LENGTH;
        nameInp.placeholder = t('colors.boxNamePlaceholder', { label });
        nameInp.value = this.callbacks.getBoxName?.(idx) ?? '';
        nameInp.setAttribute('aria-label', t('colors.boxNameAria', { label }));
        nameInp.addEventListener('input', () => {
          this.callbacks.setBoxName?.(idx, nameInp.value);
          this.callbacks.onChanged(true);
        });
        nameWrap.appendChild(nameInp);
      } else {
        const span = document.createElement('span');
        span.textContent = t('box.label', { label });
        nameWrap.appendChild(span);
      }

      const inputs = document.createElement('div');
      inputs.className = 'color-inputs';

      const colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = colorToHex(currentColor);
      colorInp.title = t('colors.boxColorTitle', { label });

      const alphaInp = document.createElement('input');
      alphaInp.type = 'range';
      alphaInp.min = '0';
      alphaInp.max = '255';
      alphaInp.value = String(currentColor.a);
      alphaInp.title = t('colors.boxAlphaTitle');

      const updateColor = () => {
        const next = hexToColor(colorInp.value, parseInt(alphaInp.value, 10));
        Settings.instance.setBoxColor(idx, next);
        this.applyBadgeColor(badge, next);
        this.callbacks.onChanged(false);
      };
      colorInp.addEventListener('input', updateColor);
      alphaInp.addEventListener('input', updateColor);

      inputs.append(colorInp, alphaInp);

      if (hasPuzzle && idx > DEFAULT_BOX_COUNT) {
        const groupCount = this.callbacks.getBoxGroupCount?.(idx) ?? 0;
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'btn btn-xs btn-danger box-remove-btn';
        removeBtn.textContent = '×';
        if (groupCount > 0) {
          removeBtn.disabled = true;
          removeBtn.title = t('colors.removeDisabledTitle');
        } else {
          removeBtn.title = t('colors.removeTitle', { label });
        }
        removeBtn.setAttribute('aria-label', removeBtn.title);
        removeBtn.addEventListener('click', () => {
          if (this.callbacks.removeExtraBox?.(idx)) {
            this.renderBody();
          }
        });
        inputs.appendChild(removeBtn);
      }

      row.append(badge, nameWrap, inputs);
      this.body.appendChild(row);
    }

    const resetBtn = document.getElementById('btn-colors-reset');
    if (resetBtn) {
      resetBtn.onclick = () => {
        Settings.instance.resetBoxColors();
        this.renderBody();
        this.callbacks.onChanged(false);
      };
    }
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
