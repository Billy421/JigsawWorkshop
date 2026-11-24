import {
  ExtendedDirectoryHandle,
  ensureDirectoryPermission,
  isDirectoryPickerSupported,
  listJgwPuzzles,
  loadSavedDirectoryHandle,
  pickPuzzleDirectory,
  PuzzleFolderEntry,
} from '../core/PuzzleFolder';
import { evaluateImageSuitability } from '../images/ImageSource';
import { formatBytes, formatRelativeTime } from '../storage/ImageUtils';
import { PuzzleRepository } from '../storage/PuzzleRepository';
import { StoredImage, StoredImageSummary, StoredPuzzleListItem } from '../storage/types';

export type LibraryTab = 'puzzles' | 'images' | 'folder';
type PuzzleFilter = 'all' | 'active' | 'done';
type PuzzleSort = 'recent' | 'name' | 'progress';

export interface LibraryModalCallbacks {
  onOpenPuzzle: (puzzleId: string) => Promise<void>;
  onNewPuzzleFromImage: (image: StoredImage) => Promise<void>;
  onExportPuzzleBundle: (puzzleId: string) => Promise<void>;
  onExportPuzzleJgw: (puzzleId: string) => Promise<void>;
  onOpenFolderEntry: (entry: PuzzleFolderEntry, dirHandle: ExtendedDirectoryHandle) => Promise<void>;
  onImportFiles: (files: FileList) => Promise<void>;
  onOpenNewDialog: () => void;
  onPuzzleChanged: (deletedOrRenamedId: string) => void;
  getCurrentPuzzleId: () => string | null;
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
    folder: document.getElementById('lib-tab-folder')!,
  };

  private readonly filterSelect = document.getElementById('lib-filter') as HTMLSelectElement;
  private readonly sortSelect = document.getElementById('lib-sort') as HTMLSelectElement;
  private readonly searchInput = document.getElementById('lib-search') as HTMLInputElement;
  private readonly puzzlesGrid = document.getElementById('lib-puzzles-grid')!;
  private readonly imagesGrid = document.getElementById('lib-images-grid')!;
  private readonly folderNameEl = document.getElementById('lib-folder-name')!;
  private readonly folderListEl = document.getElementById('lib-folder-list')!;
  private readonly importInput = document.getElementById('file-import-puzzle') as HTMLInputElement;

  private activeTab: LibraryTab = 'puzzles';
  private allPuzzles: StoredPuzzleListItem[] = [];
  private activeObjectUrls: string[] = [];
  private dirHandle: ExtendedDirectoryHandle | null = null;

  constructor(
    private readonly repo: PuzzleRepository,
    private readonly callbacks: LibraryModalCallbacks
  ) {
    this.initEvents();
  }

  public getDirectoryHandle(): ExtendedDirectoryHandle | null {
    return this.dirHandle;
  }

  public setDirectoryHandle(handle: ExtendedDirectoryHandle | null): void {
    this.dirHandle = handle;
  }

  public async open(tab: LibraryTab = 'puzzles'): Promise<void> {
    this.modal.classList.remove('hidden');
    this.switchTab(tab);
    await this.refreshStorageEstimate();
  }

  public close(): void {
    this.revokeObjectUrls();
    this.modal.classList.add('hidden');
  }

  private revokeObjectUrls(): void {
    for (const url of this.activeObjectUrls) URL.revokeObjectURL(url);
    this.activeObjectUrls = [];
  }

  private initEvents(): void {
    if (!isDirectoryPickerSupported()) {
      const folderTabBtn = this.tabButtons.find((b) => b.dataset.tab === 'folder');
      folderTabBtn?.classList.add('hidden');
    }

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

    document.getElementById('btn-lib-folder-pick')!.addEventListener('click', () => {
      void this.loadFolderEntries(true);
    });

    this.modal.querySelectorAll('[data-close="modal-library"]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });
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
    } else if (tab === 'folder') {
      void this.loadFolderEntries(false);
    }
  }

  private async refreshStorageEstimate(): Promise<void> {
    const est = await this.repo.getStorageEstimate();
    if (!est) {
      this.storageInfoEl.textContent = 'Browser-Speicher aktiv';
      return;
    }
    this.storageInfoEl.textContent = `Speicher: ${formatBytes(est.usage)}`;
    this.storageInfoEl.title = `Genutzt: ${formatBytes(est.usage)} von ca. ${formatBytes(est.quota)} (lokal im Browser gespeichert)`;
  }

  private async loadPuzzles(): Promise<void> {
    this.allPuzzles = await this.repo.listPuzzles();
    this.renderPuzzlesFiltered();
  }

  private renderPuzzlesFiltered(): void {
    this.revokeObjectUrls();
    this.puzzlesGrid.innerHTML = '';

    const filter = (this.filterSelect.value as PuzzleFilter) || 'all';
    const sort = (this.sortSelect.value as PuzzleSort) || 'recent';
    const q = this.searchInput.value.trim().toLowerCase();

    let list = this.allPuzzles.filter((p) => {
      const done = p.groupsLeft <= 1;
      if (filter === 'active' && done) return false;
      if (filter === 'done' && !done) return false;
      if (q && !p.title.toLowerCase().includes(q) && !(p.attribution?.author ?? '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title, 'de', { sensitivity: 'base' });
      if (sort === 'progress') return b.progress - a.progress;
      return b.updatedAt - a.updatedAt;
    });

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      empty.textContent =
        this.allPuzzles.length === 0
          ? 'Noch keine Puzzles gespeichert. Erstelle ein neues Puzzle oder importiere eine .jgw / .jgwz Datei.'
          : 'Keine Puzzles entsprechen dem aktuellen Filter.';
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
      statusBadge.textContent = isDone ? 'Fertig ✓' : `${pct}%`;
      thumbWrap.appendChild(statusBadge);

      if (item.id === activeId) {
        const activeTag = document.createElement('span');
        activeTag.className = 'active-badge';
        activeTag.textContent = 'Geöffnet';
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
      subEl.textContent = `${item.nx}×${item.ny} (${item.totalTiles} Teile) · ${formatRelativeTime(item.updatedAt)}`;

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
      btnPlay.textContent = item.id === activeId ? 'Aktiv' : 'Spielen';
      btnPlay.addEventListener('click', async () => {
        this.close();
        await this.callbacks.onOpenPuzzle(item.id);
      });

      const btnRestart = document.createElement('button');
      btnRestart.type = 'button';
      btnRestart.className = 'btn btn-xs';
      btnRestart.textContent = 'Neu';
      btnRestart.title = 'Gleiches Bild mit neuer Teilezahl / Stanzform starten';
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
      btnRename.title = 'Umbenennen';
      btnRename.addEventListener('click', async () => {
        const next = prompt('Neuer Name für das Puzzle:', item.title);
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
      btnExport.title = 'Als portables .jgwz-Paket exportieren (Shift+Klick für klassisches .jgw)';
      btnExport.addEventListener('click', async (e) => {
        if (e.shiftKey) {
          await this.callbacks.onExportPuzzleJgw(item.id);
        } else {
          await this.callbacks.onExportPuzzleBundle(item.id);
        }
      });

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'btn btn-xs btn-danger';
      btnDelete.textContent = '🗑';
      btnDelete.title = 'Puzzle löschen';
      btnDelete.addEventListener('click', async () => {
        if (!confirm(`Puzzle „${item.title}“ wirklich aus der Bibliothek löschen?`)) return;
        await this.repo.deletePuzzle(item.id, true);
        this.callbacks.onPuzzleChanged(item.id);
        await this.loadPuzzles();
        await this.refreshStorageEstimate();
      });

      actions.append(btnPlay, btnRestart, btnRename, btnExport, btnDelete);
      info.append(titleEl, subEl, bar, actions);
      card.append(thumbWrap, info);
      this.puzzlesGrid.appendChild(card);
    }
  }

  private async loadImages(): Promise<void> {
    this.revokeObjectUrls();
    this.imagesGrid.innerHTML = '';

    const images = await this.repo.listImages();
    if (images.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      empty.textContent = 'Noch keine Bilder gespeichert. Lade eigene Bilder oder lizenzfreie Bilder über „Neu…“.';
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
    sub.textContent = `${imgSum.width}×${imgSum.height} px · ${formatBytes(imgSum.byteSize)} · ${imgSum.puzzleCount} Puzzle(s)`;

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
    btnUse.textContent = 'Neues Puzzle';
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
    btnDel.textContent = 'Löschen';
    btnDel.addEventListener('click', async () => {
      const msg =
        imgSum.puzzleCount > 0
          ? `Dieses Bild wird von ${imgSum.puzzleCount} Puzzle(s) verwendet. Bild inkl. dieser Puzzles löschen?`
          : `Bild „${title.textContent}“ aus dem Browser-Speicher löschen?`;
      if (!confirm(msg)) return;
      await this.repo.deleteImage(imgSum.id, true);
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

  private async loadFolderEntries(forcePick: boolean): Promise<void> {
    if (!isDirectoryPickerSupported()) return;

    let handle = forcePick ? null : this.dirHandle;
    if (!handle && !forcePick) {
      handle = await loadSavedDirectoryHandle();
    }
    if (handle) {
      const ok = await ensureDirectoryPermission(handle, 'read', forcePick);
      if (!ok) {
        if (!forcePick) {
          this.folderNameEl.textContent = `${handle.name} (Zugriff bestätigen)`;
          this.folderListEl.innerHTML = '';
          const promptBtn = document.createElement('button');
          promptBtn.type = 'button';
          promptBtn.className = 'btn btn-primary';
          promptBtn.textContent = `Zugriff auf „${handle.name}“ freigeben`;
          promptBtn.addEventListener('click', async () => {
            const granted = await ensureDirectoryPermission(handle!, 'read', true);
            if (granted) {
              this.dirHandle = handle;
              await this.renderFolderList(handle!);
            }
          });
          const wrap = document.createElement('div');
          wrap.className = 'library-empty';
          wrap.appendChild(promptBtn);
          this.folderListEl.appendChild(wrap);
          return;
        }
        handle = null;
      }
    }

    if (!handle && forcePick) {
      handle = await pickPuzzleDirectory();
    }

    if (!handle) {
      this.folderNameEl.textContent = 'Kein Ordner verbunden';
      this.folderListEl.innerHTML =
        '<div class="library-empty">Verbinde optional einen lokalen Ordner (Desktop-Kompatibilität für .jgw + Bilddateien).</div>';
      return;
    }

    this.dirHandle = handle;
    await this.renderFolderList(handle);
  }

  private async renderFolderList(handle: ExtendedDirectoryHandle): Promise<void> {
    this.folderNameEl.textContent = handle.name;
    const entries = await listJgwPuzzles(handle);
    this.folderListEl.innerHTML = '';

    if (entries.length === 0) {
      this.folderListEl.innerHTML =
        '<div class="folder-empty">Keine .jgw-Dateien in diesem Ordner gefunden.</div>';
      return;
    }

    for (const entry of entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'folder-item';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'folder-item-name';
      nameSpan.textContent = entry.baseName;

      const metaSpan = document.createElement('span');
      metaSpan.className = entry.imageName ? 'folder-item-meta' : 'folder-item-meta missing';
      metaSpan.textContent = entry.imageName ? `✓ ${entry.imageName.split('.').pop()}` : '⚠ Bild fehlt';

      btn.append(nameSpan, metaSpan);
      btn.addEventListener('click', async () => {
        this.close();
        await this.callbacks.onOpenFolderEntry(entry, handle);
      });
      this.folderListEl.appendChild(btn);
    }
  }
}
