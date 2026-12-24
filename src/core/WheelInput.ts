export function normalizeWheelPixels(deltaY: number, deltaMode: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  let px: number;
  if (deltaMode === 1) {
    px = deltaY * 40;
  } else if (deltaMode === 2) {
    px = Math.sign(deltaY) * 120;
  } else {
    px = deltaY;
  }
  return Math.max(-240, Math.min(240, px));
}

export function isDiscreteWheelNotch(deltaY: number, deltaMode: number): boolean {
  return deltaMode !== 0 || Math.abs(deltaY) >= 80;
}

export function computeWheelZoomScale(
  deltaY: number,
  deltaMode: number,
  ctrlKey: boolean,
  altKey: boolean,
  baseNormal = 0.9995,
  baseFine = 0.9999
): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1;
  const px = normalizeWheelPixels(deltaY, deltaMode);
  const isTrackpadPinch = ctrlKey && deltaMode === 0 && Math.abs(deltaY) < 50;
  const effectiveDelta = Math.max(-240, Math.min(240, isTrackpadPinch ? -px * 3 : -px));
  const b = altKey ? baseFine : baseNormal;
  return Math.pow(b, -effectiveDelta);
}

export class WheelRotationAccumulator {
  private accum = 0;
  private lastTarget: unknown = null;
  private lastTime = 0;

  constructor(
    private readonly stepThresholdPx = 45,
    private readonly resetTimeoutMs = 250
  ) {}

  public consume(deltaY: number, deltaMode: number, targetKey: unknown, now = Date.now()): number {
    if (!Number.isFinite(deltaY) || deltaY === 0) return 0;

    if (isDiscreteWheelNotch(deltaY, deltaMode)) {
      this.accum = 0;
      this.lastTarget = targetKey;
      this.lastTime = now;
      return Math.sign(deltaY);
    }

    if (
      targetKey !== this.lastTarget ||
      now - this.lastTime > this.resetTimeoutMs ||
      (this.accum !== 0 && Math.sign(deltaY) !== Math.sign(this.accum))
    ) {
      this.accum = 0;
    }

    this.lastTarget = targetKey;
    this.lastTime = now;
    this.accum += deltaY;

    const rawSteps = Math.trunc(this.accum / this.stepThresholdPx);
    if (rawSteps === 0) return 0;

    this.accum -= rawSteps * this.stepThresholdPx;
    return Math.max(-3, Math.min(3, rawSteps));
  }

  public reset(): void {
    this.accum = 0;
    this.lastTarget = null;
    this.lastTime = 0;
  }
}
