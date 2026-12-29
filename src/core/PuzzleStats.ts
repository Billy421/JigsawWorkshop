import { t } from '../i18n';
import { calculateProgress } from '../storage/ImageUtils';

export interface ProgressSample {
  /** Active elapsed time in milliseconds */
  t: number;
  /** Solved progress in [0, 1] */
  p: number;
  /** Remaining tile groups */
  g: number;
}

export interface PuzzleRunStats {
  /** 1-based attempt number */
  attempt: number;
  startedAt: number;
  completedAt?: number;
  elapsedMs: number;
  sessions: number;
  merges: number;
  moves: number;
  rotations: number;
  boxMoves: number;
  undos: number;
  hintsUsed: number;
  usedEdgeSort?: boolean;
  usedUnrotate?: boolean;
  /** Set in (0, 1] when a pre-existing legacy puzzle begins tracking mid-way or was already solved without timing */
  trackedFromProgress?: number;
  timeline: ProgressSample[];
}

export interface PuzzleStats {
  currentRun: PuzzleRunStats;
  completedRuns: PuzzleRunStats[];
}

export interface PaceMetrics {
  completedMerges: number;
  totalMerges: number;
  mergesPerMinute: number | null;
  avgSecondsPerMerge: number | null;
}

export interface OverviewStats {
  totalPuzzles: number;
  completedPuzzles: number;
  activePuzzles: number;
  totalCompletedRuns: number;
  totalElapsedMs: number;
  totalTilesSolved: number;
}

export const PLAY_TIMER_IDLE_TIMEOUT_MS = 60_000;

export class PlayTimer {
  private _running = false;
  private _pausedByEnvironment = true;
  private _lastTickAt: number | null = null;
  private _lastActivityAt: number | null = null;

  constructor(
    private readonly nowFn: () => number = () => Date.now(),
    private readonly idleTimeoutMs = PLAY_TIMER_IDLE_TIMEOUT_MS
  ) {}

  public get isRunning(): boolean {
    return this._running;
  }

  public get isPausedByEnvironment(): boolean {
    return this._pausedByEnvironment;
  }

  public recordActivity(now = this.nowFn()): number {
    if (this._pausedByEnvironment) return 0;
    const dt = this.tick(now);
    this._lastActivityAt = now;
    this._lastTickAt = now;
    this._running = true;
    return dt;
  }

  public tick(now = this.nowFn()): number {
    if (!this._running || this._pausedByEnvironment || this._lastTickAt === null || this._lastActivityAt === null) {
      return 0;
    }
    const idleDeadline = this._lastActivityAt + this.idleTimeoutMs;
    const effectiveEnd = Math.min(now, idleDeadline);
    const dt = Math.max(0, Math.min(this.idleTimeoutMs, effectiveEnd - this._lastTickAt));
    this._lastTickAt = Math.max(this._lastTickAt, effectiveEnd);
    if (now >= idleDeadline) {
      this._running = false;
    }
    return dt;
  }

  public setEnvironmentPaused(paused: boolean, now = this.nowFn()): number {
    if (paused) {
      const dt = this.tick(now);
      this._running = false;
      this._lastTickAt = null;
      this._pausedByEnvironment = true;
      return dt;
    }
    this._pausedByEnvironment = false;
    return 0;
  }

  public reset(pausedByEnvironment = true): void {
    this._running = false;
    this._lastTickAt = null;
    this._lastActivityAt = null;
    this._pausedByEnvironment = pausedByEnvironment;
  }
}

function cloneRun(run: PuzzleRunStats): PuzzleRunStats {
  return {
    ...run,
    timeline: run.timeline.map((s) => ({ t: s.t, p: s.p, g: s.g })),
  };
}

export function createInitialPuzzleStats(
  totalTiles: number,
  groupsLeft: number,
  now = Date.now(),
  options?: { isLegacyUntracked?: boolean }
): PuzzleStats {
  const safeTotal = Math.max(1, Math.round(totalTiles));
  const safeLeft = Math.max(1, Math.min(safeTotal, Math.round(groupsLeft)));
  const run: PuzzleRunStats = {
    attempt: 1,
    startedAt: now,
    elapsedMs: 0,
    sessions: 0,
    merges: 0,
    moves: 0,
    rotations: 0,
    boxMoves: 0,
    undos: 0,
    hintsUsed: 0,
    timeline: [],
  };

  if (options?.isLegacyUntracked) {
    if (safeLeft <= 1) {
      run.completedAt = now;
      run.trackedFromProgress = 1;
      run.timeline = [];
    } else if (safeLeft < safeTotal) {
      const p = calculateProgress(safeTotal, safeLeft);
      run.trackedFromProgress = p;
      run.timeline = [{ t: 0, p, g: safeLeft }];
    } else {
      run.timeline = [{ t: 0, p: 0, g: safeTotal }];
    }
  } else {
    const p = calculateProgress(safeTotal, safeLeft);
    run.timeline = [{ t: 0, p, g: safeLeft }];
    if (safeLeft <= 1) {
      run.completedAt = now;
    }
  }

  return {
    currentRun: run,
    completedRuns: [],
  };
}

function compactTimeline(timeline: ProgressSample[], maxEntries = 100): void {
  if (timeline.length <= maxEntries) return;
  const first = timeline[0];
  const last = timeline[timeline.length - 1];
  const interiorTarget = maxEntries - 2;
  const interior = timeline.slice(1, timeline.length - 1);
  const compacted: ProgressSample[] = [first];
  for (let i = 0; i < interiorTarget; i++) {
    const idx = Math.min(
      interior.length - 1,
      Math.round((i * (interior.length - 1)) / Math.max(1, interiorTarget - 1))
    );
    compacted.push(interior[idx]);
  }
  compacted.push(last);
  timeline.length = 0;
  timeline.push(...compacted);
}

export function recordProgressSample(
  run: PuzzleRunStats,
  totalTiles: number,
  groupsLeft: number,
  force = false
): void {
  const safeTotal = Math.max(1, Math.round(totalTiles));
  const safeLeft = Math.max(1, Math.min(safeTotal, Math.round(groupsLeft)));
  const p = calculateProgress(safeTotal, safeLeft);
  const t = Math.max(0, Math.round(run.elapsedMs));
  const last = run.timeline[run.timeline.length - 1];

  const shouldRecord =
    force ||
    safeLeft <= 1 ||
    !last ||
    t - last.t >= 2000 ||
    Math.abs(p - last.p) >= 0.02;

  if (!shouldRecord) return;

  const sample: ProgressSample = { t, p, g: safeLeft };
  if (last && last.t === t) {
    run.timeline[run.timeline.length - 1] = sample;
  } else {
    run.timeline.push(sample);
  }

  if (run.timeline.length > 120) {
    compactTimeline(run.timeline, 100);
  }
}

export function archiveAndStartNextRun(
  prev: PuzzleStats | undefined,
  totalTiles: number,
  now = Date.now()
): PuzzleStats {
  const safeTotal = Math.max(1, Math.round(totalTiles));
  const completedRuns = prev ? prev.completedRuns.map(cloneRun) : [];
  if (prev?.currentRun.completedAt !== undefined) {
    completedRuns.push(cloneRun(prev.currentRun));
  }
  const currentRun: PuzzleRunStats = {
    attempt: completedRuns.length + 1,
    startedAt: now,
    elapsedMs: 0,
    sessions: 0,
    merges: 0,
    moves: 0,
    rotations: 0,
    boxMoves: 0,
    undos: 0,
    hintsUsed: 0,
    timeline: [{ t: 0, p: 0, g: safeTotal }],
  };
  return { currentRun, completedRuns };
}

export function getAllCompletedRuns(stats?: PuzzleStats): PuzzleRunStats[] {
  if (!stats) return [];
  const runs = [...stats.completedRuns];
  if (stats.currentRun.completedAt !== undefined) {
    runs.push(stats.currentRun);
  }
  return runs;
}

export function isUntrackedLegacyCompletedRun(run: PuzzleRunStats): boolean {
  return Boolean(run.completedAt !== undefined && run.trackedFromProgress === 1 && run.elapsedMs === 0);
}

function selectBestRun(runs: readonly PuzzleRunStats[]): PuzzleRunStats | null {
  const completed = runs.filter((r) => r.elapsedMs > 0);
  if (completed.length === 0) return null;
  const fullTracked = completed.filter((r) => r.trackedFromProgress === undefined);
  const pool = fullTracked.length > 0 ? fullTracked : completed;
  let best = pool[0];
  for (let i = 1; i < pool.length; i++) {
    if (pool[i].elapsedMs < best.elapsedMs) best = pool[i];
  }
  return best;
}

export function getBestCompletedRun(stats?: PuzzleStats): PuzzleRunStats | null {
  return selectBestRun(getAllCompletedRuns(stats));
}

export function getPreviousBestCompletedRun(stats?: PuzzleStats): PuzzleRunStats | null {
  return stats ? selectBestRun(stats.completedRuns) : null;
}

export interface ProgressChartLegendLabels {
  currentLabel: string;
  compareLabel: string;
}

export function getProgressChartLegendLabels(
  currentRun: PuzzleRunStats,
  compareRun: PuzzleRunStats,
  bestRun: PuzzleRunStats | null
): ProgressChartLegendLabels {
  const currentIsBest = Boolean(
    currentRun.completedAt !== undefined && bestRun && bestRun.attempt === currentRun.attempt
  );
  return {
    currentLabel: currentIsBest
      ? t('stats.attemptBest', { n: currentRun.attempt })
      : t('stats.attempt', { n: currentRun.attempt }),
    compareLabel: currentIsBest
      ? t('stats.comparePrevBest', { n: compareRun.attempt })
      : t('stats.compareBest', { n: compareRun.attempt }),
  };
}

export function computePaceMetrics(
  run: PuzzleRunStats,
  totalTiles: number,
  groupsLeft: number
): PaceMetrics {
  const totalMerges = Math.max(0, Math.round(totalTiles) - 1);
  const completedMerges = Math.max(0, Math.min(totalMerges, Math.round(totalTiles) - Math.max(1, Math.round(groupsLeft))));
  const effectiveMerges = run.merges > 0 ? run.merges : completedMerges;
  if (run.elapsedMs <= 0 || effectiveMerges <= 0) {
    return {
      completedMerges,
      totalMerges,
      mergesPerMinute: null,
      avgSecondsPerMerge: null,
    };
  }
  const minutes = run.elapsedMs / 60_000;
  const seconds = run.elapsedMs / 1000;
  return {
    completedMerges,
    totalMerges,
    mergesPerMinute: effectiveMerges / minutes,
    avgSecondsPerMerge: seconds / effectiveMerges,
  };
}

export function computeOverviewStats(
  items: readonly { totalTiles: number; groupsLeft: number; stats?: PuzzleStats }[]
): OverviewStats {
  let completedPuzzles = 0;
  let activePuzzles = 0;
  let totalCompletedRuns = 0;
  let totalElapsedMs = 0;
  let totalTilesSolved = 0;

  for (const item of items) {
    const isDone = item.groupsLeft <= 1;
    if (isDone) completedPuzzles++;
    else activePuzzles++;

    if (item.stats) {
      totalElapsedMs += Math.max(0, item.stats.currentRun.elapsedMs);
      for (const r of item.stats.completedRuns) {
        totalElapsedMs += Math.max(0, r.elapsedMs);
      }
      const completedRuns = getAllCompletedRuns(item.stats);
      totalCompletedRuns += completedRuns.length;
      totalTilesSolved += completedRuns.length * Math.max(0, item.totalTiles);
    } else if (isDone) {
      totalCompletedRuns += 1;
      totalTilesSolved += Math.max(0, item.totalTiles);
    }
  }

  return {
    totalPuzzles: items.length,
    completedPuzzles,
    activePuzzles,
    totalCompletedRuns,
    totalElapsedMs,
    totalTilesSolved,
  };
}

export function formatDuration(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalSec = Math.floor(safeMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatDurationLong(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalSec = Math.floor(safeMs / 1000);
  if (totalSec < 60) return t('stats.dur.sec', { s: totalSec });
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return s > 0 && h < 10
      ? t('stats.dur.hrMinSec', { h, m, s })
      : t('stats.dur.hrMin', { h, m });
  }
  return s > 0 ? t('stats.dur.minSec', { m, s }) : t('stats.dur.min', { m });
}

export interface StatusTimerDisplay {
  text: string;
  title: string;
}

export function getStatusTimerDisplay(
  elapsedMs: number,
  isDone: boolean,
  isRunning: boolean
): StatusTimerDisplay {
  const formatted = formatDuration(elapsedMs);
  if (isDone) {
    return {
      text: `✓ ${formatted}`,
      title: t('stats.timer.doneTitle'),
    };
  }
  return {
    text: formatted,
    title: isRunning ? t('stats.timer.runningTitle') : t('stats.timer.pausedTitle'),
  };
}

function toFiniteNonNeg(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function toFiniteNonNegInt(value: unknown, fallback = 0): number {
  return Math.floor(toFiniteNonNeg(value, fallback));
}

function sanitizeRun(raw: unknown): PuzzleRunStats | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  if (typeof src.startedAt !== 'number' || !Number.isFinite(src.startedAt)) return undefined;

  const timeline: ProgressSample[] = [];
  if (Array.isArray(src.timeline)) {
    for (const item of src.timeline) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const pt = item as Record<string, unknown>;
      if (
        typeof pt.t !== 'number' || !Number.isFinite(pt.t) || pt.t < 0 ||
        typeof pt.p !== 'number' || !Number.isFinite(pt.p) ||
        typeof pt.g !== 'number' || !Number.isFinite(pt.g) || pt.g < 0
      ) {
        continue;
      }
      timeline.push({
        t: Math.round(pt.t),
        p: Math.max(0, Math.min(1, pt.p)),
        g: Math.max(1, Math.round(pt.g)),
      });
      if (timeline.length >= 200) break;
    }
  }

  const run: PuzzleRunStats = {
    attempt: Math.max(1, toFiniteNonNegInt(src.attempt, 1)),
    startedAt: src.startedAt,
    elapsedMs: Math.round(toFiniteNonNeg(src.elapsedMs, 0)),
    sessions: toFiniteNonNegInt(src.sessions, 0),
    merges: toFiniteNonNegInt(src.merges, 0),
    moves: toFiniteNonNegInt(src.moves, 0),
    rotations: toFiniteNonNegInt(src.rotations, 0),
    boxMoves: toFiniteNonNegInt(src.boxMoves, 0),
    undos: toFiniteNonNegInt(src.undos, 0),
    hintsUsed: toFiniteNonNegInt(src.hintsUsed, 0),
    timeline,
  };

  if (typeof src.completedAt === 'number' && Number.isFinite(src.completedAt) && src.completedAt >= 0) {
    run.completedAt = src.completedAt;
  }
  if (src.usedEdgeSort === true) run.usedEdgeSort = true;
  if (src.usedUnrotate === true) run.usedUnrotate = true;
  if (
    typeof src.trackedFromProgress === 'number' &&
    Number.isFinite(src.trackedFromProgress) &&
    src.trackedFromProgress > 0 &&
    src.trackedFromProgress <= 1
  ) {
    run.trackedFromProgress = src.trackedFromProgress;
  }

  return run;
}

export function sanitizePuzzleStats(raw: unknown): PuzzleStats | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const currentRun = sanitizeRun(src.currentRun);
  if (!currentRun) return undefined;

  const completedRuns: PuzzleRunStats[] = [];
  if (Array.isArray(src.completedRuns)) {
    for (const item of src.completedRuns) {
      const cleaned = sanitizeRun(item);
      if (cleaned) completedRuns.push(cleaned);
      if (completedRuns.length >= 100) break;
    }
  }

  return { currentRun, completedRuns };
}
