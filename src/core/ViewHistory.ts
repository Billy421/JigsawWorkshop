import { Bounds } from './Bounds';
import { Matrix2D } from './types';

export interface ViewBookmark {
  readonly centerX: number;
  readonly centerY: number;
  readonly scale: number;
}

export const VIEW_TRANSITION_DURATION_MS = 180;

const MIN_VIEW_SCALE = 0.02;
const MAX_VIEW_SCALE = 20;
const RELATIVE_SCALE_EPS = 0.01;
const SCREEN_CENTER_EPS_PX = 8;

export function captureViewBookmark(
  viewMatrix: Matrix2D,
  viewportWidth: number,
  viewportHeight: number
): ViewBookmark | null {
  if (viewportWidth <= 0 || viewportHeight <= 0) return null;
  const scale = Math.hypot(viewMatrix.m11, viewMatrix.m12);
  if (!Number.isFinite(scale) || scale <= 1e-6) return null;

  const inv = viewMatrix.clone();
  inv.invert();
  const center = inv.transformPoint({
    x: viewportWidth * 0.5,
    y: viewportHeight * 0.5,
  });
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) return null;

  return {
    centerX: center.x,
    centerY: center.y,
    scale,
  };
}

export function applyViewBookmark(
  viewMatrix: Matrix2D,
  bookmark: ViewBookmark,
  viewportWidth: number,
  viewportHeight: number
): void {
  if (viewportWidth <= 0 || viewportHeight <= 0) return;
  const scale = Math.max(MIN_VIEW_SCALE, Math.min(MAX_VIEW_SCALE, bookmark.scale));
  viewMatrix.reset();
  viewMatrix.translate(viewportWidth * 0.5, viewportHeight * 0.5);
  viewMatrix.scale(scale, scale);
  viewMatrix.translate(-bookmark.centerX, -bookmark.centerY);
}

export function computeBoundsViewBookmark(
  bounds: Bounds | null,
  viewportWidth: number,
  viewportHeight: number,
  margin = 20
): ViewBookmark | null {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
  if (viewportWidth <= 0 || viewportHeight <= 0) return null;
  const availW = Math.max(1, viewportWidth - 2 * margin);
  const availH = Math.max(1, viewportHeight - 2 * margin);
  const scale = Math.max(MIN_VIEW_SCALE, Math.min(availW / bounds.width, availH / bounds.height));
  return {
    centerX: (bounds.xMin + bounds.xMax) * 0.5,
    centerY: (bounds.yMin + bounds.yMax) * 0.5,
    scale,
  };
}

export function areViewBookmarksNearlyEqual(a: ViewBookmark, b: ViewBookmark): boolean {
  const maxScale = Math.max(a.scale, b.scale, 1e-6);
  const scaleDiff = Math.abs(a.scale - b.scale) / maxScale;
  if (scaleDiff >= RELATIVE_SCALE_EPS) return false;

  const avgScale = (a.scale + b.scale) * 0.5;
  const screenDist = Math.hypot(a.centerX - b.centerX, a.centerY - b.centerY) * avgScale;
  return screenDist < SCREEN_CENTER_EPS_PX;
}

export function interpolateViewBookmark(
  from: ViewBookmark,
  to: ViewBookmark,
  progress: number
): ViewBookmark {
  const t = Math.max(0, Math.min(1, progress));
  if (t <= 0) return from;
  if (t >= 1) return to;

  const e = 1 - Math.pow(1 - t, 3);
  const s0 = Math.max(1e-4, from.scale);
  const s1 = Math.max(1e-4, to.scale);
  const scale = s0 * Math.pow(s1 / s0, e);

  let u: number;
  if (Math.abs(s1 - s0) / Math.max(s0, s1) < 1e-4) {
    u = e;
  } else {
    u = (1 / s0 - 1 / scale) / (1 / s0 - 1 / s1);
  }

  return {
    centerX: from.centerX + (to.centerX - from.centerX) * u,
    centerY: from.centerY + (to.centerY - from.centerY) * u,
    scale,
  };
}

export class ViewHistory {
  private readonly _backStack: ViewBookmark[] = [];
  private readonly _forwardStack: ViewBookmark[] = [];
  private readonly _maxEntries: number;

  constructor(maxEntries = 50) {
    this._maxEntries = Math.max(1, maxEntries);
  }

  public get backCount(): number {
    return this._backStack.length;
  }

  public get forwardCount(): number {
    return this._forwardStack.length;
  }

  public recordJump(before: ViewBookmark, after: ViewBookmark): boolean {
    if (areViewBookmarksNearlyEqual(before, after)) {
      return false;
    }
    this.pushUnique(this._backStack, before);
    this._forwardStack.length = 0;
    return true;
  }

  public mark(current: ViewBookmark): boolean {
    if (
      this._backStack.length > 0 &&
      areViewBookmarksNearlyEqual(this._backStack[this._backStack.length - 1], current)
    ) {
      return false;
    }
    this.pushUnique(this._backStack, current);
    this._forwardStack.length = 0;
    return true;
  }

  public isCurrentMarked(current: ViewBookmark | null): boolean {
    if (!current || this._backStack.length === 0) return false;
    return areViewBookmarksNearlyEqual(this._backStack[this._backStack.length - 1], current);
  }

  public canBack(current: ViewBookmark | null): boolean {
    return this.findDistinctTopIndex(this._backStack, current) >= 0;
  }

  public canForward(current: ViewBookmark | null): boolean {
    return this.findDistinctTopIndex(this._forwardStack, current) >= 0;
  }

  public back(current: ViewBookmark): ViewBookmark | null {
    const targetIdx = this.findDistinctTopIndex(this._backStack, current);
    if (targetIdx < 0) return null;

    const target = this._backStack[targetIdx];
    this._backStack.length = targetIdx;
    this.pushUnique(this._forwardStack, current);
    return target;
  }

  public forward(current: ViewBookmark): ViewBookmark | null {
    const targetIdx = this.findDistinctTopIndex(this._forwardStack, current);
    if (targetIdx < 0) return null;

    const target = this._forwardStack[targetIdx];
    this._forwardStack.length = targetIdx;
    this.pushUnique(this._backStack, current);
    return target;
  }

  public clear(): void {
    this._backStack.length = 0;
    this._forwardStack.length = 0;
  }

  private findDistinctTopIndex(stack: readonly ViewBookmark[], current: ViewBookmark | null): number {
    if (stack.length === 0) return -1;
    if (!current) return stack.length - 1;
    for (let i = stack.length - 1; i >= 0; i--) {
      if (!areViewBookmarksNearlyEqual(stack[i], current)) {
        return i;
      }
    }
    return -1;
  }

  private pushUnique(stack: ViewBookmark[], entry: ViewBookmark): boolean {
    if (stack.length > 0 && areViewBookmarksNearlyEqual(stack[stack.length - 1], entry)) {
      return false;
    }
    stack.push({ centerX: entry.centerX, centerY: entry.centerY, scale: entry.scale });
    if (stack.length > this._maxEntries) {
      stack.shift();
    }
    return true;
  }
}
