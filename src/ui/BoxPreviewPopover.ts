import { Bounds } from '../core/Bounds';
import { Box, getBoxLabel } from '../core/Box';
import { Jigsaw } from '../core/Jigsaw';
import { Settings } from '../core/Settings';
import { TileGroup } from '../core/TileGroup';
import { Color, isLightColor } from '../core/types';
import { t } from '../i18n';

export interface BoxPreviewViewport {
  scale: number;
  tx: number;
  ty: number;
}

export interface BoxPreviewAnchorRect {
  left: number;
  right: number;
  bottom: number;
}

export function computeBoxPreviewViewport(
  bounds: Bounds,
  canvasWidth: number,
  canvasHeight: number,
  padding = 12,
  maxScale = 1.25
): BoxPreviewViewport {
  const availW = Math.max(1, canvasWidth - padding * 2);
  const availH = Math.max(1, canvasHeight - padding * 2);
  const safeW = Math.max(1e-3, bounds.width);
  const safeH = Math.max(1e-3, bounds.height);
  const scale = Math.min(maxScale, availW / safeW, availH / safeH);
  const cx = (bounds.xMin + bounds.xMax) * 0.5;
  const cy = (bounds.yMin + bounds.yMax) * 0.5;
  return {
    scale,
    tx: canvasWidth * 0.5 - cx * scale,
    ty: canvasHeight * 0.5 - cy * scale,
  };
}

export function computeBoxPreviewPosition(
  anchorRect: BoxPreviewAnchorRect,
  popoverWidth: number,
  viewportWidth: number,
  margin = 12
): { left: number; top: number } {
  const idealLeft = (anchorRect.left + anchorRect.right) * 0.5 - popoverWidth * 0.5;
  const maxLeft = Math.max(margin, viewportWidth - popoverWidth - margin);
  const clampedLeft = Math.min(Math.max(margin, idealLeft), maxLeft);
  return {
    left: Math.round(clampedLeft),
    top: Math.round(anchorRect.bottom + 8),
  };
}

export function formatBoxPreviewCount(groupCount: number, tileCount: number): string {
  if (tileCount <= 0) return t('common.empty');
  const tileText = tileCount === 1 ? t('count.pieceOne') : t('count.pieceMany', { n: tileCount });
  if (groupCount === tileCount) return tileText;
  const groupText = groupCount === 1 ? t('count.groupOne') : t('count.groupMany', { n: groupCount });
  return `${tileText} · ${groupText}`;
}

export interface BoxPreviewHintRow {
  trigger: string;
  action: string;
}

export function buildBoxPreviewHints(
  boxId: number,
  isEmpty: boolean,
  isDropTarget: boolean
): BoxPreviewHintRow[] {
  const rows: BoxPreviewHintRow[] = [];
  if (!isEmpty) {
    rows.push({
      trigger: t('box.hint.keyClick'),
      action: boxId === 0 ? t('box.hint.actionViewFree') : t('box.hint.actionViewBox'),
    });
  }
  if (isDropTarget) {
    rows.push({
      trigger: t('box.hint.keyDropExit'),
      action: t('box.hint.actionExitTarget'),
    });
  } else if (boxId === 0) {
    rows.push(
      {
        trigger: t('box.hint.keyBox', { label: '0' }),
        action: t('box.hint.actionReleaseOne'),
      },
      {
        trigger: t('box.hint.keyDropTarget'),
        action: t('box.hint.actionReleaseMode'),
      }
    );
  } else {
    rows.push(
      {
        trigger: t('box.hint.keyBox', { label: getBoxLabel(boxId) }),
        action: t('box.hint.actionMoveToBox'),
      },
      {
        trigger: t('box.hint.keyDropTarget'),
        action: t('box.hint.actionSetTarget'),
      }
    );
  }
  return rows;
}

export interface BoxPreviewPopoverCallbacks {
  getJigsaw: () => Jigsaw | null;
  getDropTargetBoxId: () => number | null;
  getShowBoxBackground: () => boolean;
}

const PREVIEW_CSS_WIDTH = 288;
const PREVIEW_CSS_HEIGHT = 196;
const SHOW_DELAY_MS = 120;
const HIDE_DELAY_MS = 80;

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export class BoxPreviewPopover {
  private readonly popover = document.getElementById('box-preview-popover')!;
  private readonly badgeEl = document.getElementById('box-preview-badge')!;
  private readonly titleEl = document.getElementById('box-preview-title')!;
  private readonly targetEl = document.getElementById('box-preview-target')!;
  private readonly countEl = document.getElementById('box-preview-count')!;
  private readonly canvasWrap = document.getElementById('box-preview-canvas-wrap')!;
  private readonly canvas = document.getElementById('box-preview-canvas') as HTMLCanvasElement;
  private readonly emptyEl = document.getElementById('box-preview-empty')!;
  private readonly hintEl = document.getElementById('box-preview-hint')!;

  private currentBoxId: number | null = null;
  private showTimer: number | null = null;
  private hideTimer: number | null = null;

  constructor(private readonly callbacks: BoxPreviewPopoverCallbacks) {}

  public scheduleShow(boxId: number, anchorEl: HTMLElement): void {
    this.clearHideTimer();
    this.clearShowTimer();

    if (!this.popover.classList.contains('hidden')) {
      this.show(boxId, anchorEl);
      return;
    }

    this.showTimer = window.setTimeout(() => {
      this.showTimer = null;
      if (!anchorEl.isConnected) return;
      this.show(boxId, anchorEl);
    }, SHOW_DELAY_MS);
  }

  public scheduleHide(): void {
    this.clearShowTimer();
    if (this.hideTimer !== null) return;
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = null;
      this.hide();
    }, HIDE_DELAY_MS);
  }

  public hide(): void {
    this.clearShowTimer();
    this.clearHideTimer();
    this.popover.classList.add('hidden');
    this.popover.setAttribute('aria-hidden', 'true');
    this.currentBoxId = null;
  }

  public refreshIfVisible(container: HTMLElement): void {
    if (this.currentBoxId === null || this.popover.classList.contains('hidden')) return;
    if (!this.callbacks.getJigsaw()) {
      this.hide();
      return;
    }
    const anchorEl = container.querySelector<HTMLElement>(`[data-box-id="${this.currentBoxId}"]`);
    if (!anchorEl) {
      this.hide();
      return;
    }
    this.show(this.currentBoxId, anchorEl);
  }

  private clearShowTimer(): void {
    if (this.showTimer !== null) {
      window.clearTimeout(this.showTimer);
      this.showTimer = null;
    }
  }

  private clearHideTimer(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private applyBadgeStyle(color: Color, isEmpty: boolean): void {
    const light = isLightColor(color);
    this.badgeEl.classList.toggle('empty', isEmpty);
    if (isEmpty) {
      const br = light ? color.r : Math.min(255, color.r + 55);
      const bg = light ? color.g : Math.min(255, color.g + 55);
      const bb = light ? color.b : Math.min(255, color.b + 55);
      this.badgeEl.style.background = `rgba(${color.r}, ${color.g}, ${color.b}, 0.16)`;
      this.badgeEl.style.color = 'rgba(230, 233, 239, 0.72)';
      this.badgeEl.style.borderColor = `rgba(${br}, ${bg}, ${bb}, 0.75)`;
    } else {
      this.badgeEl.style.background = `rgb(${color.r}, ${color.g}, ${color.b})`;
      this.badgeEl.style.color = light ? '#181c24' : '#ffffff';
      this.badgeEl.style.borderColor = light ? 'rgba(24, 28, 36, 0.28)' : 'rgba(255, 255, 255, 0.4)';
    }
  }

  private show(boxId: number, anchorEl: HTMLElement): void {
    const jigsaw = this.callbacks.getJigsaw();
    if (!jigsaw) {
      this.hide();
      return;
    }

    let label: string;
    let title: string;
    let color: Color;
    let box: Box | null = null;
    let groups: TileGroup[];

    if (boxId === 0) {
      label = '0';
      title = t('box.freePieces');
      color = Settings.instance.getEffectiveBackColor();
      groups = jigsaw.tileGroups.filter((tg) => !tg.box && tg.tiles.length > 0);
    } else {
      box = jigsaw.boxesOrdered[boxId - 1] ?? null;
      if (!box) {
        this.hide();
        return;
      }
      box.recalculateBounds();
      label = getBoxLabel(boxId);
      title = box.name
        ? t('box.labelWithName', { label, name: box.name })
        : t('box.label', { label });
      color = box.color;
      groups = box.tileGroups.filter((tg) => tg.tiles.length > 0);
    }

    const groupCount = groups.length;
    const tileCount = groups.reduce((sum, tg) => sum + tg.tiles.length, 0);
    const isEmpty = tileCount === 0;
    const isDropTarget = this.callbacks.getDropTargetBoxId() === boxId;

    this.badgeEl.textContent = label;
    this.applyBadgeStyle(color, isEmpty);
    this.titleEl.textContent = title;
    this.targetEl.textContent = boxId === 0 ? t('box.releaseTarget') : t('box.target');
    this.targetEl.classList.toggle('hidden', !isDropTarget);
    this.countEl.textContent = formatBoxPreviewCount(groupCount, tileCount);

    const hintRows = buildBoxPreviewHints(boxId, isEmpty, isDropTarget).map((row) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'box-preview-hint-row';
      const keyEl = document.createElement('span');
      keyEl.className = 'box-preview-hint-key';
      keyEl.textContent = row.trigger;
      const actionEl = document.createElement('span');
      actionEl.className = 'box-preview-hint-action';
      actionEl.textContent = row.action;
      rowEl.append(keyEl, actionEl);
      return rowEl;
    });
    this.hintEl.replaceChildren(...hintRows);

    this.popover.classList.toggle('is-empty', isEmpty);
    if (isEmpty) {
      this.canvasWrap.classList.add('hidden');
      this.emptyEl.classList.remove('hidden');
      this.emptyEl.textContent = boxId === 0 ? t('box.emptyFree') : t('box.empty');
    } else {
      this.canvasWrap.classList.remove('hidden');
      this.emptyEl.classList.add('hidden');
      this.renderPreviewCanvas(jigsaw, box, groups);
    }

    this.popover.classList.remove('hidden');
    this.popover.setAttribute('aria-hidden', 'false');
    this.currentBoxId = boxId;

    const popoverWidth = this.popover.offsetWidth || (isEmpty ? 256 : 308);
    const pos = computeBoxPreviewPosition(anchorEl.getBoundingClientRect(), popoverWidth, window.innerWidth);
    this.popover.style.left = `${pos.left}px`;
    this.popover.style.top = `${pos.top}px`;
  }

  private renderPreviewCanvas(jigsaw: Jigsaw, box: Box | null, groups: readonly TileGroup[]): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(PREVIEW_CSS_WIDTH * dpr);
    const targetH = Math.round(PREVIEW_CSS_HEIGHT * dpr);
    if (this.canvas.width !== targetW) this.canvas.width = targetW;
    if (this.canvas.height !== targetH) this.canvas.height = targetH;

    const worldBounds = box
      ? box.calculateBounds()
      : Bounds.fromBoundsList(groups.map((tg) => tg.calculateClipBounds()));

    const backColor = Settings.instance.getEffectiveBackColor();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgb(${backColor.r}, ${backColor.g}, ${backColor.b})`;
    ctx.fillRect(0, 0, targetW, targetH);

    const { scale, tx, ty } = computeBoxPreviewViewport(
      worldBounds,
      PREVIEW_CSS_WIDTH,
      PREVIEW_CSS_HEIGHT,
      12,
      1.25
    );
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * tx, dpr * ty);

    if (box) {
      const b = box.calculateBounds();
      const c = box.color;
      const fillAlpha = this.callbacks.getShowBoxBackground() ? c.a / 255 : 0.12;
      traceRoundedRect(ctx, b.xMin, b.yMin, b.width, b.height, box.getCornerRadius());
      ctx.fillStyle = `rgba(${c.r}, ${c.g}, ${c.b}, ${fillAlpha})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${c.r}, ${c.g}, ${c.b}, 0.9)`;
      ctx.lineWidth = Math.max(1.5 / scale, 0.75);
      ctx.stroke();
    }

    const img = jigsaw.getPreviewImage();
    const imgW = img ? (('naturalWidth' in img && img.naturalWidth) || img.width) : 0;
    const imgH = img ? (('naturalHeight' in img && img.naturalHeight) || img.height) : 0;
    const fullW = jigsaw.imageWidth;
    const fullH = jigsaw.imageHeight;
    const hasImage = Boolean(img && imgW > 0 && imgH > 0 && fullW > 0 && fullH > 0);
    const rx = hasImage ? imgW / fullW : 1;
    const ry = hasImage ? imgH / fullH : 1;
    const tileStrokeWidth = Math.max(0.9 / scale, 0.5);

    for (const tg of groups) {
      for (const tile of tg.tiles) {
        const poly = tile.polygon.length >= 3 ? tile.polygon : tile.getCornerPoints();
        if (poly.length < 3) continue;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const p of poly) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }

        const ox = tile.puzzleOffsetX;
        const oy = tile.puzzleOffsetY;
        const sx = Math.max(0, Math.floor(minX + ox));
        const sy = Math.max(0, Math.floor(minY + oy));
        const ex = Math.min(fullW, Math.ceil(maxX + ox));
        const ey = Math.min(fullH, Math.ceil(maxY + oy));

        ctx.save();
        const m = tile.matrix;
        ctx.transform(m.m11, m.m12, m.m21, m.m22, m.dx, m.dy);

        ctx.beginPath();
        ctx.moveTo(poly[0].x, poly[0].y);
        for (let i = 1; i < poly.length; i++) {
          ctx.lineTo(poly[i].x, poly[i].y);
        }
        ctx.closePath();

        if (hasImage && img && ex > sx && ey > sy) {
          ctx.save();
          ctx.clip();
          const sw = ex - sx;
          const sh = ey - sy;
          ctx.drawImage(img, sx * rx, sy * ry, sw * rx, sh * ry, sx - ox, sy - oy, sw, sh);
          ctx.restore();
        }

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.lineWidth = tileStrokeWidth;
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}
