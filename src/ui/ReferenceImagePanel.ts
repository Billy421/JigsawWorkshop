import { Jigsaw } from '../core/Jigsaw';
import { computeWheelZoomScale } from '../core/WheelInput';
import { t } from '../i18n';

export interface ReferencePanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ReferenceImageTransform {
  scale: number;
  dw: number;
  dh: number;
  ox: number;
  oy: number;
  panX: number;
  panY: number;
}

const DEFAULT_MARGIN = 16;
const CLAMP_MARGIN = 12;
const MIN_PANEL_WIDTH = 180;
const MIN_PANEL_HEIGHT = 140;
const MAX_PANEL_WIDTH = 760;
const MAX_PANEL_HEIGHT = 600;
const HEADER_HEIGHT = 32;
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const IMAGE_PADDING = 6;

export function clampReferencePanelRect(
  rect: ReferencePanelRect,
  containerWidth: number,
  containerHeight: number,
  margin = CLAMP_MARGIN,
  minWidth = MIN_PANEL_WIDTH,
  minHeight = MIN_PANEL_HEIGHT
): ReferencePanelRect {
  const availW = Math.max(120, containerWidth - margin * 2);
  const availH = Math.max(100, containerHeight - margin * 2);
  const effectiveMinW = Math.min(minWidth, availW);
  const effectiveMinH = Math.min(minHeight, availH);
  const effectiveMaxW = Math.max(effectiveMinW, Math.min(MAX_PANEL_WIDTH, availW));
  const effectiveMaxH = Math.max(effectiveMinH, Math.min(MAX_PANEL_HEIGHT, availH));

  const width = Math.round(Math.min(Math.max(rect.width, effectiveMinW), effectiveMaxW));
  const height = Math.round(Math.min(Math.max(rect.height, effectiveMinH), effectiveMaxH));
  const maxX = Math.max(margin, containerWidth - width - margin);
  const maxY = Math.max(margin, containerHeight - height - margin);
  const x = Math.round(Math.min(Math.max(rect.x, margin), maxX));
  const y = Math.round(Math.min(Math.max(rect.y, margin), maxY));

  return { x, y, width, height };
}

export function computeInitialReferencePanelRect(
  imageWidth: number,
  imageHeight: number,
  containerWidth: number,
  containerHeight: number,
  margin = DEFAULT_MARGIN,
  headerHeight = HEADER_HEIGHT
): ReferencePanelRect {
  const iw = Math.max(1, imageWidth);
  const ih = Math.max(1, imageHeight);
  const aspect = iw / ih;

  const maxPanelW = Math.max(MIN_PANEL_WIDTH, Math.min(340, containerWidth - margin * 2));
  const maxPanelH = Math.max(MIN_PANEL_HEIGHT, Math.min(320, containerHeight - margin * 2));
  const maxImgW = Math.max(80, maxPanelW - IMAGE_PADDING * 2);
  const maxImgH = Math.max(60, maxPanelH - headerHeight - IMAGE_PADDING * 2);

  let imgW = Math.min(280, maxImgW);
  let imgH = imgW / aspect;
  if (imgH > maxImgH) {
    imgH = maxImgH;
    imgW = imgH * aspect;
  }

  const width = Math.max(200, Math.min(maxPanelW, Math.round(imgW + IMAGE_PADDING * 2)));
  const height = Math.max(160, Math.min(maxPanelH, Math.round(imgH + headerHeight + IMAGE_PADDING * 2)));

  return clampReferencePanelRect(
    {
      x: containerWidth - width - margin,
      y: containerHeight - height - margin,
      width,
      height,
    },
    containerWidth,
    containerHeight,
    margin
  );
}

export function computeReferenceImageTransform(
  imageWidth: number,
  imageHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  zoom: number,
  panX: number,
  panY: number,
  padding = IMAGE_PADDING
): ReferenceImageTransform {
  const iw = Math.max(1, imageWidth);
  const ih = Math.max(1, imageHeight);
  const availW = Math.max(1, canvasWidth - padding * 2);
  const availH = Math.max(1, canvasHeight - padding * 2);
  const baseScale = Math.max(1e-4, Math.min(availW / iw, availH / ih));
  const safeZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  const scale = baseScale * safeZoom;
  const dw = iw * scale;
  const dh = ih * scale;
  const maxPanX = Math.max(0, (dw - canvasWidth) * 0.5);
  const maxPanY = Math.max(0, (dh - canvasHeight) * 0.5);
  const clampedPanX = Math.min(Math.max(panX, -maxPanX), maxPanX) || 0;
  const clampedPanY = Math.min(Math.max(panY, -maxPanY), maxPanY) || 0;

  return {
    scale,
    dw,
    dh,
    ox: (canvasWidth - dw) * 0.5 + clampedPanX,
    oy: (canvasHeight - dh) * 0.5 + clampedPanY,
    panX: clampedPanX,
    panY: clampedPanY,
  };
}

export function computeResizedReferencePanelRect(
  startRect: ReferencePanelRect,
  dx: number,
  dy: number,
  imageWidth: number,
  imageHeight: number,
  containerWidth: number,
  containerHeight: number,
  lockAspect: boolean,
  headerHeight = HEADER_HEIGHT,
  margin = CLAMP_MARGIN
): ReferencePanelRect {
  if (!lockAspect) {
    return clampReferencePanelRect(
      {
        ...startRect,
        width: startRect.width + dx,
        height: startRect.height + dy,
      },
      containerWidth,
      containerHeight,
      margin
    );
  }

  const aspect = Math.max(1, imageWidth) / Math.max(1, imageHeight);
  const availW = Math.max(120, containerWidth - margin * 2);
  const availH = Math.max(100, containerHeight - margin * 2);
  const effectiveMinW = Math.min(MIN_PANEL_WIDTH, availW);
  const effectiveMinH = Math.min(MIN_PANEL_HEIGHT, availH);
  const effectiveMaxW = Math.max(effectiveMinW, Math.min(MAX_PANEL_WIDTH, availW));
  const effectiveMaxH = Math.max(effectiveMinH, Math.min(MAX_PANEL_HEIGHT, availH));

  const pad2 = IMAGE_PADDING * 2;
  const candFromX = startRect.width + dx - pad2;
  const candFromY = (startRect.height + dy - headerHeight - pad2) * aspect;
  let imgW = Math.abs(dx) >= Math.abs(dy) * aspect ? candFromX : candFromY;

  const minImgWFromW = Math.max(1, effectiveMinW - pad2);
  const maxImgWFromW = Math.max(minImgWFromW, effectiveMaxW - pad2);
  const minImgWFromH = Math.max(1, (effectiveMinH - headerHeight - pad2) * aspect);
  const maxImgWFromH = Math.max(1, (effectiveMaxH - headerHeight - pad2) * aspect);
  const minImgW = Math.max(minImgWFromW, minImgWFromH);
  const maxImgW = Math.min(maxImgWFromW, maxImgWFromH);

  if (minImgW <= maxImgW) {
    imgW = Math.min(Math.max(imgW, minImgW), maxImgW);
  } else {
    imgW = Math.min(maxImgWFromW, maxImgWFromH);
  }

  const width = Math.round(imgW + pad2);
  const height = Math.round(imgW / aspect + headerHeight + pad2);

  return clampReferencePanelRect(
    {
      x: startRect.x,
      y: startRect.y,
      width,
      height,
    },
    containerWidth,
    containerHeight,
    margin
  );
}

export interface ReferenceImagePanelCallbacks {
  getJigsaw: () => Jigsaw | null;
}

type InteractionMode = 'move' | 'pan' | 'resize' | null;

export class ReferenceImagePanel {
  private readonly btnToggle = document.getElementById('btn-reference') as HTMLButtonElement;
  private readonly panel = document.getElementById('reference-panel')!;
  private readonly header = document.getElementById('reference-panel-header')!;
  private readonly canvasWrap = document.getElementById('reference-canvas-wrap')!;
  private readonly canvas = document.getElementById('reference-canvas') as HTMLCanvasElement;
  private readonly btnZoomReset = document.getElementById('btn-ref-zoom-reset') as HTMLButtonElement;
  private readonly btnAspect = document.getElementById('btn-ref-aspect') as HTMLButtonElement;
  private readonly btnClose = document.getElementById('btn-ref-close') as HTMLButtonElement;
  private readonly resizeHandle = document.getElementById('reference-resize-handle')!;
  private readonly container = this.panel.parentElement!;

  private rect: ReferencePanelRect = { x: 0, y: 0, width: 292, height: 220 };
  private hasCustomRect = false;
  private lockAspect = true;
  private zoom = 1;
  private panX = 0;
  private panY = 0;

  private mode: InteractionMode = null;
  private startClientX = 0;
  private startClientY = 0;
  private startRect: ReferencePanelRect = { x: 0, y: 0, width: 292, height: 220 };
  private startPanX = 0;
  private startPanY = 0;

  constructor(private readonly callbacks: ReferenceImagePanelCallbacks) {
    this.syncAspectUI();
    this.initEvents();
  }

  private getHeaderHeight(): number {
    return this.header.offsetHeight || HEADER_HEIGHT;
  }

  private syncAspectUI(): void {
    this.btnAspect.setAttribute('aria-pressed', String(this.lockAspect));
    this.btnAspect.title = this.lockAspect
      ? t('ref.aspectLockedTitle')
      : t('ref.aspectUnlockedTitle');
  }

  public refreshLocale(): void {
    this.syncAspectUI();
  }

  public isOpen(): boolean {
    return !this.panel.classList.contains('hidden');
  }

  public open(): void {
    const jigsaw = this.callbacks.getJigsaw();
    if (!jigsaw) return;

    const { width: cw, height: ch } = this.getContainerSize();
    if (!this.hasCustomRect) {
      this.rect = computeInitialReferencePanelRect(jigsaw.imageWidth, jigsaw.imageHeight, cw, ch);
    } else {
      this.rect = clampReferencePanelRect(this.rect, cw, ch);
    }

    this.applyRect();
    this.panel.classList.remove('hidden');
    this.btnToggle.setAttribute('aria-pressed', 'true');
    this.render();
  }

  public close(): void {
    this.endInteraction();
    this.panel.classList.add('hidden');
    this.btnToggle.setAttribute('aria-pressed', 'false');
  }

  public toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  public onPuzzleChanged(hasPuzzle: boolean): void {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.hasCustomRect = false;
    this.syncZoomUI();

    if (!hasPuzzle) {
      this.close();
      return;
    }

    if (this.isOpen()) {
      const jigsaw = this.callbacks.getJigsaw();
      if (jigsaw) {
        const { width: cw, height: ch } = this.getContainerSize();
        this.rect = computeInitialReferencePanelRect(jigsaw.imageWidth, jigsaw.imageHeight, cw, ch);
        this.applyRect();
      }
      this.render();
    }
  }

  public onContainerResized(): void {
    if (!this.isOpen()) return;
    const { width: cw, height: ch } = this.getContainerSize();
    this.rect = clampReferencePanelRect(this.rect, cw, ch);
    this.applyRect();
    this.render();
  }

  private getContainerSize(): { width: number; height: number } {
    return {
      width: Math.max(1, this.container.clientWidth || window.innerWidth),
      height: Math.max(1, this.container.clientHeight || window.innerHeight),
    };
  }

  private applyRect(): void {
    this.panel.style.left = `${this.rect.x}px`;
    this.panel.style.top = `${this.rect.y}px`;
    this.panel.style.width = `${this.rect.width}px`;
    this.panel.style.height = `${this.rect.height}px`;
  }

  private syncZoomUI(): void {
    const zoomed = this.zoom > 1.01;
    this.panel.classList.toggle('is-zoomed', zoomed);
    this.btnZoomReset.classList.toggle('hidden', !zoomed);
    if (zoomed) {
      this.btnZoomReset.textContent = `${Math.round(this.zoom * 100)} %`;
    }
  }

  private resetZoom(): void {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.syncZoomUI();
    this.render();
  }

  private zoomAtPoint(targetZoom: number, localX: number, localY: number): void {
    const jigsaw = this.callbacks.getJigsaw();
    if (!jigsaw) return;
    const cw = Math.max(1, this.canvasWrap.clientWidth);
    const ch = Math.max(1, this.canvasWrap.clientHeight);
    const iw = jigsaw.imageWidth || 1;
    const ih = jigsaw.imageHeight || 1;

    const prev = computeReferenceImageTransform(iw, ih, cw, ch, this.zoom, this.panX, this.panY);
    const imgX = (localX - prev.ox) / prev.scale;
    const imgY = (localY - prev.oy) / prev.scale;

    const clampedZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, targetZoom));
    const baseScale = prev.scale / Math.max(MIN_ZOOM, this.zoom);
    const nextScale = baseScale * clampedZoom;
    const nextDw = iw * nextScale;
    const nextDh = ih * nextScale;

    this.zoom = clampedZoom;
    if (this.zoom <= 1.001) {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
    } else {
      const rawPanX = localX - imgX * nextScale - (cw - nextDw) * 0.5;
      const rawPanY = localY - imgY * nextScale - (ch - nextDh) * 0.5;
      const next = computeReferenceImageTransform(iw, ih, cw, ch, this.zoom, rawPanX, rawPanY);
      this.panX = next.panX;
      this.panY = next.panY;
    }
    this.syncZoomUI();
    this.render();
  }

  private endInteraction(): void {
    this.mode = null;
    this.panel.classList.remove('is-dragging', 'is-panning');
  }

  private initEvents(): void {
    // Prevent interactions inside the reference panel from leaking to the GL canvas
    const stopPropagation = (e: Event) => e.stopPropagation();
    this.panel.addEventListener('mousedown', stopPropagation);
    this.panel.addEventListener('pointerdown', stopPropagation);
    this.panel.addEventListener('wheel', stopPropagation);
    this.panel.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    this.btnClose.addEventListener('click', () => this.close());
    this.btnZoomReset.addEventListener('click', () => this.resetZoom());
    this.btnAspect.addEventListener('click', () => {
      this.lockAspect = !this.lockAspect;
      this.syncAspectUI();
      if (this.lockAspect && this.isOpen()) {
        const jigsaw = this.callbacks.getJigsaw();
        if (jigsaw) {
          const { width: cw, height: ch } = this.getContainerSize();
          this.rect = computeResizedReferencePanelRect(
            this.rect,
            0,
            0,
            jigsaw.imageWidth,
            jigsaw.imageHeight,
            cw,
            ch,
            true,
            this.getHeaderHeight()
          );
          this.applyRect();
          this.render();
        }
      }
    });

    this.header.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      this.mode = 'move';
      this.startClientX = e.clientX;
      this.startClientY = e.clientY;
      this.startRect = { ...this.rect };
      this.panel.classList.add('is-dragging');
      this.header.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.startClientX = e.clientX;
      this.startClientY = e.clientY;
      if (this.zoom > 1.01) {
        this.mode = 'pan';
        this.startPanX = this.panX;
        this.startPanY = this.panY;
        this.panel.classList.add('is-panning');
      } else {
        this.mode = 'move';
        this.startRect = { ...this.rect };
        this.panel.classList.add('is-dragging');
      }
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.resizeHandle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.mode = 'resize';
      this.startClientX = e.clientX;
      this.startClientY = e.clientY;
      this.startRect = { ...this.rect };
      this.resizeHandle.setPointerCapture(e.pointerId);
    });

    const onPointerMove = (e: PointerEvent) => {
      if (!this.mode) return;
      const dx = e.clientX - this.startClientX;
      const dy = e.clientY - this.startClientY;
      if (this.mode === 'move') {
        const { width: cw, height: ch } = this.getContainerSize();
        this.rect = clampReferencePanelRect(
          {
            ...this.startRect,
            x: this.startRect.x + dx,
            y: this.startRect.y + dy,
          },
          cw,
          ch
        );
        this.hasCustomRect = true;
        this.applyRect();
      } else if (this.mode === 'resize') {
        const { width: cw, height: ch } = this.getContainerSize();
        const jigsaw = this.callbacks.getJigsaw();
        this.rect = computeResizedReferencePanelRect(
          this.startRect,
          dx,
          dy,
          jigsaw?.imageWidth ?? 1,
          jigsaw?.imageHeight ?? 1,
          cw,
          ch,
          this.lockAspect,
          this.getHeaderHeight()
        );
        this.hasCustomRect = true;
        this.applyRect();
        this.render();
      } else if (this.mode === 'pan') {
        const jigsaw = this.callbacks.getJigsaw();
        if (!jigsaw) return;
        const cw = Math.max(1, this.canvasWrap.clientWidth);
        const ch = Math.max(1, this.canvasWrap.clientHeight);
        const tf = computeReferenceImageTransform(
          jigsaw.imageWidth,
          jigsaw.imageHeight,
          cw,
          ch,
          this.zoom,
          this.startPanX + dx,
          this.startPanY + dy
        );
        this.panX = tf.panX;
        this.panY = tf.panY;
        this.render();
      }
    };

    const onPointerUp = () => {
      if (this.mode) this.endInteraction();
    };

    for (const el of [this.header, this.canvas, this.resizeHandle]) {
      el.addEventListener('pointermove', onPointerMove);
      el.addEventListener('pointerup', onPointerUp);
      el.addEventListener('pointercancel', onPointerUp);
    }

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.isOpen() || e.deltaY === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = this.canvas.getBoundingClientRect();
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        const factor = computeWheelZoomScale(e.deltaY, e.deltaMode, e.ctrlKey, e.altKey, 0.9988, 0.9996);
        this.zoomAtPoint(this.zoom * factor, localX, localY);
      },
      { passive: false }
    );

    this.canvas.addEventListener('dblclick', (e) => {
      if (!this.isOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.zoom > 1.01) {
        this.resetZoom();
      } else {
        const rect = this.canvas.getBoundingClientRect();
        this.zoomAtPoint(2.5, e.clientX - rect.left, e.clientY - rect.top);
      }
    });
  }

  private render(): void {
    if (!this.isOpen()) return;
    const jigsaw = this.callbacks.getJigsaw();
    if (!jigsaw) return;

    const cssW = Math.max(1, this.canvasWrap.clientWidth);
    const cssH = Math.max(1, this.canvasWrap.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(cssW * dpr));
    const targetH = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== targetW) this.canvas.width = targetW;
    if (this.canvas.height !== targetH) this.canvas.height = targetH;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#14171d';
    ctx.fillRect(0, 0, cssW, cssH);

    const img = jigsaw.getPreviewImage();
    if (!img) return;

    const fullW = Math.max(1, jigsaw.imageWidth);
    const fullH = Math.max(1, jigsaw.imageHeight);
    const tf = computeReferenceImageTransform(fullW, fullH, cssW, cssH, this.zoom, this.panX, this.panY);
    this.panX = tf.panX;
    this.panY = tf.panY;

    const outline = jigsaw.outline;
    if (outline && outline.length >= 3) {
      const sx = tf.dw / fullW;
      const sy = tf.dh / fullH;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(tf.ox + outline[0].x * sx, tf.oy + outline[0].y * sy);
      for (let i = 1; i < outline.length; i++) {
        ctx.lineTo(tf.ox + outline[i].x * sx, tf.oy + outline[i].y * sy);
      }
      ctx.closePath();
      ctx.save();
      ctx.clip();
      ctx.drawImage(img, tf.ox, tf.oy, tf.dw, tf.dh);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.drawImage(img, tf.ox, tf.oy, tf.dw, tf.dh);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(tf.ox + 0.5, tf.oy + 0.5, Math.max(0, tf.dw - 1), Math.max(0, tf.dh - 1));
    }

    this.syncZoomUI();
  }
}
