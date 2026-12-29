import { Jigsaw } from '../core/Jigsaw';
import { getIntlLocale, t } from '../i18n';
import {
  describeCutConfigParameters,
  formatCutConfigSummary,
  PuzzleCutConfig,
} from '../core/PuzzleCutConfig';
import {
  computeOverviewStats,
  computePaceMetrics,
  formatDuration,
  formatDurationLong,
  getAllCompletedRuns,
  getBestCompletedRun,
  getPreviousBestCompletedRun,
  getProgressChartLegendLabels,
  isUntrackedLegacyCompletedRun,
  PuzzleRunStats,
} from '../core/PuzzleStats';
import { calculateProgress } from '../storage/ImageUtils';
import { PuzzleRepository } from '../storage/PuzzleRepository';
import { StoredPuzzleMeta } from '../storage/types';

export type StatsTab = 'current' | 'overview';

export interface StatsCurrentContext {
  puzzleId: string;
  meta: StoredPuzzleMeta;
  jigsaw: Jigsaw;
  timerRunning: boolean;
}

export interface StatsModalCallbacks {
  getCurrentContext: () => StatsCurrentContext | null;
  flushPlayTime: () => void;
  onOpenPuzzle: (puzzleId: string) => Promise<void>;
  onReplayPuzzle: (puzzleId: string) => void;
  onNewPuzzle: () => void;
  onInspectCutConfig?: (title: string, cutConfig: PuzzleCutConfig) => void;
  onVisibilityChanged?: () => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function formatDateTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleString(getIntlLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatHelpersText(run: PuzzleRunStats): string | null {
  const parts: string[] = [];
  if (run.hintsUsed > 0) parts.push(t('stats.details.hintCount', { n: run.hintsUsed }));
  if (run.usedEdgeSort) parts.push(t('toolbar.edges'));
  if (run.usedUnrotate) parts.push(t('toolbar.unrotate'));
  return parts.length > 0 ? parts.join(', ') : null;
}

export function buildProgressChartSvg(
  currentRun: PuzzleRunStats,
  compareRun: PuzzleRunStats | null
): SVGSVGElement | null {
  const curPoints = currentRun.timeline;
  const cmpPoints = compareRun && compareRun.timeline.length >= 2 ? compareRun.timeline : [];
  if (curPoints.length < 2 && cmpPoints.length < 2) {
    return null;
  }

  const W = 680;
  const H = 200;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  let maxT = Math.max(
    currentRun.elapsedMs,
    curPoints[curPoints.length - 1]?.t ?? 0,
    cmpPoints[cmpPoints.length - 1]?.t ?? 0,
    1000
  );
  if (!Number.isFinite(maxT) || maxT <= 0) maxT = 1000;

  const toX = (t: number) => padL + Math.max(0, Math.min(1, t / maxT)) * plotW;
  const toY = (p: number) => padT + (1 - Math.max(0, Math.min(1, p))) * plotH;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'stats-chart-svg',
    role: 'img',
    'aria-label': t('stats.chart.aria'),
  });

  // Grid lines & Y axis labels
  for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
    const y = toY(frac);
    svg.appendChild(
      svgEl('line', {
        x1: padL,
        y1: y,
        x2: W - padR,
        y2: y,
        class: frac === 0 ? 'stats-chart-axis' : 'stats-chart-grid',
      })
    );
    const label = svgEl('text', {
      x: padL - 8,
      y: y + 4,
      class: 'stats-chart-label',
      'text-anchor': 'end',
    });
    label.textContent = `${Math.round(frac * 100)} %`;
    svg.appendChild(label);
  }

  // X axis labels
  for (const frac of [0, 0.5, 1]) {
    const x = padL + frac * plotW;
    const label = svgEl('text', {
      x,
      y: H - 8,
      class: 'stats-chart-label',
      'text-anchor': frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle',
    });
    label.textContent = formatDuration(maxT * frac);
    svg.appendChild(label);
  }

  // Comparison best run line
  if (cmpPoints.length >= 2) {
    const d = cmpPoints
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${toX(pt.t).toFixed(1)},${toY(pt.p).toFixed(1)}`)
      .join(' ');
    svg.appendChild(svgEl('path', { d, class: 'stats-chart-line-best' }));
  }

  // Current run area & line
  if (curPoints.length >= 2) {
    const pts = [...curPoints];
    const last = pts[pts.length - 1];
    if (currentRun.elapsedMs > last.t) {
      pts.push({ t: currentRun.elapsedMs, p: last.p, g: last.g });
    }
    const lineD = pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${toX(pt.t).toFixed(1)},${toY(pt.p).toFixed(1)}`)
      .join(' ');
    const areaD = `${lineD} L${toX(pts[pts.length - 1].t).toFixed(1)},${toY(0).toFixed(1)} L${toX(pts[0].t).toFixed(1)},${toY(0).toFixed(1)} Z`;
    svg.appendChild(svgEl('path', { d: areaD, class: 'stats-chart-area' }));
    svg.appendChild(svgEl('path', { d: lineD, class: 'stats-chart-line' }));
    const endPt = pts[pts.length - 1];
    svg.appendChild(
      svgEl('circle', {
        cx: toX(endPt.t).toFixed(1),
        cy: toY(endPt.p).toFixed(1),
        r: 4,
        class: 'stats-chart-dot',
      })
    );
  }

  return svg;
}

export class StatsModal {
  private readonly modal = document.getElementById('modal-stats')!;
  private readonly tabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#modal-stats .tab-btn')
  );
  private readonly tabPanels: Record<StatsTab, HTMLElement> = {
    current: document.getElementById('stats-tab-current')!,
    overview: document.getElementById('stats-tab-overview')!,
  };
  private readonly btnReplay = document.getElementById('btn-stats-replay') as HTMLButtonElement;
  private readonly btnNew = document.getElementById('btn-stats-new') as HTMLButtonElement;

  private activeTab: StatsTab = 'current';
  private celebrationMode = false;

  constructor(
    private readonly repo: PuzzleRepository,
    private readonly callbacks: StatsModalCallbacks
  ) {
    this.initEvents();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }

  public open(opts?: { tab?: StatsTab; celebration?: boolean }): void {
    this.callbacks.flushPlayTime();
    const ctx = this.callbacks.getCurrentContext();
    this.celebrationMode = Boolean(opts?.celebration && ctx);
    const requestedTab = opts?.tab ?? (ctx ? 'current' : 'overview');
    this.activeTab = requestedTab === 'current' && !ctx ? 'overview' : requestedTab;
    this.modal.classList.remove('hidden');
    this.switchTab(this.activeTab);
    this.callbacks.onVisibilityChanged?.();
  }

  public refreshLocale(): void {
    if (!this.isOpen()) return;
    if (this.activeTab === 'current') {
      this.renderCurrentTab();
    } else {
      void this.renderOverviewTab();
    }
  }

  public close(): void {
    if (!this.isOpen()) return;
    this.celebrationMode = false;
    this.modal.classList.add('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  private initEvents(): void {
    for (const btn of this.tabButtons) {
      btn.addEventListener('click', () => {
        this.celebrationMode = false;
        this.switchTab(btn.dataset.tab as StatsTab);
      });
    }

    this.btnReplay.addEventListener('click', () => {
      const ctx = this.callbacks.getCurrentContext();
      if (!ctx) return;
      this.close();
      this.callbacks.onReplayPuzzle(ctx.puzzleId);
    });

    this.btnNew.addEventListener('click', () => {
      this.close();
      this.callbacks.onNewPuzzle();
    });

    this.modal.querySelectorAll('[data-close="modal-stats"]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });

    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
  }

  private switchTab(tab: StatsTab): void {
    this.activeTab = tab;
    for (const btn of this.tabButtons) {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    }
    for (const [key, panel] of Object.entries(this.tabPanels)) {
      panel.classList.toggle('hidden', key !== tab);
    }

    const ctx = this.callbacks.getCurrentContext();
    this.btnReplay.classList.toggle('hidden', !ctx);

    if (tab === 'current') {
      this.renderCurrentTab();
    } else {
      void this.renderOverviewTab();
    }
  }

  private createKpiCard(label: string, value: string, sub?: string, accentClass?: string): HTMLElement {
    const card = document.createElement('div');
    card.className = `stats-kpi-card${accentClass ? ` ${accentClass}` : ''}`;
    const labelEl = document.createElement('div');
    labelEl.className = 'stats-kpi-label';
    labelEl.textContent = label;
    const valueEl = document.createElement('div');
    valueEl.className = 'stats-kpi-value';
    valueEl.textContent = value;
    card.append(labelEl, valueEl);
    if (sub) {
      const subEl = document.createElement('div');
      subEl.className = 'stats-kpi-sub';
      subEl.textContent = sub;
      card.appendChild(subEl);
    }
    return card;
  }

  private renderCurrentTab(): void {
    const container = this.tabPanels.current;
    container.replaceChildren();

    const ctx = this.callbacks.getCurrentContext();
    if (!ctx) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent = t('stats.emptyCurrent');
      container.appendChild(empty);
      return;
    }

    const { meta, jigsaw } = ctx;
    const stats = meta.stats;
    const totalTiles = jigsaw.totalTiles;
    const groupsLeft = jigsaw.getTileGroupsLeft();
    const isDone = groupsLeft <= 1;
    const progress = calculateProgress(totalTiles, groupsLeft);
    const pct = Math.round(progress * 100);
    const currentRun = stats?.currentRun;
    const allCompleted = getAllCompletedRuns(stats);
    const bestRun = getBestCompletedRun(stats);
    const prevBestRun = getPreviousBestCompletedRun(stats);

    const isNewBest = Boolean(
      isDone &&
        currentRun &&
        currentRun.elapsedMs > 0 &&
        prevBestRun &&
        currentRun.elapsedMs < prevBestRun.elapsedMs
    );

    if (this.celebrationMode && isDone) {
      const banner = document.createElement('div');
      banner.className = 'stats-celebration-banner';
      const title = document.createElement('div');
      title.className = 'stats-celebration-title';
      title.textContent = t('stats.celebrationTitle', { title: meta.title });
      const sub = document.createElement('div');
      sub.className = 'stats-celebration-sub';
      if (currentRun && !isUntrackedLegacyCompletedRun(currentRun)) {
        sub.textContent = t('stats.celebrationSubTimed', {
          total: totalTiles,
          duration: formatDurationLong(currentRun.elapsedMs),
        });
      } else {
        sub.textContent = t('stats.celebrationSub', { total: totalTiles });
      }
      banner.append(title, sub);
      if (isNewBest) {
        const badge = document.createElement('span');
        badge.className = 'stats-badge-best';
        badge.textContent = t('stats.newBestBadge');
        banner.appendChild(badge);
      }
      container.appendChild(banner);
    } else {
      const headingRow = document.createElement('div');
      headingRow.className = 'stats-puzzle-header';
      const titleEl = document.createElement('div');
      titleEl.className = 'stats-puzzle-title';
      titleEl.textContent = meta.title;
      const metaEl = document.createElement('div');
      metaEl.className = 'stats-puzzle-meta';
      const attemptText = t('stats.attempt', { n: currentRun ? currentRun.attempt : 1 });
      const cutPart = meta.cutConfig ? ` · ${formatCutConfigSummary(meta.cutConfig)}` : '';
      const pieceWord = totalTiles === 1 ? t('count.pieceOne') : t('count.pieceMany', { n: totalTiles });
      metaEl.textContent = `${pieceWord}${cutPart} · ${attemptText}${isDone ? ` · ${t('toolbar.statusDone')}` : ''}`;
      headingRow.append(titleEl, metaEl);
      container.appendChild(headingRow);
    }

    if (!currentRun || isUntrackedLegacyCompletedRun(currentRun)) {
      const notice = document.createElement('div');
      notice.className = 'stats-notice';
      notice.textContent = t('stats.legacyNotice');
      container.appendChild(notice);
      if (meta.cutConfig) {
        this.renderCutConfigSection(container, meta);
      }
      return;
    }

    // KPI Grid
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'stats-kpi-grid';

    const timeLabel = isDone ? t('stats.kpi.solveTime') : t('stats.kpi.activeTime');
    const timeSub =
      currentRun.trackedFromProgress !== undefined && currentRun.trackedFromProgress < 1
        ? t('stats.kpi.trackedFrom', { pct: Math.round(currentRun.trackedFromProgress * 100) })
        : isDone
          ? formatDurationLong(currentRun.elapsedMs)
          : ctx.timerRunning
            ? t('stats.kpi.timerRunning')
            : t('stats.kpi.timerPaused');
    kpiGrid.appendChild(
      this.createKpiCard(
        timeLabel,
        formatDuration(currentRun.elapsedMs),
        timeSub,
        isDone ? 'is-done' : ''
      )
    );

    const groupWord = groupsLeft === 1 ? t('count.groupOne').replace(/^1 /, '') : t('count.groupMany', { n: groupsLeft }).replace(/^\d+ /, '');
    const progressSub =
      groupsLeft <= 1
        ? t('stats.kpi.allConnected', { total: totalTiles })
        : t('stats.kpi.groupsLeft', { left: groupsLeft, groupWord });
    kpiGrid.appendChild(this.createKpiCard(t('stats.kpi.progress'), `${pct} %`, progressSub));

    const pace = computePaceMetrics(currentRun, totalTiles, groupsLeft);
    const paceVal = pace.mergesPerMinute !== null ? t('stats.kpi.paceVal', { val: pace.mergesPerMinute.toFixed(1) }) : '—';
    const paceSub =
      pace.avgSecondsPerMerge !== null
        ? t('stats.kpi.paceSub', { sec: pace.avgSecondsPerMerge.toFixed(1) })
        : t('stats.kpi.paceNone');
    kpiGrid.appendChild(this.createKpiCard(t('stats.kpi.pace'), paceVal, paceSub));

    const bestVal = bestRun ? formatDuration(bestRun.elapsedMs) : '—';
    const bestSub = bestRun
      ? isNewBest
        ? t('stats.kpi.bestNew', { n: bestRun.attempt })
        : allCompleted.length > 1
          ? t('stats.kpi.bestOf', { n: bestRun.attempt, total: allCompleted.length })
          : t('stats.kpi.bestSingle', { n: bestRun.attempt })
      : t('stats.kpi.bestNone');
    kpiGrid.appendChild(
      this.createKpiCard(t('stats.kpi.bestTime'), bestVal, bestSub, isNewBest ? 'is-best' : '')
    );
    container.appendChild(kpiGrid);

    // Chart Card
    const chartCard = document.createElement('div');
    chartCard.className = 'stats-chart-card';
    const chartHeader = document.createElement('div');
    chartHeader.className = 'stats-chart-header';
    const chartTitle = document.createElement('span');
    chartTitle.className = 'stats-section-title';
    chartTitle.textContent = t('stats.chart.title');
    chartHeader.appendChild(chartTitle);

    const compareRun =
      prevBestRun && prevBestRun.attempt !== currentRun.attempt && prevBestRun.timeline.length >= 2
        ? prevBestRun
        : null;

    if (compareRun) {
      const { currentLabel, compareLabel } = getProgressChartLegendLabels(
        currentRun,
        compareRun,
        bestRun
      );
      const legend = document.createElement('div');
      legend.className = 'stats-chart-legend';
      const l1 = document.createElement('span');
      l1.className = 'stats-legend-item is-current';
      l1.textContent = currentLabel;
      const l2 = document.createElement('span');
      l2.className = 'stats-legend-item is-best';
      l2.textContent = compareLabel;
      legend.append(l1, l2);
      chartHeader.appendChild(legend);
    }
    chartCard.appendChild(chartHeader);

    const svg = buildProgressChartSvg(currentRun, compareRun);
    if (svg) {
      chartCard.appendChild(svg);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'stats-chart-empty';
      placeholder.textContent = t('stats.chart.empty');
      chartCard.appendChild(placeholder);
    }

    if (currentRun.trackedFromProgress !== undefined && currentRun.trackedFromProgress < 1) {
      const note = document.createElement('div');
      note.className = 'stats-chart-note';
      note.textContent = t('stats.chart.note', { pct: Math.round(currentRun.trackedFromProgress * 100) });
      chartCard.appendChild(note);
    }
    container.appendChild(chartCard);

    // Detail Metrics Grid
    const detailsTitle = document.createElement('div');
    detailsTitle.className = 'stats-section-title';
    detailsTitle.textContent = t('stats.details.title');
    container.appendChild(detailsTitle);

    const detailsGrid = document.createElement('div');
    detailsGrid.className = 'stats-details-grid';
    const detailItems: [string, string][] = [
      [t('stats.details.merges'), `${pace.completedMerges} / ${pace.totalMerges}`],
      [t('stats.details.moves'), String(currentRun.moves)],
      [t('stats.details.rotations'), String(currentRun.rotations)],
      [t('stats.details.boxMoves'), String(currentRun.boxMoves)],
      [t('stats.details.undos'), String(currentRun.undos)],
      [t('stats.details.sessions'), String(currentRun.sessions)],
      [t('stats.details.startedAt'), formatDateTime(currentRun.startedAt)],
      [isDone ? t('stats.details.completedAt') : t('stats.details.lastPlayed'), formatDateTime(isDone ? currentRun.completedAt : meta.updatedAt)],
    ];
    const helpersText = formatHelpersText(currentRun);
    if (helpersText !== null) {
      detailItems.push([t('stats.details.helpers'), helpersText]);
    }
    for (const [k, v] of detailItems) {
      const row = document.createElement('div');
      row.className = 'stats-detail-item';
      const kEl = document.createElement('span');
      kEl.className = 'stats-detail-label';
      kEl.textContent = k;
      const vEl = document.createElement('span');
      vEl.className = 'stats-detail-value';
      vEl.textContent = v;
      row.append(kEl, vEl);
      detailsGrid.appendChild(row);
    }
    container.appendChild(detailsGrid);

    if (meta.cutConfig) {
      this.renderCutConfigSection(container, meta);
    }

    // Run history table
    if (stats && (stats.completedRuns.length > 0 || (isDone && allCompleted.length > 0))) {
      const historyTitle = document.createElement('div');
      historyTitle.className = 'stats-section-title stats-section-spaced';
      historyTitle.textContent = t('stats.history.title');
      container.appendChild(historyTitle);

      const tableWrap = document.createElement('div');
      tableWrap.className = 'stats-table-wrap';
      const table = document.createElement('table');
      table.className = 'stats-table';
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const h of [
        '#',
        t('stats.history.colCompleted'),
        t('stats.history.colTime'),
        t('stats.history.colMoves'),
        t('stats.history.colRotations'),
        t('stats.history.colUndos'),
        '',
      ]) {
        const th = document.createElement('th');
        th.textContent = h;
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      const runsDesc = [...allCompleted].sort((a, b) => b.attempt - a.attempt);
      for (const r of runsDesc) {
        const tr = document.createElement('tr');
        const isBest = Boolean(bestRun && r.attempt === bestRun.attempt);
        if (isBest) tr.classList.add('is-best-row');

        const tdAttempt = document.createElement('td');
        tdAttempt.textContent = `#${r.attempt}`;
        const tdDate = document.createElement('td');
        tdDate.textContent = formatDateTime(r.completedAt);
        const tdTime = document.createElement('td');
        tdTime.className = 'stats-td-mono';
        tdTime.textContent = isUntrackedLegacyCompletedRun(r) ? '—' : formatDuration(r.elapsedMs);
        const tdMoves = document.createElement('td');
        tdMoves.textContent = isUntrackedLegacyCompletedRun(r) ? '—' : String(r.moves);
        const tdRot = document.createElement('td');
        tdRot.textContent = isUntrackedLegacyCompletedRun(r) ? '—' : String(r.rotations);
        const tdUndo = document.createElement('td');
        tdUndo.textContent = isUntrackedLegacyCompletedRun(r) ? '—' : String(r.undos);
        const tdBadge = document.createElement('td');
        if (isBest) {
          const b = document.createElement('span');
          b.className = 'stats-badge-best';
          b.textContent = t('stats.bestBadge');
          tdBadge.appendChild(b);
        } else if (r.trackedFromProgress !== undefined) {
          tdBadge.className = 'stats-td-muted';
          tdBadge.textContent = t('stats.history.legacyTag');
        }
        tr.append(tdAttempt, tdDate, tdTime, tdMoves, tdRot, tdUndo, tdBadge);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      container.appendChild(tableWrap);
    }
  }

  private renderCutConfigSection(container: HTMLElement, meta: StoredPuzzleMeta): void {
    const cutConfig = meta.cutConfig;
    if (!cutConfig) return;

    const header = document.createElement('div');
    header.className = 'stats-section-header stats-section-spaced';

    const title = document.createElement('div');
    title.className = 'stats-section-title';
    title.textContent = t('stats.cut.title');
    header.appendChild(title);

    if (this.callbacks.onInspectCutConfig) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-xs';
      openBtn.textContent = t('stats.cut.openBtn');
      openBtn.addEventListener('click', () => {
        this.close();
        this.callbacks.onInspectCutConfig?.(meta.title, cutConfig);
      });
      header.appendChild(openBtn);
    }
    container.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'stats-details-grid';
    for (const { label, value } of describeCutConfigParameters(cutConfig)) {
      const row = document.createElement('div');
      row.className = 'stats-detail-item';
      const kEl = document.createElement('span');
      kEl.className = 'stats-detail-label';
      kEl.textContent = label;
      const vEl = document.createElement('span');
      vEl.className = 'stats-detail-value';
      vEl.textContent = value;
      row.append(kEl, vEl);
      grid.appendChild(row);
    }
    container.appendChild(grid);
  }

  private async renderOverviewTab(): Promise<void> {
    const container = this.tabPanels.overview;
    container.replaceChildren();

    const loading = document.createElement('div');
    loading.className = 'stats-empty';
    loading.textContent = t('stats.overview.loading');
    container.appendChild(loading);

    const puzzles = await this.repo.listPuzzles();
    if (!this.isOpen() || this.activeTab !== 'overview') return;
    container.replaceChildren();

    if (puzzles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent = t('stats.overview.empty');
      container.appendChild(empty);
      return;
    }

    const overview = computeOverviewStats(puzzles);
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'stats-kpi-grid';
    kpiGrid.append(
      this.createKpiCard(
        t('stats.overview.kpiTotal'),
        String(overview.totalPuzzles),
        t('stats.overview.kpiTotalSub', { done: overview.completedPuzzles, active: overview.activePuzzles })
      ),
      this.createKpiCard(t('stats.overview.kpiRuns'), String(overview.totalCompletedRuns), t('stats.overview.kpiRunsSub')),
      this.createKpiCard(t('stats.overview.kpiTime'), formatDuration(overview.totalElapsedMs), formatDurationLong(overview.totalElapsedMs)),
      this.createKpiCard(t('stats.overview.kpiTiles'), String(overview.totalTilesSolved), t('stats.overview.kpiTilesSub'))
    );
    container.appendChild(kpiGrid);

    const tableWrap = document.createElement('div');
    tableWrap.className = 'stats-table-wrap stats-overview-wrap';
    const table = document.createElement('table');
    table.className = 'stats-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const h of [
      t('stats.overview.colPuzzle'),
      t('stats.overview.colPieces'),
      t('stats.overview.colStatus'),
      t('stats.overview.colTime'),
      t('stats.overview.colRuns'),
      t('stats.overview.colActions'),
    ]) {
      const th = document.createElement('th');
      th.textContent = h;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const currentId = this.callbacks.getCurrentContext()?.puzzleId ?? null;
    for (const p of puzzles) {
      const tr = document.createElement('tr');
      if (p.id === currentId) tr.classList.add('is-current-row');

      const tdTitle = document.createElement('td');
      tdTitle.className = 'stats-td-title';
      tdTitle.textContent = p.title;
      tdTitle.title = p.title;

      const tdPieces = document.createElement('td');
      tdPieces.textContent = String(p.totalTiles);

      const tdStatus = document.createElement('td');
      const isDone = p.groupsLeft <= 1;
      const badge = document.createElement('span');
      badge.className = `stats-status-pill ${isDone ? 'done' : 'active'}`;
      badge.textContent = isDone ? t('toolbar.statusDone') : `${Math.round(p.progress * 100)} %`;
      tdStatus.appendChild(badge);

      const tdTime = document.createElement('td');
      tdTime.className = 'stats-td-mono';
      const best = getBestCompletedRun(p.stats);
      const curMs = p.stats?.currentRun.elapsedMs ?? 0;
      if (best) {
        tdTime.textContent = `🏆 ${formatDuration(best.elapsedMs)}`;
      } else if (curMs > 0) {
        tdTime.textContent = formatDuration(curMs);
      } else {
        tdTime.textContent = '—';
      }

      const tdRuns = document.createElement('td');
      const completedCount = p.stats ? getAllCompletedRuns(p.stats).length : (isDone ? 1 : 0);
      tdRuns.textContent = String(completedCount);

      const tdActions = document.createElement('td');
      tdActions.className = 'stats-td-actions';
      const btnOpen = document.createElement('button');
      btnOpen.type = 'button';
      btnOpen.className = 'btn btn-xs';
      btnOpen.textContent = p.id === currentId ? t('common.active') : t('common.open');
      btnOpen.disabled = p.id === currentId;
      btnOpen.addEventListener('click', async () => {
        this.close();
        await this.callbacks.onOpenPuzzle(p.id);
      });

      const btnReplay = document.createElement('button');
      btnReplay.type = 'button';
      btnReplay.className = 'btn btn-xs';
      btnReplay.textContent = '↻';
      btnReplay.title = t('lib.replayTitle');
      btnReplay.addEventListener('click', () => {
        this.close();
        this.callbacks.onReplayPuzzle(p.id);
      });
      tdActions.append(btnOpen, btnReplay);

      tr.append(tdTitle, tdPieces, tdStatus, tdTime, tdRuns, tdActions);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    container.appendChild(tableWrap);
  }
}
