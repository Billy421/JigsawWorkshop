import { Intersect } from '../core/Intersect';
import { sanitizeFileName } from '../storage/ImageUtils';
import {
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodOnePoint,
  TilePathMethodWoodcut,
} from '../core/TilePathMethod';
import { buildWhimsyPreviewGrid } from '../core/WhimsyFactory';
import {
  WHIMSY_THEMES,
  WhimsyThemeId,
  getWhimsyShapesForTheme,
  getWhimsyThemeName,
  transformWhimsyPolygon,
} from '../core/WhimsyShapes';
import { MessageKey, t } from '../i18n';
import { Point } from '../core/types';
import { appDialog } from './AppDialog';

export interface PathEditorOpenOptions {
  initialMethod?: TilePathMethod;
  contextLabel?: string;
}

export interface PathEditorCallbacks {
  onClosed: () => void;
  onDownload: (blob: Blob, fileName: string) => void;
  onVisibilityChanged?: () => void;
}

type EditorMode = 'simple' | 'advanced';
type PreviewView = 'grid2' | 'grid3' | 'single';
type HighlightFeature =
  | 'excess'
  | 'variance'
  | 'middle'
  | 'height'
  | 'breadth'
  | 'breadthHeight'
  | 'waist'
  | 'waistHeight'
  | 'base'
  | 'wing'
  | 'flap'
  | 'interpolations'
  | 'curl'
  | 'doubleChance'
  | 'flatChance'
  | 'wave'
  | 'whimsies'
  | 'variation'
  | null;

const FEATURE_HINTS: Record<Exclude<HighlightFeature, null>, MessageKey> = {
  excess: 'path.hint.excess',
  variance: 'path.hint.variance',
  middle: 'path.hint.middle',
  height: 'path.hint.height',
  breadth: 'path.hint.breadth',
  breadthHeight: 'path.hint.breadthHeight',
  waist: 'path.hint.waist',
  waistHeight: 'path.hint.waistHeight',
  base: 'path.hint.base',
  wing: 'path.hint.wing',
  flap: 'path.hint.flap',
  interpolations: 'path.hint.interpolations',
  curl: 'path.hint.curl',
  doubleChance: 'path.hint.doubleChance',
  flatChance: 'path.hint.flatChance',
  wave: 'path.hint.wave',
  whimsies: 'path.hint.whimsies',
  variation: 'path.hint.variation',
};

export interface PreviewGridSeam {
  start: Point;
  end: Point;
  points: Point[];
  /** Exact axis-aligned excess corridor enforced by TilePathMethod.getPath(). */
  excessRect: { x: number; y: number; width: number; height: number };
}

export interface PreviewCornerInfo {
  actual: Point;
  nominal: Point;
  rx: number;
  ry: number;
}

export interface PreviewGrid {
  tiles: Point[][];
  seams: PreviewGridSeam[];
  corners: Point[];
  cornerInfos: PreviewCornerInfo[];
  cellWidth: number;
  cellHeight: number;
  dw: number;
  dh: number;
}

export type PreviewGrid2x2 = PreviewGrid;

/**
 * Generates a deterministic N×N block of interlocking puzzle pieces using the
 * same edge and vertex jitter rules as full puzzles.
 */
export function buildPreviewGrid(
  method: TilePathMethod,
  canvasSize: number,
  seed: number,
  count: number
): PreviewGrid {
  if (method instanceof TilePathMethodWoodcut && method._whimsies) {
    return buildWhimsyPreviewGrid(method, canvasSize, seed, count);
  }
  const n = Math.max(2, Math.trunc(count));
  return TilePathMethod.withSeed(seed, () => {
    const pad = 22;
    const usable = Math.max(80, canvasSize - pad * 2);
    const w = Math.trunc(usable / n);
    const h = w;
    const dw = Math.trunc((w / 2) * method.excess);
    const dh = Math.trunc((h / 2) * method.excess);
    const ox = Math.trunc((canvasSize - w * n) / 2);
    const oy = Math.trunc((canvasSize - h * n) / 2);

    const jitter = (d: number) => Math.trunc(d * TilePathMethod.rpm(0, method.variance));

    // (n+1)×(n+1) grid vertices; outer borders stay straight on their outer axis
    const v: Point[][] = [];
    for (let gy = 0; gy <= n; gy++) {
      const row: Point[] = [];
      for (let gx = 0; gx <= n; gx++) {
        const jx = gx === 0 || gx === n ? 0 : jitter(dw);
        const jy = gy === 0 || gy === n ? 0 : jitter(dh);
        row.push({ x: ox + gx * w + jx, y: oy + gy * h + jy });
      }
      v.push(row);
    }

    // Generate each interior seam in nominal tile-local coordinates (matching JigsawFactory)
    const makeSeam = (
      a: Point,
      b: Point,
      vertical: boolean,
      tileGx: number,
      tileGy: number
    ): PreviewGridSeam => {
      const baseX = ox + tileGx * w - dw;
      const baseY = oy + tileGy * h - dh;
      const localS: Point = { x: a.x - baseX, y: a.y - baseY };
      const localE: Point = { x: b.x - baseX, y: b.y - baseY };
      const localPts = method.getPath(localS, localE, w, h, dw, dh, vertical);
      const pts = localPts.map((p) => ({ x: p.x + baseX, y: p.y + baseY }));
      const excessRect = vertical
        ? { x: ox + (tileGx + 1) * w - dw, y: oy + tileGy * h, width: dw * 2, height: h }
        : { x: ox + tileGx * w, y: oy + (tileGy + 1) * h - dh, width: w, height: dh * 2 };
      return { start: a, end: b, points: pts, excessRect };
    };

    // Vertical interior seams: vSeams[gy][gx] for gy = 0..n-1, gx = 0..n-2
    const vSeams: PreviewGridSeam[][] = [];
    for (let gy = 0; gy < n; gy++) {
      const row: PreviewGridSeam[] = [];
      for (let gx = 0; gx < n - 1; gx++) {
        row.push(makeSeam(v[gy][gx + 1], v[gy + 1][gx + 1], true, gx, gy));
      }
      vSeams.push(row);
    }

    // Horizontal interior seams: hSeams[gy][gx] for gy = 0..n-2, gx = 0..n-1
    // Retry on intersection with adjacent vertical seams, matching JigsawFactory.
    const hSeams: PreviewGridSeam[][] = [];
    for (let gy = 0; gy < n - 1; gy++) {
      const row: PreviewGridSeam[] = [];
      for (let gx = 0; gx < n; gx++) {
        let seam: PreviewGridSeam;
        let guard = 0;
        let intersects = false;
        do {
          guard++;
          seam = makeSeam(v[gy + 1][gx], v[gy + 1][gx + 1], false, gx, gy);
          intersects = false;
          if (gx > 0) {
            intersects =
              Intersect.pathsIntersect(seam.points, vSeams[gy][gx - 1].points) ||
              Intersect.pathsIntersect(seam.points, vSeams[gy + 1][gx - 1].points);
          }
          if (!intersects && gx < n - 1) {
            intersects =
              Intersect.pathsIntersect(seam.points, vSeams[gy][gx].points) ||
              Intersect.pathsIntersect(seam.points, vSeams[gy + 1][gx].points);
          }
        } while (intersects && guard < 50);
        row.push(seam);
      }
      hSeams.push(row);
    }

    const rev = (pts: Point[]) => pts.toReversed();
    const join = (...segments: Point[][]): Point[] => {
      const out: Point[] = [];
      for (const seg of segments) {
        for (let i = 0; i < seg.length - 1; i++) out.push(seg[i]);
      }
      return out;
    };

    const tiles: Point[][] = [];
    for (let gy = 0; gy < n; gy++) {
      for (let gx = 0; gx < n; gx++) {
        const top = gy === 0 ? [v[0][gx], v[0][gx + 1]] : hSeams[gy - 1][gx].points;
        const right = gx === n - 1 ? [v[gy][n], v[gy + 1][n]] : vSeams[gy][gx].points;
        const bottom = gy === n - 1 ? [v[n][gx + 1], v[n][gx]] : rev(hSeams[gy][gx].points);
        const left = gx === 0 ? [v[gy + 1][0], v[gy][0]] : rev(vSeams[gy][gx - 1].points);
        tiles.push(join(top, right, bottom, left));
      }
    }

    const seams: PreviewGridSeam[] = [];
    for (let gy = 0; gy < n - 1; gy++) {
      for (let gx = 0; gx < n; gx++) {
        seams.push(hSeams[gy][gx]);
      }
    }
    for (let gx = 0; gx < n - 1; gx++) {
      for (let gy = 0; gy < n; gy++) {
        seams.push(vSeams[gy][gx]);
      }
    }

    const rxMax = Math.abs(dw * method.variance);
    const ryMax = Math.abs(dh * method.variance);
    const cornerInfos: PreviewCornerInfo[] = [];
    for (let gy = 0; gy <= n; gy++) {
      for (let gx = 0; gx <= n; gx++) {
        const isOuterX = gx === 0 || gx === n;
        const isOuterY = gy === 0 || gy === n;
        if (isOuterX && isOuterY) continue;
        cornerInfos.push({
          actual: v[gy][gx],
          nominal: { x: ox + gx * w, y: oy + gy * h },
          rx: isOuterX ? 0 : rxMax,
          ry: isOuterY ? 0 : ryMax,
        });
      }
    }

    return {
      tiles,
      seams,
      corners: cornerInfos.map((c) => c.actual),
      cornerInfos,
      cellWidth: w,
      cellHeight: h,
      dw,
      dh,
    };
  });
}

/**
 * Generates a deterministic 2×2 block of interlocking puzzle pieces using the
 * same edge and vertex jitter rules as full puzzles.
 */
export function buildPreviewGrid2x2(
  method: TilePathMethod,
  canvasSize: number,
  seed: number
): PreviewGrid2x2 {
  return buildPreviewGrid(method, canvasSize, seed, 2);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export class PathEditorModal {
  private readonly modal = document.getElementById('modal-path')!;
  private readonly modalCard = this.modal.querySelector<HTMLElement>('.modal-path-card')!;
  private readonly presetSelect = document.getElementById('path-preset') as HTMLSelectElement;
  private readonly controlsContainer = document.getElementById('path-controls')!;
  private readonly previewCanvas = document.getElementById('path-preview-canvas') as HTMLCanvasElement;
  private readonly hoverHint = document.getElementById('path-hover-hint')!;
  private readonly contextBanner = document.getElementById('path-context-banner');
  private readonly fileJpt = document.getElementById('file-jpt') as HTMLInputElement;

  private readonly viewGrid2Btn = document.getElementById('btn-path-view-grid') as HTMLButtonElement;
  private readonly viewGrid3Btn = document.getElementById('btn-path-view-grid3') as HTMLButtonElement;
  private readonly viewSingleBtn = document.getElementById('btn-path-view-single') as HTMLButtonElement;
  private readonly modeSimpleBtn = document.getElementById('btn-path-mode-simple') as HTMLButtonElement;
  private readonly modeAdvancedBtn = document.getElementById('btn-path-mode-advanced') as HTMLButtonElement;

  private draft: TilePathMethod = TilePathMethod.current.clone();
  private mode: EditorMode = 'simple';
  private previewView: PreviewView = 'grid3';
  private previewSeed = 12345;
  private activeHighlight: HighlightFeature = null;

  constructor(private readonly callbacks: PathEditorCallbacks) {
    this.initEvents();
  }

  public open(options?: PathEditorOpenOptions): void {
    this.draft = (options?.initialMethod ?? TilePathMethod.current).clone();
    if (this.contextBanner) {
      if (options?.contextLabel) {
        this.contextBanner.textContent = options.contextLabel;
        this.contextBanner.classList.remove('hidden');
      } else {
        this.contextBanner.textContent = '';
        this.contextBanner.classList.add('hidden');
      }
    }
    this.activeHighlight = null;
    this.updateHoverHint();
    this.populatePresets();
    this.syncPresetSelection();
    this.syncModeButtons();
    this.syncViewButtons();
    this.renderControls();
    this.drawPreview();
    this.modal.classList.remove('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  /** Cancels editing and discards unsaved changes. */
  public close(): void {
    if (this.modal.classList.contains('hidden')) return;
    if (this.contextBanner) {
      this.contextBanner.textContent = '';
      this.contextBanner.classList.add('hidden');
    }
    this.modal.classList.add('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  /** Commits the draft to TilePathMethod.current and closes the modal. */
  private applyAndClose(): void {
    const matched = TilePathMethod.styles.find((s) => s.method.equals(this.draft));
    TilePathMethod.current = matched ? matched.method : this.draft.clone();
    if (this.contextBanner) {
      this.contextBanner.textContent = '';
      this.contextBanner.classList.add('hidden');
    }
    this.modal.classList.add('hidden');
    this.callbacks.onVisibilityChanged?.();
    this.callbacks.onClosed();
  }

  public refreshLocale(): void {
    if (!this.isOpen()) return;
    this.syncPresetSelection();
    this.renderControls();
    this.updateHoverHint();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }

  private populatePresets(): void {
    this.presetSelect.replaceChildren();
    TilePathMethod.styles.forEach((st, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = st.name;
      this.presetSelect.appendChild(opt);
    });
  }

  private syncPresetSelection(): void {
    const existingCustom = this.presetSelect.querySelector<HTMLOptionElement>('option[value="__custom__"]');
    const matchIdx = TilePathMethod.styles.findIndex((s) => s.method.equals(this.draft));
    if (matchIdx >= 0) {
      existingCustom?.remove();
      this.presetSelect.value = String(matchIdx);
    } else {
      const opt = existingCustom ?? document.createElement('option');
      opt.value = '__custom__';
      opt.textContent = t('path.customPreset', { name: this.draft.name });
      if (!existingCustom) this.presetSelect.appendChild(opt);
      this.presetSelect.value = '__custom__';
    }
  }

  private syncModeButtons(): void {
    this.modeSimpleBtn.classList.toggle('active', this.mode === 'simple');
    this.modeSimpleBtn.setAttribute('aria-pressed', String(this.mode === 'simple'));
    this.modeAdvancedBtn.classList.toggle('active', this.mode === 'advanced');
    this.modeAdvancedBtn.setAttribute('aria-pressed', String(this.mode === 'advanced'));
    this.modalCard.classList.toggle('is-advanced', this.mode === 'advanced');
  }

  private syncViewButtons(): void {
    this.viewGrid2Btn.classList.toggle('active', this.previewView === 'grid2');
    this.viewGrid2Btn.setAttribute('aria-pressed', String(this.previewView === 'grid2'));
    this.viewGrid3Btn.classList.toggle('active', this.previewView === 'grid3');
    this.viewGrid3Btn.setAttribute('aria-pressed', String(this.previewView === 'grid3'));
    this.viewSingleBtn.classList.toggle('active', this.previewView === 'single');
    this.viewSingleBtn.setAttribute('aria-pressed', String(this.previewView === 'single'));
  }

  private setHighlight(feature: HighlightFeature): void {
    if (this.activeHighlight === feature) return;
    this.activeHighlight = feature;
    this.updateHoverHint();
    this.drawPreview();
  }

  private updateHoverHint(): void {
    if (this.activeHighlight) {
      this.hoverHint.textContent = t(FEATURE_HINTS[this.activeHighlight]);
      this.hoverHint.classList.add('active');
    } else {
      this.hoverHint.textContent = t('path.hint.default');
      this.hoverHint.classList.remove('active');
    }
  }

  private onDraftMutated(): void {
    this.syncPresetSelection();
    this.drawPreview();
  }

  private initEvents(): void {
    document.getElementById('btn-path-close')!.addEventListener('click', () => this.close());
    document.getElementById('btn-path-cancel')!.addEventListener('click', () => this.close());
    document.getElementById('btn-path-apply')!.addEventListener('click', () => this.applyAndClose());

    this.viewGrid2Btn.addEventListener('click', () => {
      this.previewView = 'grid2';
      this.syncViewButtons();
      this.drawPreview();
    });

    this.viewGrid3Btn.addEventListener('click', () => {
      this.previewView = 'grid3';
      this.syncViewButtons();
      this.drawPreview();
    });

    this.viewSingleBtn.addEventListener('click', () => {
      this.previewView = 'single';
      this.syncViewButtons();
      this.drawPreview();
    });

    this.modeSimpleBtn.addEventListener('click', () => {
      this.mode = 'simple';
      this.syncModeButtons();
      this.renderControls();
    });

    this.modeAdvancedBtn.addEventListener('click', () => {
      this.mode = 'advanced';
      this.syncModeButtons();
      this.renderControls();
    });

    const applySelectedPreset = () => {
      if (this.presetSelect.value === '__custom__') return;
      const idx = parseInt(this.presetSelect.value, 10);
      const style = Number.isFinite(idx) ? TilePathMethod.styles[idx] : undefined;
      if (style) {
        this.draft = style.method.clone();
        this.presetSelect.querySelector('option[value="__custom__"]')?.remove();
        this.renderControls();
        this.drawPreview();
      }
    };

    this.presetSelect.addEventListener('change', applySelectedPreset);
    this.presetSelect.addEventListener(
      'wheel',
      (e) => {
        if (e.deltaY === 0 || this.presetSelect.options.length === 0) return;
        e.preventDefault();
        const dir = e.deltaY > 0 ? 1 : -1;
        const nextIdx = Math.max(
          0,
          Math.min(this.presetSelect.options.length - 1, this.presetSelect.selectedIndex + dir)
        );
        if (nextIdx !== this.presetSelect.selectedIndex) {
          this.presetSelect.selectedIndex = nextIdx;
          applySelectedPreset();
        }
      },
      { passive: false }
    );

    document.getElementById('btn-path-random')!.addEventListener('click', () => {
      this.previewSeed = Math.floor(Math.random() * 0x7fffffff);
      this.drawPreview();
    });

    document.getElementById('btn-path-default')!.addEventListener('click', () => {
      this.draft.setDefault();
      this.syncPresetSelection();
      this.renderControls();
      this.drawPreview();
    });

    document.getElementById('btn-path-import')!.addEventListener('click', () => {
      this.fileJpt.value = '';
      this.fileJpt.click();
    });

    this.fileJpt.addEventListener('change', async () => {
      const file = this.fileJpt.files?.[0];
      if (!file) return;
      const xml = await file.text();
      const method = TilePathMethod.deserializeXml(xml);
      if (method) {
        this.draft = method;
        this.syncPresetSelection();
        this.renderControls();
        this.drawPreview();
      } else {
        await appDialog.alert({
          title: t('path.importErrorTitle'),
          message: t('path.importErrorMsg'),
          tone: 'error',
        });
      }
    });

    document.getElementById('btn-path-export')!.addEventListener('click', () => {
      const xml = this.draft.serializeXml();
      const blob = new Blob([xml], { type: 'application/xml' });
      this.callbacks.onDownload(blob, `${sanitizeFileName(this.draft.name, 'stanzform')}.jpt`);
    });
  }

  private renderControls(): void {
    this.controlsContainer.replaceChildren();
    if (this.mode === 'simple') {
      this.renderSimpleControls();
    } else {
      this.renderAdvancedControls();
    }
  }

  private createGroup(title: string): HTMLElement {
    const group = document.createElement('div');
    group.className = 'path-group';
    const heading = document.createElement('div');
    heading.className = 'path-group-title';
    heading.textContent = title;
    group.appendChild(heading);
    return group;
  }

  private attachHighlight(el: HTMLElement, feature: HighlightFeature): void {
    el.addEventListener('pointerenter', () => this.setHighlight(feature));
    el.addEventListener('pointerleave', () => {
      if (this.activeHighlight === feature) this.setHighlight(null);
    });
    el.addEventListener('focusin', () => this.setHighlight(feature));
    el.addEventListener('focusout', () => {
      if (this.activeHighlight === feature) this.setHighlight(null);
    });
  }

  private addSingleSlider(
    parent: HTMLElement,
    opts: {
      label: string;
      feature: HighlightFeature;
      min: number;
      max: number;
      step: number;
      get: () => number;
      set: (v: number) => void;
      format?: (v: number) => string;
      leftEnd?: string;
      rightEnd?: string;
    }
  ): void {
    const row = document.createElement('div');
    row.className = 'path-slider-row';
    this.attachHighlight(row, opts.feature);

    const header = document.createElement('div');
    header.className = 'path-slider-header';
    const labelEl = document.createElement('span');
    labelEl.className = 'path-slider-label';
    labelEl.textContent = opts.label;
    const valueEl = document.createElement('span');
    valueEl.className = 'path-slider-value';
    const fmt = opts.format ?? ((v: number) => `${Math.round(v)} %`);
    const initial = opts.get();
    valueEl.textContent = fmt(initial);
    header.append(labelEl, valueEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'path-range';
    input.min = String(opts.min);
    input.max = String(opts.max);
    input.step = String(opts.step);
    input.value = String(initial);
    input.addEventListener('input', () => {
      const val = Number(input.value);
      opts.set(val);
      valueEl.textContent = fmt(val);
      this.onDraftMutated();
    });

    row.append(header, input);

    if (opts.leftEnd || opts.rightEnd) {
      const ends = document.createElement('div');
      ends.className = 'path-slider-ends';
      const left = document.createElement('span');
      left.textContent = opts.leftEnd ?? '';
      const right = document.createElement('span');
      right.textContent = opts.rightEnd ?? '';
      ends.append(left, right);
      row.appendChild(ends);
    }

    parent.appendChild(row);
  }

  private addDualRangeSlider(
    parent: HTMLElement,
    opts: {
      label: string;
      feature: HighlightFeature;
      getMin: () => number;
      setMin: (v: number) => void;
      getMax: () => number;
      setMax: (v: number) => void;
    }
  ): void {
    const row = document.createElement('div');
    row.className = 'path-slider-row';
    this.attachHighlight(row, opts.feature);

    const header = document.createElement('div');
    header.className = 'path-slider-header';
    const labelEl = document.createElement('span');
    labelEl.className = 'path-slider-label';
    labelEl.textContent = opts.label;
    const valueEl = document.createElement('span');
    valueEl.className = 'path-slider-value';
    header.append(labelEl, valueEl);

    const wrap = document.createElement('div');
    wrap.className = 'dual-range';
    const track = document.createElement('div');
    track.className = 'dual-range-track';
    const fill = document.createElement('div');
    fill.className = 'dual-range-fill';

    const loInput = document.createElement('input');
    loInput.type = 'range';
    loInput.min = '0';
    loInput.max = '100';
    loInput.step = '1';
    loInput.setAttribute('aria-label', `${opts.label} Minimum`);

    const hiInput = document.createElement('input');
    hiInput.type = 'range';
    hiInput.min = '0';
    hiInput.max = '100';
    hiInput.step = '1';
    hiInput.setAttribute('aria-label', `${opts.label} Maximum`);

    const initialLo = Math.round(clamp01(Math.min(opts.getMin(), opts.getMax())) * 100);
    const initialHi = Math.round(clamp01(Math.max(opts.getMin(), opts.getMax())) * 100);
    loInput.value = String(initialLo);
    hiInput.value = String(initialHi);

    const syncVisual = () => {
      const lo = Number(loInput.value);
      const hi = Number(hiInput.value);
      fill.style.left = `${lo}%`;
      fill.style.width = `${Math.max(0, hi - lo)}%`;
      valueEl.textContent = lo === hi ? `${lo} %` : `${lo} – ${hi} %`;
      // When both thumbs overlap in the upper half (e.g. both at 100%), put loInput on top
      // so the user can always drag left to shrink the range; otherwise keep hiInput on top.
      if (lo === hi && lo >= 50) {
        loInput.style.zIndex = '3';
        hiInput.style.zIndex = '2';
      } else {
        loInput.style.zIndex = '2';
        hiInput.style.zIndex = '3';
      }
    };
    syncVisual();

    // Allow clicking directly on the track to move the nearer thumb (or separate overlapping thumbs)
    track.addEventListener('pointerdown', (e) => {
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
      const lo = Number(loInput.value);
      const hi = Number(hiInput.value);
      const moveLo = lo === hi ? pct < lo : Math.abs(pct - lo) <= Math.abs(pct - hi);
      if (moveLo) {
        const nextLo = Math.min(pct, hi);
        loInput.value = String(nextLo);
        opts.setMin(nextLo / 100);
      } else {
        const nextHi = Math.max(pct, lo);
        hiInput.value = String(nextHi);
        opts.setMax(nextHi / 100);
      }
      syncVisual();
      this.onDraftMutated();
    });

    loInput.addEventListener('input', () => {
      let lo = Number(loInput.value);
      const hi = Number(hiInput.value);
      if (lo > hi) {
        lo = hi;
        loInput.value = String(lo);
      }
      opts.setMin(lo / 100);
      syncVisual();
      this.onDraftMutated();
    });

    hiInput.addEventListener('input', () => {
      const lo = Number(loInput.value);
      let hi = Number(hiInput.value);
      if (hi < lo) {
        hi = lo;
        hiInput.value = String(hi);
      }
      opts.setMax(hi / 100);
      syncVisual();
      this.onDraftMutated();
    });

    wrap.append(track, fill, loInput, hiInput);
    row.append(header, wrap);
    parent.appendChild(row);
  }

  private addToggleRow(
    parent: HTMLElement,
    opts: {
      label: string;
      feature: HighlightFeature;
      get: () => boolean;
      set: (v: boolean) => void;
    }
  ): void {
    const row = document.createElement('label');
    row.className = 'path-slider-row';
    row.style.cursor = 'pointer';
    this.attachHighlight(row, opts.feature);

    const header = document.createElement('div');
    header.className = 'path-slider-header';
    const labelEl = document.createElement('span');
    labelEl.className = 'path-slider-label';
    labelEl.textContent = opts.label;

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = opts.get();
    input.style.accentColor = '#4c8bf5';
    input.style.width = '16px';
    input.style.height = '16px';
    input.style.cursor = 'pointer';
    input.addEventListener('change', () => {
      opts.set(input.checked);
      this.onDraftMutated();
    });

    header.append(labelEl, input);
    row.appendChild(header);
    parent.appendChild(row);
  }

  private addSelectRow(
    parent: HTMLElement,
    opts: {
      label: string;
      feature: HighlightFeature;
      options: readonly { value: string; label: string }[];
      get: () => string;
      set: (v: string) => void;
    }
  ): void {
    const row = document.createElement('label');
    row.className = 'path-slider-row';
    this.attachHighlight(row, opts.feature);

    const header = document.createElement('div');
    header.className = 'path-slider-header';
    const labelEl = document.createElement('span');
    labelEl.className = 'path-slider-label';
    labelEl.textContent = opts.label;

    const select = document.createElement('select');
    select.className = 'select-input';
    select.style.maxWidth = '195px';
    for (const o of opts.options) {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      select.appendChild(opt);
    }
    select.value = opts.get();
    select.addEventListener('change', () => {
      opts.set(select.value);
      this.onDraftMutated();
    });

    header.append(labelEl, select);
    row.appendChild(header);
    parent.appendChild(row);
  }

  private renderSimpleControls(): void {
    const m = this.draft;
    const isClassic = m instanceof TilePathMethodClassic;
    const isOnePoint = m instanceof TilePathMethodOnePoint;
    const isWoodcut = m instanceof TilePathMethodWoodcut;
    if (!isClassic && !isOnePoint && !isWoodcut) return;

    const group = this.createGroup(t('path.group.quick'));

    // 1. Edge curvature pills
    const edgeRow = document.createElement('div');
    edgeRow.className = 'path-slider-row';
    this.attachHighlight(edgeRow, 'interpolations');
    const edgeHeader = document.createElement('div');
    edgeHeader.className = 'path-slider-header';
    const edgeLabel = document.createElement('span');
    edgeLabel.className = 'path-slider-label';
    edgeLabel.textContent = t('path.group.edgeCurve');
    const edgeVal = document.createElement('span');
    edgeVal.className = 'path-slider-value';
    edgeHeader.append(edgeLabel, edgeVal);

    const pillsWrap = document.createElement('div');
    pillsWrap.className = 'path-edge-pills';
    const edgeStops = [
      { label: t('path.edge.angular'), value: 0 },
      { label: t('path.edge.light'), value: 2 },
      { label: t('path.edge.smooth'), value: 4 },
      { label: t('path.edge.verySmooth'), value: 6 },
    ];
    const updateEdgePills = () => {
      const cur = m._interpolations;
      edgeVal.textContent = cur === 0 ? t('path.edge.angular') : t('path.edge.segments', { n: cur });
      let nearest = edgeStops[0].value;
      let bestDist = Infinity;
      for (const s of edgeStops) {
        const d = Math.abs(s.value - cur);
        if (d < bestDist) {
          bestDist = d;
          nearest = s.value;
        }
      }
      pillsWrap.querySelectorAll<HTMLButtonElement>('.path-edge-pill').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.val) === nearest);
      });
    };

    for (const stop of edgeStops) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'path-edge-pill';
      btn.dataset.val = String(stop.value);
      btn.textContent = stop.label;
      btn.addEventListener('click', () => {
        m._interpolations = stop.value;
        updateEdgePills();
        this.onDraftMutated();
      });
      pillsWrap.appendChild(btn);
    }
    updateEdgePills();
    edgeRow.append(edgeHeader, pillsWrap);
    group.appendChild(edgeRow);

    this.addSingleSlider(group, {
      label: t('path.simple.excess'),
      feature: 'excess',
      min: 5,
      max: 100,
      step: 1,
      get: () => Math.round(m._excess * 100),
      set: (v) => (m._excess = v / 100),
      leftEnd: t('path.simple.excessLeft'),
      rightEnd: t('path.simple.excessRight'),
    });

    this.addSingleSlider(group, {
      label: t('path.simple.variance'),
      feature: 'variance',
      min: 0,
      max: 80,
      step: 1,
      get: () => Math.round(m._variance * 100),
      set: (v) => (m._variance = v / 100),
      leftEnd: t('path.simple.varianceLeft'),
      rightEnd: t('path.simple.varianceRight'),
    });

    this.addSingleSlider(group, {
      label: t('path.simple.middle'),
      feature: 'middle',
      min: 0,
      max: 100,
      step: 1,
      get: () => Math.round(m._middle * 100),
      set: (v) => (m._middle = v / 100),
      leftEnd: t('path.simple.middleLeft'),
      rightEnd: t('path.simple.middleRight'),
    });

    // 5. Einschnürung (Classic & Woodcut macro slider)
    if (isClassic || isWoodcut) {
      const getNeck = () => {
        const waistAvg = (m._waistMin + m._waistMax) * 0.5;
        if (isClassic) {
          const baseAvg = (m._baseMin + m._baseMax) * 0.5;
          return Math.round(clamp01(waistAvg * 0.65 + baseAvg * 0.35) * 100);
        }
        return Math.round(clamp01(waistAvg) * 100);
      };
      const setNeck = (pct: number) => {
        const pinch = clamp01(pct / 100);
        const waistSpan = Math.max(0.05, m._waistMax - m._waistMin);
        const waistCenter = pinch * 0.95;
        m._waistMin = clamp01(waistCenter - waistSpan * 0.5);
        m._waistMax = clamp01(waistCenter + waistSpan * 0.5);
        if (isClassic) {
          const baseSpan = Math.max(0.05, m._baseMax - m._baseMin);
          const baseCenter = clamp01(0.1 + pinch * 0.85);
          m._baseMin = clamp01(baseCenter - baseSpan * 0.5);
          m._baseMax = clamp01(baseCenter + baseSpan * 0.5);
        }
      };

      this.addSingleSlider(group, {
        label: t('path.simple.waist'),
        feature: 'waist',
        min: 0,
        max: 100,
        step: 1,
        get: getNeck,
        set: setNeck,
        leftEnd: t('path.simple.waistLeft'),
        rightEnd: t('path.simple.waistRight'),
      });
    }

    if (isWoodcut) {
      this.addSingleSlider(group, {
        label: t('path.simple.doubleChance'),
        feature: 'doubleChance',
        min: 0,
        max: 100,
        step: 1,
        get: () => Math.round(m._doubleChance * 100),
        set: (v) => (m._doubleChance = v / 100),
        leftEnd: t('path.simple.doubleChanceLeft'),
        rightEnd: t('path.simple.doubleChanceRight'),
      });

      this.addSingleSlider(group, {
        label: t('path.simple.flatChance'),
        feature: 'flatChance',
        min: 0,
        max: 100,
        step: 1,
        get: () => Math.round(m._flatChance * 100),
        set: (v) => (m._flatChance = v / 100),
        leftEnd: t('path.simple.flatChanceLeft'),
        rightEnd: t('path.simple.flatChanceRight'),
      });

      this.addSingleSlider(group, {
        label: t('path.simple.curl'),
        feature: 'curl',
        min: 0,
        max: 100,
        step: 1,
        get: () => Math.round(m._curl * 100),
        set: (v) => (m._curl = v / 100),
        leftEnd: t('path.simple.curlLeft'),
        rightEnd: t('path.simple.curlRight'),
      });

      this.addToggleRow(group, {
        label: t('path.simple.whimsies'),
        feature: 'whimsies',
        get: () => m._whimsies,
        set: (v) => {
          m._whimsies = v;
          this.renderControls();
        },
      });

      if (m._whimsies) {
        this.addSelectRow(group, {
          label: t('path.simple.whimsyTheme'),
          feature: 'whimsies',
          options: WHIMSY_THEMES.map((theme) => ({
            value: theme.id,
            label: `${theme.icon} ${getWhimsyThemeName(theme.id)} (${getWhimsyShapesForTheme(theme.id).length})`,
          })),
          get: () => m._whimsyTheme,
          set: (v) => (m._whimsyTheme = v as WhimsyThemeId),
        });
      }
    }

    // 6. Form-Variation (coupled spread of min/max pairs)
    const getVariation = () => {
      if (isClassic) {
        const avgSpread =
          ((m._heightMax - m._heightMin) +
            (m._breadthMax - m._breadthMin) +
            (m._waistMax - m._waistMin) +
            (m._baseMax - m._baseMin)) /
          4;
        return Math.round(clamp01(avgSpread / 0.7) * 100);
      }
      if (isWoodcut) {
        const avgSpread =
          ((m._heightMax - m._heightMin) +
            (m._breadthMax - m._breadthMin) +
            (m._waistMax - m._waistMin)) /
          3;
        return Math.round(clamp01(avgSpread / 0.7) * 100);
      }
      return Math.round(clamp01((m._heightMax - m._heightMin) / 0.8) * 100);
    };
    const setVariation = (pct: number) => {
      const adjustPair = (minV: number, maxV: number, maxSpread: number): [number, number] => {
        const mid = (minV + maxV) * 0.5;
        const half = (pct / 100) * maxSpread * 0.5;
        return [clamp01(mid - half), clamp01(mid + half)];
      };
      [m._heightMin, m._heightMax] = adjustPair(m._heightMin, m._heightMax, 0.8);
      if (isClassic || isWoodcut) {
        [m._breadthMin, m._breadthMax] = adjustPair(m._breadthMin, m._breadthMax, 0.75);
        [m._waistMin, m._waistMax] = adjustPair(m._waistMin, m._waistMax, 0.6);
      }
      if (isClassic) {
        [m._baseMin, m._baseMax] = adjustPair(m._baseMin, m._baseMax, 0.5);
      }
    };

    this.addSingleSlider(group, {
      label: t('path.simple.variation'),
      feature: 'variation',
      min: 0,
      max: 100,
      step: 1,
      get: getVariation,
      set: setVariation,
      leftEnd: t('path.simple.variationLeft'),
      rightEnd: t('path.simple.variationRight'),
    });

    this.controlsContainer.appendChild(group);

    // Helpful footer link to advanced mode
    const footerHint = document.createElement('div');
    footerHint.className = 'path-simple-footer-hint';
    footerHint.append(t('path.simple.footerHint'));
    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'path-link-btn';
    linkBtn.textContent = t('path.simple.showAll');
    linkBtn.addEventListener('click', () => {
      this.mode = 'advanced';
      this.syncModeButtons();
      this.renderControls();
    });
    footerHint.appendChild(linkBtn);
    this.controlsContainer.appendChild(footerHint);
  }

  private renderAdvancedControls(): void {
    const m = this.draft;
    const isClassic = m instanceof TilePathMethodClassic;
    const isOnePoint = m instanceof TilePathMethodOnePoint;
    const isWoodcut = m instanceof TilePathMethodWoodcut;
    if (!isClassic && !isOnePoint && !isWoodcut) return;

    // Group 1: Grundform & Kanten
    const baseGroup = document.createElement('div');
    baseGroup.className = 'path-group';

    const baseHeader = document.createElement('div');
    baseHeader.className = 'path-group-header';
    const baseHeading = document.createElement('div');
    baseHeading.className = 'path-group-title';
    baseHeading.textContent = t('path.group.base');

    const methodRow = document.createElement('div');
    methodRow.className = 'path-method-row';
    const methodLabel = document.createElement('span');
    methodLabel.textContent = t('path.methodLabel');
    const methodSelect = document.createElement('select');
    methodSelect.id = 'path-method';
    for (const candidate of TilePathMethod.methods) {
      const opt = document.createElement('option');
      opt.value = candidate.name;
      opt.textContent = candidate.name;
      methodSelect.appendChild(opt);
    }
    methodSelect.value = m.name;
    methodSelect.addEventListener('change', () => {
      const found = TilePathMethod.methods.find((cand) => cand.name === methodSelect.value);
      if (found) {
        this.draft = found.clone();
        this.draft.setDefault();
        this.syncPresetSelection();
        this.renderControls();
        this.drawPreview();
      }
    });
    methodRow.append(methodLabel, methodSelect);
    baseHeader.append(baseHeading, methodRow);
    baseGroup.appendChild(baseHeader);

    const baseGrid = document.createElement('div');
    baseGrid.className = 'path-slider-grid';

    this.addSingleSlider(baseGrid, {
      label: t('path.adv.excess'),
      feature: 'excess',
      min: 0,
      max: 100,
      step: 1,
      get: () => Math.round(m._excess * 100),
      set: (v) => (m._excess = v / 100),
    });

    this.addSingleSlider(baseGrid, {
      label: t('path.adv.variance'),
      feature: 'variance',
      min: 0,
      max: 100,
      step: 1,
      get: () => Math.round(m._variance * 100),
      set: (v) => (m._variance = v / 100),
    });

    this.addSingleSlider(baseGrid, {
      label: t('path.adv.middle'),
      feature: 'middle',
      min: 0,
      max: 100,
      step: 1,
      get: () => Math.round(m._middle * 100),
      set: (v) => (m._middle = v / 100),
    });

    this.addSingleSlider(baseGrid, {
      label: t('path.adv.interpolations'),
      feature: 'interpolations',
      min: 0,
      max: 10,
      step: 1,
      get: () => m._interpolations,
      set: (v) => (m._interpolations = Math.round(v)),
      format: (v) => (v === 0 ? t('path.interpZero') : t('path.edge.segments', { n: Math.round(v) })),
    });

    baseGroup.appendChild(baseGrid);
    this.controlsContainer.appendChild(baseGroup);

    // Group 2: Tab shape
    const tabGroup = this.createGroup(t('path.group.knob'));
    const tabGrid = document.createElement('div');
    tabGrid.className = 'path-slider-grid';
    this.addDualRangeSlider(tabGrid, {
      label: t('path.adv.height'),
      feature: 'height',
      getMin: () => m._heightMin,
      setMin: (v) => (m._heightMin = v),
      getMax: () => m._heightMax,
      setMax: (v) => (m._heightMax = v),
    });

    if (isClassic || isWoodcut) {
      this.addDualRangeSlider(tabGrid, {
        label: t('path.adv.breadth'),
        feature: 'breadth',
        getMin: () => m._breadthMin,
        setMin: (v) => (m._breadthMin = v),
        getMax: () => m._breadthMax,
        setMax: (v) => (m._breadthMax = v),
      });

      this.addDualRangeSlider(tabGrid, {
        label: t('path.adv.waist'),
        feature: 'waist',
        getMin: () => m._waistMin,
        setMin: (v) => (m._waistMin = v),
        getMax: () => m._waistMax,
        setMax: (v) => (m._waistMax = v),
      });
    }

    if (isClassic) {
      this.addDualRangeSlider(tabGrid, {
        label: t('path.adv.base'),
        feature: 'base',
        getMin: () => m._baseMin,
        setMin: (v) => (m._baseMin = v),
        getMax: () => m._baseMax,
        setMax: (v) => (m._baseMax = v),
      });
    }
    tabGroup.appendChild(tabGrid);
    this.controlsContainer.appendChild(tabGroup);

    // Group 3: Woodcut details (Woodcut only)
    if (isWoodcut) {
      const woodGroup = this.createGroup(t('path.group.woodcut'));
      const woodGrid = document.createElement('div');
      woodGrid.className = 'path-slider-grid';

      this.addSingleSlider(woodGrid, {
        label: t('path.adv.curl'),
        feature: 'curl',
        min: 0,
        max: 100,
        step: 1,
        get: () => Math.round(m._curl * 100),
        set: (v) => (m._curl = v / 100),
      });

      this.addSingleSlider(woodGrid, {
        label: t('path.adv.wave'),
        feature: 'wave',
        min: 0,
        max: 100,
        step: 1,
        get: () => Math.round(m._wave * 100),
        set: (v) => (m._wave = v / 100),
      });

      this.addSingleSlider(woodGrid, {
        label: t('path.adv.flatChance'),
        feature: 'flatChance',
        min: 0,
        max: 100,
        step: 1,
        get: () => Math.round(m._flatChance * 100),
        set: (v) => (m._flatChance = v / 100),
      });

      this.addSingleSlider(woodGrid, {
        label: t('path.adv.doubleChance'),
        feature: 'doubleChance',
        min: 0,
        max: 100,
        step: 1,
        get: () => Math.round(m._doubleChance * 100),
        set: (v) => (m._doubleChance = v / 100),
      });

      this.addToggleRow(woodGrid, {
        label: t('path.simple.whimsies'),
        feature: 'whimsies',
        get: () => m._whimsies,
        set: (v) => {
          m._whimsies = v;
          this.renderControls();
        },
      });

      if (m._whimsies) {
        this.addSelectRow(woodGrid, {
          label: t('path.simple.whimsyTheme'),
          feature: 'whimsies',
          options: WHIMSY_THEMES.map((theme) => ({
            value: theme.id,
            label: `${theme.icon} ${getWhimsyThemeName(theme.id)} (${getWhimsyShapesForTheme(theme.id).length})`,
          })),
          get: () => m._whimsyTheme,
          set: (v) => (m._whimsyTheme = v as WhimsyThemeId),
        });
      }

      woodGroup.appendChild(woodGrid);
      this.controlsContainer.appendChild(woodGroup);
    }

    // Group 4: Fine tuning (Classic only)
    if (isClassic) {
      const fineGroup = this.createGroup(t('path.group.fine'));
      const fineGrid = document.createElement('div');
      fineGrid.className = 'path-slider-grid';

      this.addDualRangeSlider(fineGrid, {
        label: t('path.adv.breadthHeight'),
        feature: 'breadthHeight',
        getMin: () => m._breadthHeightMin,
        setMin: (v) => (m._breadthHeightMin = v),
        getMax: () => m._breadthHeightMax,
        setMax: (v) => (m._breadthHeightMax = v),
      });

      this.addDualRangeSlider(fineGrid, {
        label: t('path.adv.waistHeight'),
        feature: 'waistHeight',
        getMin: () => m._waistHeightMin,
        setMin: (v) => (m._waistHeightMin = v),
        getMax: () => m._waistHeightMax,
        setMax: (v) => (m._waistHeightMax = v),
      });

      this.addDualRangeSlider(fineGrid, {
        label: t('path.adv.wing'),
        feature: 'wing',
        getMin: () => m._wingMin,
        setMin: (v) => (m._wingMin = v),
        getMax: () => m._wingMax,
        setMax: (v) => (m._wingMax = v),
      });

      this.addDualRangeSlider(fineGrid, {
        label: t('path.adv.flap'),
        feature: 'flap',
        getMin: () => m._flapMin,
        setMin: (v) => (m._flapMin = v),
        getMax: () => m._flapMax,
        setMax: (v) => (m._flapMax = v),
      });

      fineGroup.appendChild(fineGrid);
      this.controlsContainer.appendChild(fineGroup);
    }
  }

  private drawPreview(): void {
    const canvas = this.previewCanvas;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (this.previewView === 'grid2') {
      this.drawGridPreview(ctx, canvas.width, 2);
    } else if (this.previewView === 'grid3') {
      this.drawGridPreview(ctx, canvas.width, 3);
    } else {
      this.drawSinglePreview(ctx, canvas.width, canvas.height);
    }
  }

  private drawGridPreview(ctx: CanvasRenderingContext2D, size: number, count: number): void {
    const grid = buildPreviewGrid(this.draft, size, this.previewSeed, count);
    const fills = [
      'rgba(76, 139, 245, 0.34)',
      'rgba(56, 189, 178, 0.30)',
      'rgba(129, 140, 248, 0.30)',
      'rgba(96, 165, 250, 0.28)',
    ];

    ctx.save();
    for (let i = 0; i < grid.tiles.length; i++) {
      const poly = grid.tiles[i];
      if (poly.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let j = 1; j < poly.length; j++) ctx.lineTo(poly[j].x, poly[j].y);
      ctx.closePath();
      ctx.fillStyle = fills[i % fills.length];
      ctx.fill();
      ctx.strokeStyle = '#e6e9ef';
      ctx.lineWidth = count >= 3 ? 1.5 : 1.75;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    if (this.activeHighlight) {
      const focusSeam = count >= 3 ? (grid.seams[1] ?? grid.seams[0]) : grid.seams[0];
      if (focusSeam) {
        this.drawHighlightOverlay(ctx, focusSeam, grid.seams, grid.cornerInfos, grid.dw, grid.dh);
      }
    }
    ctx.restore();
  }

  private drawSinglePreview(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const pad = 16;
    const pw = width - pad * 2;
    const ph = height - pad * 2;

    if (this.draft instanceof TilePathMethodWoodcut && this.draft._whimsies) {
      const shapes = getWhimsyShapesForTheme(this.draft._whimsyTheme);
      const poly = TilePathMethod.withSeed(this.previewSeed, () => {
        const idx = Math.floor(TilePathMethod.r(0, shapes.length));
        const angle = TilePathMethod.rpm(0, 0.3);
        const radius = Math.min(width, height) * 0.36;
        return transformWhimsyPolygon(shapes[idx], width * 0.5, height * 0.5, radius, angle);
      });
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(76, 139, 245, 0.35)';
      ctx.fill();
      ctx.strokeStyle = '#e6e9ef';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
      return;
    }

    const result = TilePathMethod.withSeed(this.previewSeed, () => {
      const w = Math.trunc(pw / (1 + this.draft.excess));
      const h = Math.trunc(ph / (1 + this.draft.excess));
      const dw = Math.trunc((w / 2) * this.draft.excess);
      const dh = Math.trunc((h / 2) * this.draft.excess);
      const varV = (d: number) => Math.trunc(d * TilePathMethod.rpm(0, this.draft.variance));

      const tl: Point = { x: pad + dw + varV(dw), y: pad + dh + varV(dh) };
      const tr: Point = { x: pad + w + dw + varV(dw), y: pad + dh + varV(dh) };
      const bl: Point = { x: pad + dw + varV(dw), y: pad + h + dh + varV(dh) };
      const br: Point = { x: pad + w + dw + varV(dw), y: pad + h + dh + varV(dh) };

      const shift = (pts: Point[]) => pts.map((p) => ({ x: p.x + pad, y: p.y + pad }));
      const tp = shift(this.draft.getPath({ x: tl.x - pad, y: tl.y - pad }, { x: tr.x - pad, y: tr.y - pad }, w, h, dw, dh, false));
      const rp = shift(this.draft.getPath({ x: tr.x - pad, y: tr.y - pad }, { x: br.x - pad, y: br.y - pad }, w, h, dw, dh, true));
      const bp = shift(this.draft.getPath({ x: br.x - pad, y: br.y - pad }, { x: bl.x - pad, y: bl.y - pad }, w, h, dw, dh, false));
      const lp = shift(this.draft.getPath({ x: bl.x - pad, y: bl.y - pad }, { x: tl.x - pad, y: tl.y - pad }, w, h, dw, dh, true));

      const poly: Point[] = [];
      for (let i = 0; i < tp.length - 1; i++) poly.push(tp[i]);
      for (let i = 0; i < rp.length - 1; i++) poly.push(rp[i]);
      for (let i = 0; i < bp.length - 1; i++) poly.push(bp[i]);
      for (let i = 0; i < lp.length - 1; i++) poly.push(lp[i]);

      const seams: PreviewGridSeam[] = [
        { start: tl, end: tr, points: tp, excessRect: { x: pad + dw, y: pad, width: w, height: dh * 2 } },
        { start: tr, end: br, points: rp, excessRect: { x: pad + w, y: pad + dh, width: dw * 2, height: h } },
        { start: br, end: bl, points: bp, excessRect: { x: pad + dw, y: pad + h, width: w, height: dh * 2 } },
        { start: bl, end: tl, points: lp, excessRect: { x: pad, y: pad + dh, width: dw * 2, height: h } },
      ];
      const rx = Math.abs(dw * this.draft.variance);
      const ry = Math.abs(dh * this.draft.variance);
      const cornerInfos: PreviewCornerInfo[] = [
        { actual: tl, nominal: { x: pad + dw, y: pad + dh }, rx, ry },
        { actual: tr, nominal: { x: pad + w + dw, y: pad + dh }, rx, ry },
        { actual: br, nominal: { x: pad + w + dw, y: pad + h + dh }, rx, ry },
        { actual: bl, nominal: { x: pad + dw, y: pad + h + dh }, rx, ry },
      ];
      return { poly, seams, cornerInfos, dw, dh };
    });

    if (result.poly.length < 3) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(result.poly[0].x, result.poly[0].y);
    for (let i = 1; i < result.poly.length; i++) ctx.lineTo(result.poly[i].x, result.poly[i].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(76, 139, 245, 0.35)';
    ctx.fill();
    ctx.strokeStyle = '#e6e9ef';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    if (this.activeHighlight) {
      this.drawHighlightOverlay(ctx, result.seams[0], result.seams, result.cornerInfos, result.dw, result.dh);
    }
    ctx.restore();
  }

  private drawHighlightOverlay(
    ctx: CanvasRenderingContext2D,
    seam: PreviewGridSeam,
    allSeams: PreviewGridSeam[],
    cornerInfos: PreviewCornerInfo[],
    dw: number,
    dh: number
  ): void {
    const feature = this.activeHighlight;
    if (!feature || seam.points.length < 2) return;

    const accent = '#fbbf24';
    const accentSoft = 'rgba(251, 191, 36, 0.28)';
    const accentBand = 'rgba(251, 191, 36, 0.36)';

    const drawDot = (p: Point, r = 4.5) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    const drawSeamStroke = (sm: PreviewGridSeam, width = 3) => {
      ctx.beginPath();
      ctx.moveTo(sm.points[0].x, sm.points[0].y);
      for (let i = 1; i < sm.points.length; i++) ctx.lineTo(sm.points[i].x, sm.points[i].y);
      ctx.strokeStyle = accent;
      ctx.lineWidth = width;
      ctx.stroke();
    };

    const drawRangeBand = (a: Point, b: Point, capLen = 5) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      ctx.save();
      if (d > 0.5) {
        const px = (-dy / d) * capLen;
        const py = (dx / d) * capLen;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = accentBand;
        ctx.lineWidth = 8;
        ctx.lineCap = 'butt';
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.75;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(a.x - px, a.y - py);
        ctx.lineTo(a.x + px, a.y + py);
        ctx.moveTo(b.x - px, b.y - py);
        ctx.lineTo(b.x + px, b.y + py);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(a.x, a.y, 5, 0, Math.PI * 2);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    };

    // Baseline vector & unit normal (same orientation as TilePathMethod.getPath)
    const s = seam.start;
    const e = seam.end;
    const vx = e.x - s.x;
    const vy = e.y - s.y;
    const len = Math.hypot(vx, vy) || 1;
    const ux = vx / len;
    const uy = vy / len;
    const nx = vy / len;
    const ny = -vx / len;
    const pt = (v: number, n: number): Point => ({
      x: s.x + vx * v + nx * n,
      y: s.y + vy * v + ny * n,
    });

    // Locate apex (furthest perpendicular point from baseline)
    let apexIdx = Math.floor(seam.points.length / 2);
    let maxDist = 0;
    let signedN5 = 0;
    for (let i = 1; i < seam.points.length - 1; i++) {
      const dx = seam.points[i].x - s.x;
      const dy = seam.points[i].y - s.y;
      const d = dx * nx + dy * ny;
      if (Math.abs(d) > maxDist) {
        maxDist = Math.abs(d);
        signedN5 = d;
        apexIdx = i;
      }
    }
    const apex = seam.points[apexIdx];
    const apexProj = (apex.x - s.x) * ux + (apex.y - s.y) * uy;
    const v5 = apexProj / len;
    const baseFoot = pt(v5, 0);

    if (feature === 'variance') {
      for (const c of cornerInfos) {
        ctx.save();
        if (c.rx > 0.5 && c.ry > 0.5) {
          ctx.fillStyle = accentSoft;
          ctx.fillRect(c.nominal.x - c.rx, c.nominal.y - c.ry, c.rx * 2, c.ry * 2);
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(c.nominal.x - c.rx, c.nominal.y - c.ry, c.rx * 2, c.ry * 2);
        } else if (c.rx > 0.5) {
          drawRangeBand({ x: c.nominal.x - c.rx, y: c.nominal.y }, { x: c.nominal.x + c.rx, y: c.nominal.y }, 4);
        } else if (c.ry > 0.5) {
          drawRangeBand({ x: c.nominal.x, y: c.nominal.y - c.ry }, { x: c.nominal.x, y: c.nominal.y + c.ry }, 4);
        }
        ctx.restore();
        drawDot(c.actual, 4);
      }
      return;
    }

    if (feature === 'variation' || feature === 'whimsies') {
      for (const each of allSeams) drawSeamStroke(each, 2.75);
      return;
    }

    if (feature === 'interpolations') {
      drawSeamStroke(seam, 2.5);
      const step = Math.max(1, Math.floor(seam.points.length / 18));
      for (let i = 0; i < seam.points.length; i += step) {
        drawDot(seam.points[i], 3);
      }
      return;
    }

    if (feature === 'excess') {
      const r = seam.excessRect;
      ctx.save();
      ctx.fillStyle = accentSoft;
      ctx.fillRect(r.x, r.y, r.width, r.height);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(r.x, r.y, r.width, r.height);
      ctx.restore();
      drawSeamStroke(seam, 2.5);
      return;
    }

    // Draw dashed baseline for all tab-specific highlights
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    const m = this.draft;
    const isClassic = m instanceof TilePathMethodClassic;
    const isOnePoint = m instanceof TilePathMethodOnePoint;
    const isWoodcut = m instanceof TilePathMethodWoodcut;
    if (!isClassic && !isOnePoint && !isWoodcut) return;

    if (isWoodcut && (feature === 'curl' || feature === 'doubleChance' || feature === 'flatChance' || feature === 'wave' || feature === 'breadth' || feature === 'waist')) {
      if (feature === 'flatChance') {
        for (const each of allSeams) drawSeamStroke(each, 2.5);
        return;
      }
      drawSeamStroke(seam, 2.75);
      if (feature === 'doubleChance') {
        drawDot(seam.points[Math.round((seam.points.length - 1) * 0.30)], 4);
        drawDot(seam.points[Math.round((seam.points.length - 1) * 0.70)], 4);
      } else {
        drawDot(apex, 4.5);
      }
      return;
    }

    if (feature === 'middle') {
      const halfSpan = 0.25 * m._middle;
      drawRangeBand(pt(0.5 - halfSpan, 0), pt(0.5 + halfSpan, 0), 6);
      drawDot(baseFoot, 4.5);
      return;
    }

    if (feature === 'height') {
      // Exact ray intersection from baseFoot along normal to the excessRect boundary
      const r = seam.excessRect;
      const candidates: number[] = [];
      if (Math.abs(nx) > 0.1) {
        candidates.push((r.x - baseFoot.x) / nx, (r.x + r.width - baseFoot.x) / nx);
      }
      if (Math.abs(ny) > 0.1) {
        candidates.push((r.y - baseFoot.y) / ny, (r.y + r.height - baseFoot.y) / ny);
      }
      let nNeg = -Infinity;
      let nPos = Infinity;
      for (const c of candidates) {
        if (c <= 0 && c > nNeg) nNeg = c;
        if (c >= 0 && c < nPos) nPos = c;
      }
      const nBound = signedN5 < 0 ? nNeg : nPos;
      if (Number.isFinite(nBound)) {
        const pMin = pt(v5, nBound * m._heightMin);
        const pMax = pt(v5, nBound * m._heightMax);
        drawRangeBand(pMin, pMax, 6);
      }
      drawDot(apex, 4.5);
      return;
    }

    if (!isClassic) return;

    // Helper to pick symmetric points along the seam around apexIdx for current rolled indicator
    const sampleFraction = (frac: number): [Point, Point] => {
      const leftIdx = Math.max(1, Math.min(apexIdx - 1, Math.round(apexIdx * frac)));
      const rightIdx = Math.min(
        seam.points.length - 2,
        Math.max(apexIdx + 1, Math.round(seam.points.length - 1 - (seam.points.length - 1 - apexIdx) * frac))
      );
      return [seam.points[leftIdx], seam.points[rightIdx]];
    };

    const rNormVal = (min: number, max: number, t: number) => min + (max - min) * t;
    const avgBreadth = (m._breadthMin + m._breadthMax) * 0.5;
    const avgBreadthH = (m._breadthHeightMin + m._breadthHeightMax) * 0.5;
    const avgWaistH = (m._waistHeightMin + m._waistHeightMax) * 0.5;
    const avgBase = (m._baseMin + m._baseMax) * 0.5;
    const hwAvg = rNormVal(0.06, 0.19, avgBreadth);
    const v4Avg = v5 - hwAvg;
    const v6Avg = v5 + hwAvg;
    const n4Avg = signedN5 * avgBreadthH;
    const v2Max = hwAvg * 0.9;
    const v2Avg = v4Avg + rNormVal(-v2Max, v2Max, avgBase);
    const v8Avg = v6Avg - rNormVal(-v2Max, v2Max, avgBase);

    if (feature === 'breadth') {
      const hwMin = rNormVal(0.06, 0.19, m._breadthMin);
      const hwMax = rNormVal(0.06, 0.19, m._breadthMax);
      drawRangeBand(pt(v5 - hwMax, n4Avg), pt(v5 - hwMin, n4Avg), 5);
      drawRangeBand(pt(v5 + hwMin, n4Avg), pt(v5 + hwMax, n4Avg), 5);
      const [pL, pR] = sampleFraction(0.78);
      drawDot(pL, 4);
      drawDot(pR, 4);
      return;
    }

    if (feature === 'breadthHeight') {
      const nMin = signedN5 * m._breadthHeightMin;
      const nMax = signedN5 * m._breadthHeightMax;
      drawRangeBand(pt(v4Avg, nMin), pt(v4Avg, nMax), 5);
      drawRangeBand(pt(v6Avg, nMin), pt(v6Avg, nMax), 5);
      const [pL, pR] = sampleFraction(0.78);
      drawDot(pL, 4);
      drawDot(pR, 4);
      return;
    }

    if (feature === 'waist') {
      const nWaist = n4Avg * avgWaistH;
      const wMin = hwAvg * 0.7 * m._waistMin;
      const wMax = hwAvg * 0.7 * m._waistMax;
      drawRangeBand(pt(v4Avg + wMin, nWaist), pt(v4Avg + wMax, nWaist), 5);
      drawRangeBand(pt(v6Avg - wMax, nWaist), pt(v6Avg - wMin, nWaist), 5);
      const [pL, pR] = sampleFraction(0.56);
      drawDot(pL, 4);
      drawDot(pR, 4);
      return;
    }

    if (feature === 'waistHeight') {
      const avgWaist = (m._waistMin + m._waistMax) * 0.5;
      const v3Avg = v4Avg + hwAvg * 0.7 * avgWaist;
      const v7Avg = v6Avg - hwAvg * 0.7 * avgWaist;
      const nMin = n4Avg * m._waistHeightMin;
      const nMax = n4Avg * m._waistHeightMax;
      drawRangeBand(pt(v3Avg, nMin), pt(v3Avg, nMax), 5);
      drawRangeBand(pt(v7Avg, nMin), pt(v7Avg, nMax), 5);
      const [pL, pR] = sampleFraction(0.56);
      drawDot(pL, 4);
      drawDot(pR, 4);
      return;
    }

    if (feature === 'base') {
      const bMinL = v4Avg + rNormVal(-v2Max, v2Max, m._baseMin);
      const bMaxL = v4Avg + rNormVal(-v2Max, v2Max, m._baseMax);
      const bMinR = v6Avg - rNormVal(-v2Max, v2Max, m._baseMin);
      const bMaxR = v6Avg - rNormVal(-v2Max, v2Max, m._baseMax);
      drawRangeBand(pt(bMinL, 0), pt(bMaxL, 0), 5);
      drawRangeBand(pt(bMaxR, 0), pt(bMinR, 0), 5);
      const [pL, pR] = sampleFraction(0.38);
      drawDot(pL, 4);
      drawDot(pR, 4);
      return;
    }

    if (feature === 'wing') {
      const wMinL = v2Avg * rNormVal(0.2, 0.8, m._wingMin);
      const wMaxL = v2Avg * rNormVal(0.2, 0.8, m._wingMax);
      const wMinR = 1 + (v8Avg - 1) * rNormVal(0.2, 0.8, m._wingMin);
      const wMaxR = 1 + (v8Avg - 1) * rNormVal(0.2, 0.8, m._wingMax);
      drawRangeBand(pt(wMinL, 0), pt(wMaxL, 0), 5);
      drawRangeBand(pt(wMaxR, 0), pt(wMinR, 0), 5);
      const [pL, pR] = sampleFraction(0.2);
      drawDot(pL, 4);
      drawDot(pR, 4);
      return;
    }

    if (feature === 'flap') {
      const avgWing = (m._wingMin + m._wingMax) * 0.5;
      const v1Avg = v2Avg * rNormVal(0.2, 0.8, avgWing);
      const v9Avg = 1 + (v8Avg - 1) * rNormVal(0.2, 0.8, avgWing);
      const d = Math.min(dw, dh);
      const fMinL = d * v2Avg * 0.6 * m._flapMin;
      const fMaxL = d * v2Avg * 0.6 * m._flapMax;
      const fMinR = d * (1 - v8Avg) * 0.6 * m._flapMin;
      const fMaxR = d * (1 - v8Avg) * 0.6 * m._flapMax;
      drawRangeBand(pt(v1Avg, fMinL), pt(v1Avg, fMaxL), 4);
      drawRangeBand(pt(v1Avg, -fMinL), pt(v1Avg, -fMaxL), 4);
      drawRangeBand(pt(v9Avg, fMinR), pt(v9Avg, fMaxR), 4);
      drawRangeBand(pt(v9Avg, -fMinR), pt(v9Avg, -fMaxR), 4);
      const [pL, pR] = sampleFraction(0.2);
      drawDot(pL, 4);
      drawDot(pR, 4);
    }
  }
}
