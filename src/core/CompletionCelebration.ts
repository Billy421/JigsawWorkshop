import { Bounds } from './Bounds';
import type { Jigsaw } from './Jigsaw';
import type { TileGroup } from './TileGroup';
import { Matrix2D, Point } from './types';

export interface LightSweepState {
  readonly progress: number;
  readonly intensity: number;
  readonly uvBounds: readonly [number, number, number, number];
  readonly woodFinish: boolean;
}

export interface CameraTarget {
  readonly scale: number;
  readonly centerX: number;
  readonly centerY: number;
}

export interface CompletionTimelineSample {
  readonly cameraT: number;
  readonly cutLineOpacity: number;
  readonly sweepProgress: number;
  readonly sweepIntensity: number;
  readonly done: boolean;
}

export interface CompletionUpdateResult {
  readonly active: boolean;
  readonly cutLineOpacity: number;
  readonly sweep: LightSweepState | null;
  readonly finishedNow: boolean;
}

export const COMPLETION_TOTAL_MS = 3400;

const CAMERA_END_MS = 850;
const CUT_FADE_OUT_START_MS = 450;
const CUT_FADE_OUT_END_MS = 1050;
const CUT_FADE_IN_START_MS = 2600;
const CUT_FADE_IN_END_MS = COMPLETION_TOTAL_MS;

const SWEEP1_START_MS = 580;
const SWEEP1_END_MS = 1780;
const SWEEP1_PEAK = 0.38;

const SWEEP2_START_MS = 1820;
const SWEEP2_END_MS = 2580;
const SWEEP2_PEAK = 0.16;

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function normalizeAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

export function evaluateCompletionTimeline(
  elapsedMs: number,
  reducedMotion = false
): CompletionTimelineSample {
  if (reducedMotion) {
    return {
      cameraT: 1,
      cutLineOpacity: 1,
      sweepProgress: 0,
      sweepIntensity: 0,
      done: true,
    };
  }

  const t = Math.max(0, elapsedMs);
  const cameraT = easeInOutCubic(t / CAMERA_END_MS);

  let cutLineOpacity = 1;
  if (t >= CUT_FADE_OUT_START_MS && t < CUT_FADE_OUT_END_MS) {
    const u = easeInOutCubic((t - CUT_FADE_OUT_START_MS) / (CUT_FADE_OUT_END_MS - CUT_FADE_OUT_START_MS));
    cutLineOpacity = 1 - u;
  } else if (t >= CUT_FADE_OUT_END_MS && t < CUT_FADE_IN_START_MS) {
    cutLineOpacity = 0;
  } else if (t >= CUT_FADE_IN_START_MS && t < CUT_FADE_IN_END_MS) {
    cutLineOpacity = easeInOutCubic((t - CUT_FADE_IN_START_MS) / (CUT_FADE_IN_END_MS - CUT_FADE_IN_START_MS));
  }

  let sweepProgress = 0;
  let sweepIntensity = 0;
  if (t >= SWEEP1_START_MS && t <= SWEEP1_END_MS) {
    const u = clamp01((t - SWEEP1_START_MS) / (SWEEP1_END_MS - SWEEP1_START_MS));
    sweepProgress = -0.25 + 1.5 * u;
    sweepIntensity = SWEEP1_PEAK * Math.sin(Math.PI * u);
  } else if (t >= SWEEP2_START_MS && t <= SWEEP2_END_MS) {
    const u = clamp01((t - SWEEP2_START_MS) / (SWEEP2_END_MS - SWEEP2_START_MS));
    sweepProgress = -0.25 + 1.5 * u;
    sweepIntensity = SWEEP2_PEAK * Math.sin(Math.PI * u);
  }

  return {
    cameraT,
    cutLineOpacity,
    sweepProgress,
    sweepIntensity,
    done: t >= COMPLETION_TOTAL_MS,
  };
}

export function computeTargetCameraForBounds(
  bounds: Bounds,
  viewportWidth: number,
  viewportHeight: number
): CameraTarget {
  const margin = Math.min(36, Math.max(16, Math.min(viewportWidth, viewportHeight) * 0.08));
  const availW = Math.max(1, viewportWidth - 2 * margin);
  const availH = Math.max(1, viewportHeight - 2 * margin);
  const w = Math.max(1e-3, bounds.width);
  const h = Math.max(1e-3, bounds.height);
  const scale = Math.max(0.02, Math.min(availW / w, availH / h));
  return {
    scale,
    centerX: (bounds.xMin + bounds.xMax) * 0.5,
    centerY: (bounds.yMin + bounds.yMax) * 0.5,
  };
}

export function interpolateViewMatrix(
  start: Matrix2D,
  target: CameraTarget,
  viewportWidth: number,
  viewportHeight: number,
  t: number,
  out: Matrix2D
): void {
  const c = clamp01(t);
  const s0 = Math.max(0.001, Math.hypot(start.m11, start.m12));
  const cx0 = (viewportWidth * 0.5 - start.dx) / s0;
  const cy0 = (viewportHeight * 0.5 - start.dy) / s0;
  const scale = Math.exp(Math.log(s0) + (Math.log(target.scale) - Math.log(s0)) * c);
  const cx = cx0 + (target.centerX - cx0) * c;
  const cy = cy0 + (target.centerY - cy0) * c;
  out.reset();
  out.m11 = scale;
  out.m22 = scale;
  out.dx = viewportWidth * 0.5 - cx * scale;
  out.dy = viewportHeight * 0.5 - cy * scale;
}

function buildRotatedPuzzleMatrix(base: Matrix2D, pivot: Point, angleDeg: number): Matrix2D {
  const m = base.clone();
  const rot = new Matrix2D();
  rot.translate(pivot.x, pivot.y);
  rot.rotate(angleDeg);
  rot.translate(-pivot.x, -pivot.y);
  m.multiply(rot, 'append');
  return m;
}

function computeUvBounds(jigsaw: Jigsaw): readonly [number, number, number, number] {
  const iw = jigsaw.imageWidth || 1;
  const ih = jigsaw.imageHeight || 1;
  let minU = 0;
  let minV = 0;
  let maxU: number;
  let maxV: number;
  const outline = jigsaw.outline;
  if (outline && outline.length >= 3) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pt of outline) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    minU = minX / iw;
    minV = minY / ih;
    maxU = maxX / iw;
    maxV = maxY / ih;
  } else {
    maxU = Math.min(1, (jigsaw.nx * jigsaw.width) / iw);
    maxV = Math.min(1, (jigsaw.ny * jigsaw.height) / ih);
  }
  const spanU = maxU - minU;
  const spanV = maxV - minV;
  if (!Number.isFinite(spanU) || !Number.isFinite(spanV) || spanU < 1e-4 || spanV < 1e-4) {
    return [0, 0, 1, 1];
  }
  return [minU, minV, 1 / spanU, 1 / spanV];
}

export class CompletionCelebration {
  private _didMutatePuzzle = false;
  private _cameraFinalApplied = false;
  private _cachedViewportWidth: number;
  private _cachedViewportHeight: number;
  private _targetCamera: CameraTarget;

  private constructor(
    private readonly group: TileGroup,
    private readonly startPuzzleMatrix: Matrix2D,
    private readonly pivot: Point,
    private readonly deltaAngleDeg: number,
    private readonly endBounds: Bounds,
    private readonly startViewMatrix: Matrix2D,
    private readonly startTime: number,
    private readonly reducedMotion: boolean,
    private readonly uvBounds: readonly [number, number, number, number],
    private readonly woodFinish: boolean,
    viewportWidth: number,
    viewportHeight: number
  ) {
    this._cachedViewportWidth = viewportWidth;
    this._cachedViewportHeight = viewportHeight;
    this._targetCamera = computeTargetCameraForBounds(endBounds, viewportWidth, viewportHeight);
  }

  public get didMutatePuzzle(): boolean {
    return this._didMutatePuzzle;
  }

  public static create(
    jigsaw: Jigsaw,
    group: TileGroup,
    startViewMatrix: Matrix2D,
    viewportWidth: number,
    viewportHeight: number,
    now: number,
    reducedMotion = false
  ): CompletionCelebration | null {
    const startPuzzleMatrix = group.getPuzzleMatrix().clone();
    const startBounds = group.calculateBounds();
    if (!startBounds || startBounds.width <= 0 || startBounds.height <= 0) {
      return null;
    }

    const pivot: Point = {
      x: (startBounds.xMin + startBounds.xMax) * 0.5,
      y: (startBounds.yMin + startBounds.yMax) * 0.5,
    };
    const rawAngle = normalizeAngleRad(Math.atan2(startPuzzleMatrix.m12, startPuzzleMatrix.m11));
    const deltaAngleDeg = Math.abs(rawAngle) > 1e-4 ? (-rawAngle * 180) / Math.PI : 0;

    let endBounds = startBounds;
    if (deltaAngleDeg !== 0) {
      const endMatrix = buildRotatedPuzzleMatrix(startPuzzleMatrix, pivot, deltaAngleDeg);
      group.setPuzzleMatrix(endMatrix);
      const rotatedBounds = group.calculateBounds();
      if (rotatedBounds && rotatedBounds.width > 0 && rotatedBounds.height > 0) {
        endBounds = rotatedBounds;
      }
      group.setPuzzleMatrix(startPuzzleMatrix);
    }

    return new CompletionCelebration(
      group,
      startPuzzleMatrix,
      pivot,
      deltaAngleDeg,
      endBounds,
      startViewMatrix.clone(),
      now,
      reducedMotion,
      computeUvBounds(jigsaw),
      jigsaw.isWoodFinish,
      viewportWidth,
      viewportHeight
    );
  }

  public update(
    now: number,
    viewMatrix: Matrix2D,
    viewportWidth: number,
    viewportHeight: number
  ): CompletionUpdateResult {
    const sample = evaluateCompletionTimeline(Math.max(0, now - this.startTime), this.reducedMotion);

    if (
      viewportWidth > 0 &&
      viewportHeight > 0 &&
      (viewportWidth !== this._cachedViewportWidth || viewportHeight !== this._cachedViewportHeight)
    ) {
      this._cachedViewportWidth = viewportWidth;
      this._cachedViewportHeight = viewportHeight;
      this._targetCamera = computeTargetCameraForBounds(this.endBounds, viewportWidth, viewportHeight);
    }

    if (!this._cameraFinalApplied) {
      if (Math.abs(this.deltaAngleDeg) > 1e-4) {
        const nextMat = buildRotatedPuzzleMatrix(
          this.startPuzzleMatrix,
          this.pivot,
          this.deltaAngleDeg * sample.cameraT
        );
        this.group.setPuzzleMatrix(nextMat);
        this._didMutatePuzzle = true;
      }
      if (viewportWidth > 0 && viewportHeight > 0) {
        interpolateViewMatrix(
          this.startViewMatrix,
          this._targetCamera,
          viewportWidth,
          viewportHeight,
          sample.cameraT,
          viewMatrix
        );
      }
      if (sample.cameraT >= 1) {
        this._cameraFinalApplied = true;
      }
    }

    const sweep: LightSweepState | null =
      sample.sweepIntensity > 0.001
        ? {
            progress: sample.sweepProgress,
            intensity: sample.sweepIntensity,
            uvBounds: this.uvBounds,
            woodFinish: this.woodFinish,
          }
        : null;

    return {
      active: !sample.done,
      cutLineOpacity: sample.cutLineOpacity,
      sweep,
      finishedNow: sample.done,
    };
  }
}
