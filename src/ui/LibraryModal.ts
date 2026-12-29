import { formatCutConfigSummary, PuzzleCutConfig } from '../core/PuzzleCutConfig';
import { formatDuration, getAllCompletedRuns, getBestCompletedRun } from '../core/PuzzleStats';
import { getLocale, t } from '../i18n';
import { evaluateImageSuitability } from '../images/ImageSource';
import { formatBytes, formatRelativeTime } from '../storage/ImageUtils';
import { PuzzleRepository } from '../storage/PuzzleRepository';
import { StoredImage, StoredImageSummary, StoredPuzzleListItem } from '../storage/types';
import { appDialog } from './AppDialog';

export type LibraryTab = 'puzzles' | 'images';
type PuzzleFilter = 'all' | 'active' | 'done';
type PuzzleSort = 'recent' | 'name' | 'progress';

export interface LibraryModalCallbacks {
  onOpenPuzzle: (puzzleId: string) => Promise<void>;
  onNewPuzzleFromImage: (image: StoredImage) => Promise<void>;
  onReplaySamePieces: (puzzleId: string) => void;
  onExportPuzzle: (puzzleId: string) => Promise<void>;
  onImportFiles: (files: FileList) => Promise<void>;
  onOpenNewDialog: () => void;
  onPuzzleChanged: (deletedOrRenamedId: string) => void;
  onInspectCutConfig?: (title: string, cutConfig: PuzzleCutConfig) => void;
  getCurrentPuzzleId: () => string | null;
  onVisibilityChanged?: () => void;
}

export class LibraryModal {
  private readonly modal = document.getElementById('modal-library')!;
  private readonly storageInfoEl = document.getElementById('library-storage-info')!;
  private readonly tabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#modal-library .tab-btn')
  );
  private readonly tabPanels: Record<LibraryTab, HTMLElement> = {
    puzzles: document.getElementById('lib-tab-puzzles')!,
    images: document.getElementById('lib-tab-images')!,
  };

  private readonly filterSelect = document.getElementById('lib-filter') as HTMLSelectElement;
  private readonly sortSelect = document.getElementById('lib-sort') as HTMLSelectElement;
  private readonly searchInput = document.getElementById('lib-search') as HTMLInputElement;
  private readonly puzzlesGrid = document.getElementById('lib-puzzles-grid')!;
  private readonly imagesGrid = document.getElementById('lib-images-grid')!;
  private readonly importInput = document.getElementById('file-import-puzzle') as HTMLInputElement;

  private activeTab: LibraryTab = 'puzzles';
  private allPuzzles: StoredPuzzleListItem[] = [];
  private activeObjectUrls: string[] = [];

  constructor(
    private readonly repo: PuzzleRepository,
    private readonly callbacks: LibraryModalCallbacks
  ) {
    this.initEvents();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }

  public async open(tab: LibraryTab = 'puzzles'): Promise<void> {
    this.modal.classList.remove('hidden');
    this.callbacks.onVisibilityChanged?.();
    this.switchTab(tab);
    await this.refreshStorageEstimate();
  }

  public close(): void {
    if (!this.isOpen()) return;
    this.revokeObjectUrls();
    this.modal.classList.add('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  private revokeObjectUrls(): void {
    for (const url of this.activeObjectUrls) URL.revokeObjectURL(url);
    this.activeObjectUrls = [];
  }

  private initEvents(): void {
    for (const btn of this.tabButtons) {
      btn.addEventListener('click', () => {
        this.switchTab(btn.dataset.tab as LibraryTab);
      });
    }

    this.filterSelect.addEventListener('change', () => this.renderPuzzlesFiltered());
    this.sortSelect.addEventListener('change', () => this.renderPuzzlesFiltered());
    this.searchInput.addEventListener('input', () => this.renderPuzzlesFiltered());

    document.getElementById('btn-lib-import')!.addEventListener('click', () => {
      this.importInput.value = '';
      this.importInput.click();
    });
    this.importInput.addEventListener('change', async () => {
      if (this.importInput.files && this.importInput.files.length > 0) {
        this.close();
        await this.callbacks.onImportFiles(this.importInput.files);
      }
    });

    document.getElementById('btn-lib-new')!.addEventListener('click', () => {
      this.close();
      this.callbacks.onOpenNewDialog();
    });

    this.modal.querySelectorAll('[data-close="modal-library"]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });

    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
  }

  public refreshLocale(): void {
    if (!this.isOpen()) return;
    void this.refreshStorageEstimate();
    if (this.activeTab === 'puzzles') {
      this.renderPuzzlesFiltered();
    } else {
      void this.loadImages();
    }
  }

  private switchTab(tab: LibraryTab): void {
    this.activeTab = tab;
    for (const btn of this.tabButtons) {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    }
    for (const [key, panel] of Object.entries(this.tabPanels)) {
      panel.classList.toggle('hidden', key !== tab);
    }

    if (tab === 'puzzles') {
      void this.loadPuzzles();
    } else if (tab === 'images') {
      void this.loadImages();
    }
  }

  private async refreshStorageEstimate(): Promise<void> {
    const est = await this.repo.getStorageEstimate();
    if (!est) {
      this.storageInfoEl.textContent = t('lib.storageActive');
      return;
    }
    const usage = formatBytes(est.usage);
    const quota = formatBytes(est.quota);
    this.storageInfoEl.textContent = t('lib.storageUsed', { usage });
    this.storageInfoEl.title = t('lib.storageTooltip', { usage, quota });
  }

  private async loadPuzzles(): Promise<void> {
    this.allPuzzles = await this.repo.listPuzzles();
    this.renderPuzzlesFiltered();
  }

  private renderPuzzlesFiltered(): void {
    this.revokeObjectUrls();
    this.puzzlesGrid.replaceChildren();

    const filter = (this.filterSelect.value as PuzzleFilter) || 'all';
    const sort = (this.sortSelect.value as PuzzleSort) || 'recent';
    const q = this.searchInput.value.trim().toLowerCase();

    let list = this.allPuzzles.filter((p) => {
      const done = p.groupsLeft <= 1;
      if (filter === 'active' && done) return false;
      if (filter === 'done' && !done) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !(p.attribution?.author ?? '').toLowerCase().includes(q) &&
        !(p.cutConfig ? formatCutConfigSummary(p.cutConfig).toLowerCase() : '').includes(q)
      ) {
        return false;
      }
      return true;
    });

    list = list.toSorted((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title, getLocale(), { sensitivity: 'base' });
      if (sort === 'progress') return b.progress - a.progress;
      return b.updatedAt - a.updatedAt;
    });

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      empty.textContent =
        this.allPuzzles.length === 0
          ? t('lib.emptyPuzzles')
          : t('lib.emptyFilter');
      this.puzzlesGrid.appendChild(empty);
      return;
    }

    const activeId = this.callbacks.getCurrentPuzzleId();

    for (const item of list) {
      const card = document.createElement('div');
      card.className = 'puzzle-card';
      if (item.id === activeId) card.classList.add('current');

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'puzzle-card-thumb';
      thumbWrap.addEventListener('click', async () => {
        this.close();
        await this.callbacks.onOpenPuzzle(item.id);
      });

      if (item.thumbnailBlob) {
        const url = URL.createObjectURL(item.thumbnailBlob);
        this.activeObjectUrls.push(url);
        const img = document.createElement('img');
        img.src = url;
        img.alt = item.title;
        thumbWrap.appendChild(img);
      }

      const pct = Math.round(item.progress * 100);
      const isDone = item.groupsLeft <= 1;
      const statusBadge = document.createElement('span');
      statusBadge.className = `status-badge ${isDone ? 'done' : 'active'}`;
      statusBadge.textContent = isDone ? t('lib.badgeDone') : `${pct}%`;
      thumbWrap.appendChild(statusBadge);

      if (item.id === activeId) {
        const activeTag = document.createElement('span');
        activeTag.className = 'active-badge';
        activeTag.textContent = t('lib.badgeOpen');
        thumbWrap.appendChild(activeTag);
      }

      const info = document.createElement('div');
      info.className = 'puzzle-card-info';

      const titleEl = document.createElement('div');
      titleEl.className = 'puzzle-card-title';
      titleEl.textContent = item.title;
      titleEl.title = item.title;

      const subEl = document.createElement('div');
      subEl.className = 'puzzle-card-sub';
      const totalLabel = item.totalTiles === 1 ? t('count.pieceOne') : t('count.pieceMany', { n: item.totalTiles });
      const pieceLabel = item.nx * item.ny === item.totalTiles
        ? `${item.nx}×${item.ny} (${totalLabel})`
        : totalLabel;
      const bestRun = getBestCompletedRun(item.stats);
      const completedCount = item.stats ? getAllCompletedRuns(item.stats).length : (isDone ? 1 : 0);
      const timePart = isDone
        ? bestRun
          ? ` · 🏆 ${formatDuration(bestRun.elapsedMs)}${completedCount > 1 ? ` (${completedCount}×)` : ''}`
          : ''
        : (item.stats?.currentRun.elapsedMs ?? 0) > 0
          ? ` · ${formatDuration(item.stats!.currentRun.elapsedMs)}`
          : '';
      subEl.textContent = `${pieceLabel}${timePart} · ${formatRelativeTime(item.updatedAt)}`;

      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      const fill = document.createElement('div');
      fill.className = `progress-fill ${isDone ? 'done' : ''}`;
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      const actions = document.createElement('div');
      actions.className = 'puzzle-card-actions';

      const btnPlay = document.createElement('button');
      btnPlay.type = 'button';
      btnPlay.className = 'btn btn-primary btn-xs';
      btnPlay.textContent = item.id === activeId ? t('common.active') : t('common.play');
      btnPlay.addEventListener('click', async () => {
        this.close();
        await this.callbacks.onOpenPuzzle(item.id);
      });

      const btnReplaySame = document.createElement('button');
      btnReplaySame.type = 'button';
      btnReplaySame.className = 'btn btn-xs';
      btnReplaySame.textContent = '↻';
      btnReplaySame.title = t('lib.replayTitle');
      btnReplaySame.addEventListener('click', () => {
        this.close();
        this.callbacks.onReplaySamePieces(item.id);
      });

      const btnRestart = document.createElement('button');
      btnRestart.type = 'button';
      btnRestart.className = 'btn btn-xs';
      btnRestart.textContent = t('common.new');
      btnRestart.title = t('lib.restartTitle');
      btnRestart.addEventListener('click', async () => {
        const img = await this.repo.getImage(item.imageId);
        if (img) {
          this.close();
          await this.callbacks.onNewPuzzleFromImage(img);
        }
      });

      const btnRename = document.createElement('button');
      btnRename.type = 'button';
      btnRename.className = 'btn btn-xs';
      btnRename.textContent = '✎';
      btnRename.title = t('common.rename');
      btnRename.addEventListener('click', async () => {
        const next = await appDialog.prompt({
          title: t('lib.renameTitle'),
          message: t('lib.renameMessage'),
          defaultValue: item.title,
          placeholder: t('lib.renamePlaceholder'),
          confirmLabel: t('common.rename'),
        });
        if (next && next.trim() && next.trim() !== item.title) {
          await this.repo.renamePuzzle(item.id, next.trim());
          this.callbacks.onPuzzleChanged(item.id);
          await this.loadPuzzles();
        }
      });

      const btnExport = document.createElement('button');
      btnExport.type = 'button';
      btnExport.className = 'btn btn-xs';
      btnExport.textContent = '↓';
      btnExport.title = t('lib.exportTitle');
      btnExport.addEventListener('click', () => {
        void this.callbacks.onExportPuzzle(item.id);
      });

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'btn btn-xs btn-danger';
      btnDelete.textContent = '🗑';
      btnDelete.title = t('lib.deletePuzzleTitle');
      btnDelete.addEventListener('click', async () => {
        const confirmed = await appDialog.confirm({
          title: t('lib.deletePuzzleTitle'),
          message: t('lib.deletePuzzleMsg', { title: item.title }),
          confirmLabel: t('common.delete'),
          danger: true,
        });
        if (!confirmed) return;
        await this.repo.deletePuzzle(item.id, true);
        this.callbacks.onPuzzleChanged(item.id);
        await this.loadPuzzles();
        await this.refreshStorageEstimate();
      });

      actions.append(btnPlay, btnReplaySame, btnRestart, btnRename, btnExport, btnDelete);
      info.append(titleEl, subEl);
      if (item.cutConfig) {
        const cutConfig = item.cutConfig;
        const cutSummary = formatCutConfigSummary(cutConfig);
        const cutBtn = document.createElement('button');
        cutBtn.type = 'button';
        cutBtn.className = 'puzzle-card-cut';
        cutBtn.textContent = `🧩 ${cutSummary}`;
        cutBtn.title = t('lib.cutConfigTitle', { summary: cutSummary });
        cutBtn.addEventListener('click', () => {
          this.close();
          this.callbacks.onInspectCutConfig?.(item.title, cutConfig);
        });
        info.appendChild(cutBtn);
      }
      info.append(bar, actions);
      card.append(thumbWrap, info);
      this.puzzlesGrid.appendChild(card);
    }
  }

  private async loadImages(): Promise<void> {
    this.revokeObjectUrls();
    this.imagesGrid.replaceChildren();

    const images = await this.repo.listImages();
    if (images.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      empty.textContent = t('lib.emptyImages');
      this.imagesGrid.appendChild(empty);
      return;
    }

    for (const imgSum of images) {
      this.imagesGrid.appendChild(this.createImageCard(imgSum));
    }
  }

  private createImageCard(imgSum: StoredImageSummary): HTMLElement {
    const suit = evaluateImageSuitability(imgSum.width, imgSum.height);
    const url = URL.createObjectURL(imgSum.thumbnailBlob);
    this.activeObjectUrls.push(url);

    const card = document.createElement('div');
    card.className = 'puzzle-card';

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'puzzle-card-thumb';
    const img = document.createElement('img');
    img.src = url;
    img.alt = imgSum.fileName;
    const badge = document.createElement('span');
    badge.className = `res-badge res-${suit.level}`;
    badge.textContent = suit.label;
    thumbWrap.append(img, badge);

    const info = document.createElement('div');
    info.className = 'puzzle-card-info';

    const title = document.createElement('div');
    title.className = 'puzzle-card-title';
    title.textContent = imgSum.attribution?.title || imgSum.fileName.replace(/\.[^.]+$/, '');
    title.title = imgSum.fileName;

    const sub = document.createElement('div');
    sub.className = 'puzzle-card-sub';
    sub.textContent = t('lib.imageMeta', {
      w: imgSum.width,
      h: imgSum.height,
      size: formatBytes(imgSum.byteSize),
      count: imgSum.puzzleCount,
    });

    const attrLine = document.createElement('div');
    attrLine.className = 'puzzle-card-attr';
    if (imgSum.attribution?.license) {
      attrLine.textContent = [imgSum.attribution.author, imgSum.attribution.license]
        .filter(Boolean)
        .join(' · ');
    }

    const actions = document.createElement('div');
    actions.className = 'puzzle-card-actions';

    const btnUse = document.createElement('button');
    btnUse.type = 'button';
    btnUse.className = 'btn btn-primary btn-xs';
    btnUse.textContent = t('lib.imageUseBtn');
    btnUse.addEventListener('click', async () => {
      const full = await this.repo.getImage(imgSum.id);
      if (full) {
        this.close();
        await this.callbacks.onNewPuzzleFromImage(full);
      }
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-xs btn-danger';
    btnDel.textContent = t('common.delete');
    btnDel.addEventListener('click', async () => {
      const msg =
        imgSum.puzzleCount > 0
          ? t('lib.deleteImageMsgUsed', { count: imgSum.puzzleCount })
          : t('lib.deleteImageMsg', { title: title.textContent ?? '' });
      const confirmed = await appDialog.confirm({
        title: t('lib.deleteImageTitle'),
        message: msg,
        confirmLabel: t('common.delete'),
        danger: true,
      });
      if (!confirmed) return;
      const result = await this.repo.deleteImage(imgSum.id, true);
      for (const deletedId of result.deletedPuzzleIds) {
        this.callbacks.onPuzzleChanged(deletedId);
      }
      await this.loadImages();
      await this.refreshStorageEstimate();
    });

    actions.append(btnUse, btnDel);
    info.append(title, sub);
    if (attrLine.textContent) info.appendChild(attrLine);
    info.appendChild(actions);

    card.append(thumbWrap, info);
    return card;
  }
}
