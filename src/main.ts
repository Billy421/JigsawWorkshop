import './style.css';
import { Bounds } from './core/Bounds';
import { Jigsaw, resizeImageIfTooBig } from './core/Jigsaw';
import {
  ExtendedDirectoryHandle,
  ensureDirectoryPermission,
  findMatchingImageInDirectory,
  isDirectoryPickerSupported,
  loadSavedDirectoryHandle,
  PuzzleFolderEntry,
  writeFileToDirectory,
} from './core/PuzzleFolder';
import { Settings } from './core/Settings';
import { Sound } from './core/Sound';
import {
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodExperimental,
  TilePathMethodOnePoint,
} from './core/TilePathMethod';
import {
  Color,
  Matrix2D,
  Point,
  colorToHex,
  hexToColor,
  mat4Multiply,
  mat4OrthoOffCenter,
  mat4Translation,
  rgba,
} from './core/types';
import { PrimitiveRenderer } from './gl/PrimitiveRenderer';
import { RenderContext } from './gl/RenderContext';
import {
  blobToImage,
  calculateProgress,
  generateId,
  prepareImageForStorage,
  sanitizeFileName,
} from './storage/ImageUtils';
import { exportPuzzleBundle, importPuzzleBundle } from './storage/PuzzleBundle';
import { IndexedDbPuzzleRepository } from './storage/PuzzleRepository';
import { StoredImage, StoredPuzzleMeta, ViewMatrixTuple } from './storage/types';
import { LibraryModal } from './ui/LibraryModal';
import { CreatePuzzleRequest, NewPuzzleModal } from './ui/NewPuzzleModal';

class JigsawApp {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private maxTextureSize = 2048;

  private jigsaw: Jigsaw | null = null;
  private viewMatrix = new Matrix2D();

  // Storage & UI Modals
  private readonly repo = new IndexedDbPuzzleRepository();
  private newPuzzleModal!: NewPuzzleModal;
  private libraryModal!: LibraryModal;
  private currentPuzzleId: string | null = null;
  private currentPuzzleMeta: StoredPuzzleMeta | null = null;
  private currentStoredImage: StoredImage | null = null;
  private puzzleDirHandle: ExtendedDirectoryHandle | null = null;
  private recentThumbUrls: string[] = [];

  // Auto-save state
  private static readonly AUTO_SAVE_INTERVAL_MS = 30_000;
  private isDirty = false;
  private isSaving = false;
  private autoSaveTimer: number | undefined;
  private autoSaveCountdownInterval: number | undefined;
  private autoSaveDueAt = 0;
  private saveFeedbackTimer: number | undefined;
  private dragCounter = 0;

  // Interaction state
  private leftDown = false;
  private rightDown = false;
  private middleDown = false;
  private lastPosDevice: Point = { x: 0, y: 0 };
  private mousePosWorld: Point = { x: 0, y: 0 };
  private selectStart: Point = { x: 0, y: 0 };
  private selectEnd: Point = { x: 0, y: 0 };
  private tdx = 0;
  private tdy = 0;
  private autoScrollRafId: number | null = null;
  private autoScrollLastTime = 0;
  private canvasCssWidth = 0;
  private canvasCssHeight = 0;

  // Offscreen FBO cache for static scene while dragging a piece
  private cacheMsaaFbo: WebGLFramebuffer | null = null;
  private cacheMsaaColorRb: WebGLRenderbuffer | null = null;
  private cacheMsaaDepthRb: WebGLRenderbuffer | null = null;
  private cacheResolveFbo: WebGLFramebuffer | null = null;
  private cacheResolveColorTex: WebGLTexture | null = null;
  private cacheResolveDepthRb: WebGLRenderbuffer | null = null;
  private cacheWidth = 0;
  private cacheHeight = 0;
  private cacheValid = false;
  private readonly cacheKey = new Float64Array(13);
  private readonly cacheKeyCurrent = new Float64Array(13);

  // Frame scheduling (coalesces multiple input events into one draw per display frame)
  private drawRafId: number | null = null;

  // Optional performance overlay (enabled with ?perf)
  private perfOverlay: HTMLDivElement | null = null;
  private perfFrames = 0;
  private perfCpuMs = 0;
  private perfDrawCalls = 0;
  private perfLastReport = 0;

  // Display flags
  private showImage = false;
  private showCutLines = Settings.instance.showCutLines;
  private showBoxBackground = true;
  private showConnections = false;

  // UI elements
  private emptyState = document.getElementById('empty-state')!;
  private statusText = document.getElementById('status-text')!;
  private saveStatusEl = document.getElementById('save-status')!;
  private dropOverlay = document.getElementById('drop-overlay')!;
  private boxButtonsContainer = document.getElementById('box-buttons')!;
  private lastBoxButtonsKey = '';

  constructor() {
    this.canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
    const gl = this.canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      alert('WebGL 2 wird von diesem Browser nicht unterstützt.');
      throw new Error('WebGL 2 not supported');
    }
    this.gl = gl;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    PrimitiveRenderer.ensureInitialized(gl);
    if (new URLSearchParams(window.location.search).has('perf')) this.initPerfOverlay();

    this.newPuzzleModal = new NewPuzzleModal(this.repo, this.maxTextureSize, (req) =>
      this.createAndStorePuzzle(req)
    );
    this.libraryModal = new LibraryModal(this.repo, {
      onOpenPuzzle: async (id) => {
        await this.openStoredPuzzle(id);
      },
      onNewPuzzleFromImage: (img) => this.newPuzzleModal.openWithStoredImage(img),
      onExportPuzzleBundle: (id) => this.exportStoredPuzzleBundle(id),
      onExportPuzzleJgw: (id) => this.exportStoredPuzzleJgw(id),
      onOpenFolderEntry: (entry, dir) => this.openFolderEntry(entry, dir),
      onImportFiles: (files) => this.importFiles(files),
      onOpenNewDialog: () => this.newPuzzleModal.open('local'),
      onPuzzleChanged: (id) => void this.handleLibraryPuzzleChanged(id),
      getCurrentPuzzleId: () => this.currentPuzzleId,
    });

    this.initUI();
    this.initEvents();
    this.resizeCanvas();

    Sound.preload();
    TilePathMethod.loadBuiltInStyles().then(() => {
      this.newPuzzleModal.populateStyles();
    });

    void this.initStartupState();
    this.draw();
  }

  private async initStartupState(): Promise<void> {
    void this.repo.requestPersistentStorage();
    try {
      const lastId = await this.repo.getLastOpenedPuzzleId();
      if (lastId) {
        const opened = await this.openStoredPuzzle(lastId, false);
        if (opened) return;
      }
    } catch {
      // Fallback to welcome screen
    }
    await this.refreshEmptyRecentList();
  }

  private initPerfOverlay(): void {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;right:8px;bottom:8px;z-index:1000;padding:4px 8px;font:12px monospace;' +
      'color:#fff;background:rgba(0,0,0,0.65);pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this.perfOverlay = el;

    const gl = this.gl;
    const origDrawArrays = gl.drawArrays.bind(gl);
    gl.drawArrays = (mode: number, first: number, count: number) => {
      this.perfDrawCalls++;
      origDrawArrays(mode, first, count);
    };
  }

  private updatePerfOverlay(cpuMs: number): void {
    if (!this.perfOverlay) return;
    this.perfFrames++;
    this.perfCpuMs += cpuMs;
    const now = performance.now();
    if (this.perfLastReport === 0) this.perfLastReport = now;
    const elapsed = now - this.perfLastReport;
    if (elapsed < 500) return;
    const frames = this.perfFrames;
    this.perfOverlay.textContent =
      `${(frames * 1000 / elapsed).toFixed(0)} fps drawn\n` +
      `${(this.perfCpuMs / frames).toFixed(2)} ms CPU/frame\n` +
      `${Math.round(this.perfDrawCalls / frames)} draw calls/frame`;
    this.perfFrames = 0;
    this.perfCpuMs = 0;
    this.perfDrawCalls = 0;
    this.perfLastReport = now;
  }

  private initUI(): void {
    const chkImage = document.getElementById('chk-image') as HTMLInputElement;
    const chkCutLines = document.getElementById('chk-cutlines') as HTMLInputElement;
    const chkBoxBg = document.getElementById('chk-boxbg') as HTMLInputElement;
    const chkConnections = document.getElementById('chk-connections') as HTMLInputElement;

    chkCutLines.checked = this.showCutLines;

    chkImage.addEventListener('change', () => { this.showImage = chkImage.checked; this.draw(); });
    chkCutLines.addEventListener('change', () => {
      this.showCutLines = chkCutLines.checked;
      Settings.instance.showCutLines = this.showCutLines;
      this.draw();
    });
    chkBoxBg.addEventListener('change', () => { this.showBoxBackground = chkBoxBg.checked; this.draw(); });
    chkConnections.addEventListener('change', () => { this.showConnections = chkConnections.checked; this.draw(); });

    const fileJpt = document.getElementById('file-jpt') as HTMLInputElement;

    document.getElementById('btn-new')!.addEventListener('click', () => this.newPuzzleModal.open('local'));
    document.getElementById('btn-empty-new')!.addEventListener('click', () => this.newPuzzleModal.open('local'));
    document.getElementById('btn-empty-stock')!.addEventListener('click', () => this.newPuzzleModal.open('stock'));
    document.getElementById('btn-empty-sample')!.addEventListener('click', () => {
      void this.newPuzzleModal.loadBuiltInSample();
    });

    const openLibrary = () => {
      void this.flushAutoSave().then(() => this.libraryModal.open('puzzles'));
    };
    document.getElementById('btn-library')!.addEventListener('click', openLibrary);
    document.getElementById('btn-empty-library')!.addEventListener('click', openLibrary);

    document.getElementById('btn-export')!.addEventListener('click', () => this.openExportModal());

    // Clicking the countdown pill flushes auto-save immediately
    this.saveStatusEl.addEventListener('click', () => {
      if (this.isDirty && !this.isSaving) {
        void this.saveCurrentPuzzleManual();
      }
    });

    // Export modal actions
    document.getElementById('btn-export-jgwz')!.addEventListener('click', async () => {
      document.getElementById('modal-export')!.classList.add('hidden');
      await this.exportCurrentPuzzleBundle();
    });
    document.getElementById('btn-export-jgw')!.addEventListener('click', () => {
      document.getElementById('modal-export')!.classList.add('hidden');
      this.downloadCurrentJgw();
    });
    document.getElementById('btn-export-folder')!.addEventListener('click', async () => {
      document.getElementById('modal-export')!.classList.add('hidden');
      await this.writeCurrentToConnectedFolder();
    });

    document.getElementById('btn-view-all')!.addEventListener('click', () => { this.viewAll(); this.draw(); });
    document.getElementById('btn-view-loose')!.addEventListener('click', () => { this.viewTileGroups(); this.draw(); });
    document.getElementById('btn-view-1to1')!.addEventListener('click', () => { this.view1To1(); this.draw(); });

    document.getElementById('btn-hint')!.addEventListener('click', () => {
      this.jigsaw?.hint();
      this.draw();
    });
    document.getElementById('btn-edges')!.addEventListener('click', () => {
      this.jigsaw?.moveEdgeTilesToBox(9);
      this.markDirty();
      this.draw();
    });
    document.getElementById('btn-unrotate')!.addEventListener('click', () => {
      this.jigsaw?.unrotateTiles();
      this.markDirty();
      this.draw();
    });

    // Generic modals close buttons (Path, Colors, Export)
    document.querySelectorAll('#modal-path [data-close], #modal-colors [data-close], #modal-export [data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = (el as HTMLElement).dataset.close!;
        document.getElementById(id)?.classList.add('hidden');
      });
    });

    // Path editor
    document.getElementById('btn-path-editor')!.addEventListener('click', () => this.openPathEditor());
    document.getElementById('path-method')!.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value;
      const found = TilePathMethod.methods.find((m) => m.name === val);
      if (found) {
        TilePathMethod.current = found;
        this.renderPathControls();
        this.drawPathPreview();
      }
    });
    document.getElementById('btn-path-random')!.addEventListener('click', () => {
      TilePathMethod.newRandom();
      this.drawPathPreview();
    });
    document.getElementById('btn-path-default')!.addEventListener('click', () => {
      TilePathMethod.current.setDefault();
      this.renderPathControls();
      this.drawPathPreview();
    });
    document.getElementById('btn-path-import')!.addEventListener('click', () => { fileJpt.value = ''; fileJpt.click(); });
    fileJpt.addEventListener('change', async () => {
      const file = fileJpt.files?.[0];
      if (!file) return;
      const xml = await file.text();
      const method = TilePathMethod.deserializeXml(xml);
      if (method) {
        TilePathMethod.current = method;
        (document.getElementById('path-method') as HTMLSelectElement).value = method.name;
        this.renderPathControls();
        this.drawPathPreview();
      }
    });
    document.getElementById('btn-path-export')!.addEventListener('click', () => {
      const xml = TilePathMethod.current.serializeXml();
      const blob = new Blob([xml], { type: 'application/xml' });
      this.triggerDownload(blob, `${TilePathMethod.current.name}.jpt`);
    });

    // Colors modal
    document.getElementById('btn-colors')!.addEventListener('click', () => this.openColorsModal());
  }

  private getViewMatrixTuple(): ViewMatrixTuple {
    const m = this.viewMatrix;
    return [m.m11, m.m12, m.m21, m.m22, m.dx, m.dy];
  }

  private applyViewMatrixTuple(tuple: ViewMatrixTuple): void {
    this.viewMatrix = new Matrix2D(tuple[0], tuple[1], tuple[2], tuple[3], tuple[4], tuple[5]);
  }

  private async createAndStorePuzzle(req: CreatePuzzleRequest): Promise<void> {
    await this.flushAutoSave();

    const canvasImg = resizeImageIfTooBig(req.imgElement, this.maxTextureSize);
    const jgwName = `${sanitizeFileName(req.title, 'puzzle')}.jgw`;
    const jigsaw = Jigsaw.createNew(
      req.storedImage.fileName,
      canvasImg,
      req.nx,
      req.ny,
      req.moveToGrid,
      req.rotate,
      true
    );
    jigsaw.filename = jgwName;

    const now = Date.now();
    const puzzleId = generateId();
    const totalTiles = jigsaw.nx * jigsaw.ny;
    const groupsLeft = jigsaw.getTileGroupsLeft();
    const meta: StoredPuzzleMeta = {
      id: puzzleId,
      title: req.title,
      jgwFileName: jgwName,
      imageId: req.storedImage.id,
      nx: jigsaw.nx,
      ny: jigsaw.ny,
      totalTiles,
      groupsLeft,
      progress: calculateProgress(totalTiles, groupsLeft),
      createdAt: now,
      updatedAt: now,
      folderLinked: false,
      attribution: req.storedImage.attribution,
    };

    this.currentPuzzleId = puzzleId;
    this.currentPuzzleMeta = meta;
    this.currentStoredImage = req.storedImage;
    this.setJigsaw(jigsaw);

    const bytes = jigsaw.serialize();
    const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    await this.repo.savePuzzle(meta, {
      puzzleId,
      jgwBytes: bufferCopy,
      viewMatrix: this.getViewMatrixTuple(),
    });
    await this.repo.setLastOpenedPuzzleId(puzzleId);
    this.isDirty = false;
    this.setSaveStatus('saved');
  }

  private async openStoredPuzzle(puzzleId: string, alertOnFail = true): Promise<boolean> {
    await this.flushAutoSave();
    const loaded = await this.repo.loadPuzzle(puzzleId);
    if (!loaded) {
      if (alertOnFail) alert('Puzzle konnte nicht aus der Bibliothek geladen werden.');
      return false;
    }

    try {
      const img = await blobToImage(loaded.image.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);
      const { jigsaw } = Jigsaw.deserialize(loaded.meta.jgwFileName, loaded.state.jgwBytes, canvasImg);

      this.currentPuzzleId = loaded.meta.id;
      this.currentPuzzleMeta = loaded.meta;
      this.currentStoredImage = loaded.image;
      this.setJigsaw(jigsaw, loaded.state.viewMatrix);

      await this.repo.setLastOpenedPuzzleId(loaded.meta.id);
      this.isDirty = false;
      this.setSaveStatus('saved');
      return true;
    } catch (err) {
      if (alertOnFail) alert('Fehler beim Öffnen des Puzzles: ' + (err as Error).message);
      return false;
    }
  }

  private async openFolderEntry(entry: PuzzleFolderEntry, dir: ExtendedDirectoryHandle): Promise<void> {
    this.puzzleDirHandle = dir;
    this.libraryModal.setDirectoryHandle(dir);
    const jgwFile = await entry.jgwHandle.getFile();
    if (entry.imageHandle) {
      const imgFile = await entry.imageHandle.getFile();
      await this.importJgwWithImage(jgwFile, imgFile, true);
    } else {
      await this.importJgwFile(jgwFile, true);
    }
  }

  private async importFiles(files: FileList | File[]): Promise<void> {
    const list = Array.from(files);
    if (list.length === 0) return;

    // Pair .jgw + image if dropped/selected together
    const jgwFile = list.find((f) => /\.jgw$/i.test(f.name));
    const jgwzFile = list.find((f) => /\.jgwz$/i.test(f.name));
    const imageFile = list.find((f) => f.type.startsWith('image/'));

    if (jgwzFile) {
      await this.importJgwzFile(jgwzFile);
      return;
    }
    if (jgwFile && imageFile) {
      await this.importJgwWithImage(jgwFile, imageFile, false);
      return;
    }
    if (jgwFile) {
      await this.importJgwFile(jgwFile, false);
      return;
    }
    if (imageFile) {
      await this.newPuzzleModal.openWithBlob(imageFile, imageFile.name, {
        provider: 'local',
        title: imageFile.name.replace(/\.[^.]+$/, ''),
      });
    }
  }

  private async importJgwzFile(file: File): Promise<void> {
    await this.flushAutoSave();
    try {
      const buffer = await file.arrayBuffer();
      const { manifest, jgwBytes, imageBlob } = await importPuzzleBundle(buffer);
      const prepared = await prepareImageForStorage(
        imageBlob,
        manifest.imageFileName || `${sanitizeFileName(manifest.title)}.jpg`,
        this.maxTextureSize,
        manifest.attribution
      );
      const storedImage = await this.repo.saveImage(prepared);
      const img = await blobToImage(storedImage.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);
      const jgwName = manifest.jgwFileName || `${sanitizeFileName(manifest.title)}.jgw`;
      const { jigsaw } = Jigsaw.deserialize(jgwName, jgwBytes, canvasImg);

      const now = Date.now();
      const puzzleId = generateId();
      const totalTiles = jigsaw.nx * jigsaw.ny;
      const groupsLeft = jigsaw.getTileGroupsLeft();
      const meta: StoredPuzzleMeta = {
        id: puzzleId,
        title: manifest.title || jgwName.replace(/\.jgw$/i, ''),
        jgwFileName: jgwName,
        imageId: storedImage.id,
        nx: jigsaw.nx,
        ny: jigsaw.ny,
        totalTiles,
        groupsLeft,
        progress: calculateProgress(totalTiles, groupsLeft),
        createdAt: manifest.createdAt || now,
        updatedAt: now,
        folderLinked: false,
        attribution: manifest.attribution ?? storedImage.attribution,
      };

      this.currentPuzzleId = puzzleId;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = storedImage;
      this.setJigsaw(jigsaw, manifest.viewMatrix);

      await this.repo.savePuzzle(meta, {
        puzzleId,
        jgwBytes,
        viewMatrix: manifest.viewMatrix ?? this.getViewMatrixTuple(),
      });
      await this.repo.setLastOpenedPuzzleId(puzzleId);
      this.isDirty = false;
      this.setSaveStatus('saved');
    } catch (err) {
      alert('Fehler beim Importieren der .jgwz-Datei: ' + (err as Error).message);
    }
  }

  private async importJgwFile(jgwFile: File, folderLinked: boolean): Promise<void> {
    const buffer = await jgwFile.arrayBuffer();
    const expectedPicture = Jigsaw.peekPictureName(buffer);

    // 1. Try finding matching image in IndexedDB library
    const storedByPicture = expectedPicture
      ? await this.repo.findImageByFileName(expectedPicture)
      : null;
    const storedByJgw = storedByPicture ?? (await this.repo.findImageByFileName(jgwFile.name));
    if (storedByJgw) {
      await this.importJgwWithStoredImage(jgwFile.name, buffer, storedByJgw, folderLinked);
      return;
    }

    // 2. Try finding matching image in connected local puzzle folder
    let dir = this.puzzleDirHandle ?? this.libraryModal.getDirectoryHandle();
    if (!dir && isDirectoryPickerSupported()) {
      const saved = await loadSavedDirectoryHandle();
      if (saved && (await ensureDirectoryPermission(saved, 'read', false))) {
        dir = saved;
        this.puzzleDirHandle = saved;
        this.libraryModal.setDirectoryHandle(saved);
      }
    }
    if (dir) {
      const matchedImg =
        (await findMatchingImageInDirectory(dir, jgwFile.name)) ??
        (expectedPicture ? await findMatchingImageInDirectory(dir, expectedPicture) : null);
      if (matchedImg) {
        await this.importJgwWithImage(jgwFile, matchedImg, folderLinked);
        return;
      }
    }

    // 3. Fallback: ask user for the corresponding image file
    const imgInput = document.createElement('input');
    imgInput.type = 'file';
    imgInput.accept = 'image/*';
    imgInput.onchange = () => {
      const imgFile = imgInput.files?.[0];
      if (!imgFile) return;
      void this.importJgwWithImage(jgwFile, imgFile, folderLinked);
    };
    const hint = expectedPicture ? ` (${expectedPicture})` : '';
    alert(`Bitte wähle jetzt das zugehörige Puzzle-Bild${hint} aus. Danach wird es dauerhaft in der Bibliothek gespeichert.`);
    imgInput.click();
  }

  private async importJgwWithImage(jgwFile: File, imgFile: File, folderLinked: boolean): Promise<void> {
    try {
      const buffer = await jgwFile.arrayBuffer();
      const prepared = await prepareImageForStorage(imgFile, imgFile.name, this.maxTextureSize, {
        provider: 'local',
        title: imgFile.name.replace(/\.[^.]+$/, ''),
      });
      const storedImage = await this.repo.saveImage(prepared);
      await this.importJgwWithStoredImage(jgwFile.name, buffer, storedImage, folderLinked);
    } catch (err) {
      alert('Fehler beim Importieren der .jgw-Datei: ' + (err as Error).message);
    }
  }

  private async importJgwWithStoredImage(
    jgwFileName: string,
    buffer: ArrayBuffer,
    storedImage: StoredImage,
    folderLinked: boolean
  ): Promise<void> {
    await this.flushAutoSave();
    try {
      const img = await blobToImage(storedImage.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);
      const { jigsaw } = Jigsaw.deserialize(jgwFileName, buffer, canvasImg);

      const now = Date.now();
      const puzzleId = generateId();
      const totalTiles = jigsaw.nx * jigsaw.ny;
      const groupsLeft = jigsaw.getTileGroupsLeft();
      const meta: StoredPuzzleMeta = {
        id: puzzleId,
        title: jgwFileName.replace(/\.jgw$/i, ''),
        jgwFileName,
        imageId: storedImage.id,
        nx: jigsaw.nx,
        ny: jigsaw.ny,
        totalTiles,
        groupsLeft,
        progress: calculateProgress(totalTiles, groupsLeft),
        createdAt: now,
        updatedAt: now,
        folderLinked,
        attribution: storedImage.attribution,
      };

      this.currentPuzzleId = puzzleId;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = storedImage;
      this.setJigsaw(jigsaw);

      await this.repo.savePuzzle(meta, {
        puzzleId,
        jgwBytes: buffer,
        viewMatrix: this.getViewMatrixTuple(),
      });
      await this.repo.setLastOpenedPuzzleId(puzzleId);
      this.isDirty = false;
      this.setSaveStatus('saved');
    } catch (err) {
      alert('Fehler beim Laden der .jgw-Datei: ' + (err as Error).message);
    }
  }

  // --- Auto-Save & Manual Save ---
  private clearAutoSaveTimers(): void {
    window.clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = undefined;
    window.clearInterval(this.autoSaveCountdownInterval);
    this.autoSaveCountdownInterval = undefined;
    this.autoSaveDueAt = 0;
  }

  private scheduleAutoSave(): void {
    if (this.autoSaveTimer !== undefined) return;
    this.autoSaveDueAt = Date.now() + JigsawApp.AUTO_SAVE_INTERVAL_MS;
    this.autoSaveTimer = window.setTimeout(() => {
      this.clearAutoSaveTimers();
      void this.flushAutoSave();
    }, JigsawApp.AUTO_SAVE_INTERVAL_MS);

    this.updateDirtyCountdown();
    this.autoSaveCountdownInterval = window.setInterval(() => {
      this.updateDirtyCountdown();
    }, 1000);
  }

  private updateDirtyCountdown(): void {
    if (!this.isDirty || this.isSaving) return;
    const remainingSec = Math.max(1, Math.ceil((this.autoSaveDueAt - Date.now()) / 1000));
    this.setSaveStatus('dirty', `Speichert in ${remainingSec}s`);
  }

  private markDirty(immediate = false): void {
    if (!this.jigsaw || !this.currentPuzzleId) return;
    this.isDirty = true;

    if (immediate || this.jigsaw.getTileGroupsLeft() <= 1) {
      void this.flushAutoSave();
      return;
    }

    // Throttle-style periodic auto-save: save 30s after the first unsaved change
    this.scheduleAutoSave();
  }

  private buildCurrentSnapshot(): { meta: StoredPuzzleMeta; state: { puzzleId: string; jgwBytes: ArrayBuffer; viewMatrix: ViewMatrixTuple } } | null {
    if (!this.jigsaw || !this.currentPuzzleId || !this.currentPuzzleMeta) return null;
    const bytes = this.jigsaw.serialize();
    const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const groupsLeft = this.jigsaw.getTileGroupsLeft();
    const updatedMeta: StoredPuzzleMeta = {
      ...this.currentPuzzleMeta,
      groupsLeft,
      progress: calculateProgress(this.currentPuzzleMeta.totalTiles, groupsLeft),
      updatedAt: Date.now(),
    };
    return {
      meta: updatedMeta,
      state: {
        puzzleId: this.currentPuzzleId,
        jgwBytes: bufferCopy,
        viewMatrix: this.getViewMatrixTuple(),
      },
    };
  }

  private async flushAutoSave(): Promise<void> {
    this.clearAutoSaveTimers();
    if (!this.isDirty || this.isSaving || !this.jigsaw || !this.currentPuzzleId) return;

    this.isSaving = true;
    this.isDirty = false;
    this.setSaveStatus('saving');
    try {
      const snap = this.buildCurrentSnapshot();
      if (snap) {
        await this.repo.savePuzzle(snap.meta, snap.state);
        this.currentPuzzleMeta = snap.meta;
      } else {
        const bytes = this.jigsaw.serialize();
        const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const updated = await this.repo.updatePuzzleState(
          this.currentPuzzleId,
          bufferCopy,
          this.jigsaw.getTileGroupsLeft(),
          this.getViewMatrixTuple()
        );
        if (updated) this.currentPuzzleMeta = updated;
      }

      if (this.isDirty) {
        this.scheduleAutoSave();
      } else {
        this.setSaveStatus('saved');
      }
    } catch {
      this.isDirty = true;
      this.scheduleAutoSave();
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Synchronously starts the IndexedDB write on tab switch / page close without awaiting microtasks,
   * maximizing reliability when the browser closes the tab or window.
   */
  private flushAutoSaveSync(): void {
    this.clearAutoSaveTimers();
    if (!this.isDirty || !this.jigsaw || !this.currentPuzzleId) return;

    const snap = this.buildCurrentSnapshot();
    if (snap && this.repo.savePuzzleSnapshotSync(snap.meta, snap.state)) {
      this.currentPuzzleMeta = snap.meta;
      this.isDirty = false;
      this.setSaveStatus('saved');
      return;
    }
    void this.flushAutoSave();
  }

  private async saveCurrentPuzzleManual(): Promise<void> {
    if (!this.jigsaw) return;
    this.isDirty = true;
    await this.flushAutoSave();

    const dir = this.puzzleDirHandle ?? this.libraryModal.getDirectoryHandle();
    if (this.currentPuzzleMeta?.folderLinked && dir) {
      const bytes = this.jigsaw.serialize();
      await writeFileToDirectory(dir, this.jigsaw.filename, bytes);
    }
  }

  private setSaveStatus(state: 'hidden' | 'dirty' | 'saving' | 'saved', customText?: string): void {
    window.clearTimeout(this.saveFeedbackTimer);
    if (state === 'hidden') {
      this.saveStatusEl.classList.add('hidden');
      this.saveStatusEl.title = '';
      return;
    }
    this.saveStatusEl.classList.remove('hidden', 'dirty', 'saving');
    if (state === 'dirty') {
      this.saveStatusEl.textContent = customText ?? 'Speichert bald…';
      this.saveStatusEl.title = 'Wird automatisch gespeichert – klicken zum sofortigen Speichern (Strg+S)';
      this.saveStatusEl.classList.add('dirty');
    } else if (state === 'saving') {
      this.saveStatusEl.textContent = customText ?? 'Speichert…';
      this.saveStatusEl.title = '';
      this.saveStatusEl.classList.add('saving');
    } else {
      this.saveStatusEl.textContent = customText ?? '✓ Gespeichert';
      this.saveStatusEl.title = 'Spielstand ist lokal im Browser gespeichert';
      if (customText) {
        this.saveFeedbackTimer = window.setTimeout(() => {
          if (!this.isDirty && this.jigsaw) {
            this.saveStatusEl.textContent = '✓ Gespeichert';
          }
        }, 2000);
      }
    }
  }

  // --- Export ---
  private openExportModal(): void {
    if (!this.jigsaw || !this.currentPuzzleMeta) return;
    const total = this.jigsaw.nx * this.jigsaw.ny;
    const pct = Math.round(calculateProgress(total, this.jigsaw.getTileGroupsLeft()) * 100);
    document.getElementById('export-puzzle-info')!.textContent =
      `${this.currentPuzzleMeta.title} · ${this.jigsaw.nx}×${this.jigsaw.ny} (${total} Teile) · ${pct}% fertig`;

    const attrEl = document.getElementById('export-attribution-info')!;
    const attr = this.currentPuzzleMeta.attribution ?? this.currentStoredImage?.attribution;
    if (attr && attr.provider !== 'local') {
      attrEl.classList.remove('hidden');
      attrEl.innerHTML = '';
      const span = document.createElement('span');
      span.textContent = [attr.author ? `Autor: ${attr.author}` : '', attr.license ? `Lizenz: ${attr.license}` : '']
        .filter(Boolean)
        .join(' · ');
      attrEl.appendChild(span);
      if (attr.sourceUrl) {
        const a = document.createElement('a');
        a.href = attr.sourceUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = 'Quelle ↗';
        attrEl.appendChild(a);
      }
    } else {
      attrEl.classList.add('hidden');
    }

    const dir = this.puzzleDirHandle ?? this.libraryModal.getDirectoryHandle();
    document.getElementById('btn-export-folder')!.classList.toggle('hidden', !dir);
    document.getElementById('modal-export')!.classList.remove('hidden');
  }

  private async exportCurrentPuzzleBundle(): Promise<void> {
    if (!this.jigsaw || !this.currentPuzzleMeta || !this.currentStoredImage) return;
    await this.flushAutoSave();
    const bytes = this.jigsaw.serialize();
    const { bytes: zipBytes, downloadName } = await exportPuzzleBundle(
      this.currentPuzzleMeta,
      bytes,
      this.currentStoredImage.blob,
      this.currentStoredImage.fileName,
      this.getViewMatrixTuple()
    );
    this.triggerDownload(new Blob([zipBytes as BufferSource], { type: 'application/zip' }), downloadName);
  }

  private downloadCurrentJgw(): void {
    if (!this.jigsaw) return;
    const bytes = this.jigsaw.serialize();
    this.triggerDownload(new Blob([bytes as BufferSource], { type: 'application/octet-stream' }), this.jigsaw.filename);
  }

  private async writeCurrentToConnectedFolder(): Promise<void> {
    if (!this.jigsaw) return;
    const dir = this.puzzleDirHandle ?? this.libraryModal.getDirectoryHandle();
    if (!dir) return;
    const bytes = this.jigsaw.serialize();
    const ok = await writeFileToDirectory(dir, this.jigsaw.filename, bytes);
    if (ok) {
      this.setSaveStatus('saved', '✓ In Ordner gespeichert');
    } else {
      alert('Schreibzugriff auf den Ordner wurde verweigert.');
    }
  }

  private async exportStoredPuzzleBundle(puzzleId: string): Promise<void> {
    if (puzzleId === this.currentPuzzleId) {
      await this.exportCurrentPuzzleBundle();
      return;
    }
    const loaded = await this.repo.loadPuzzle(puzzleId);
    if (!loaded) return;
    const { bytes: zipBytes, downloadName } = await exportPuzzleBundle(
      loaded.meta,
      new Uint8Array(loaded.state.jgwBytes),
      loaded.image.blob,
      loaded.image.fileName,
      loaded.state.viewMatrix
    );
    this.triggerDownload(new Blob([zipBytes as BufferSource], { type: 'application/zip' }), downloadName);
  }

  private async exportStoredPuzzleJgw(puzzleId: string): Promise<void> {
    if (puzzleId === this.currentPuzzleId) {
      this.downloadCurrentJgw();
      return;
    }
    const loaded = await this.repo.loadPuzzle(puzzleId);
    if (!loaded) return;
    this.triggerDownload(
      new Blob([loaded.state.jgwBytes], { type: 'application/octet-stream' }),
      loaded.meta.jgwFileName
    );
  }

  private triggerDownload(blob: Blob, fileName: string): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private async handleLibraryPuzzleChanged(puzzleId: string): Promise<void> {
    if (puzzleId === this.currentPuzzleId) {
      const stillExists = await this.repo.loadPuzzle(puzzleId);
      if (!stillExists) {
        if (this.jigsaw) {
          this.jigsaw.dispose();
          this.jigsaw = null;
        }
        this.currentPuzzleId = null;
        this.currentPuzzleMeta = null;
        this.currentStoredImage = null;
        this.clearAutoSaveTimers();
        this.isDirty = false;
        this.setSaveStatus('hidden');
        this.updateToolbarEnabled(false);
        this.updateStatus();
        this.emptyState.classList.remove('hidden');
        this.draw();
      } else {
        this.currentPuzzleMeta = stillExists.meta;
        this.updateStatus();
      }
    }
    if (!this.jigsaw) {
      await this.refreshEmptyRecentList();
    }
  }

  private async refreshEmptyRecentList(): Promise<void> {
    for (const url of this.recentThumbUrls) URL.revokeObjectURL(url);
    this.recentThumbUrls = [];

    const wrap = document.getElementById('empty-recent-wrap')!;
    const listEl = document.getElementById('empty-recent-list')!;
    listEl.innerHTML = '';

    try {
      const puzzles = await this.repo.listPuzzles();
      if (puzzles.length === 0) {
        wrap.classList.add('hidden');
        return;
      }

      wrap.classList.remove('hidden');
      for (const item of puzzles.slice(0, 3)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'recent-chip';

        if (item.thumbnailBlob) {
          const url = URL.createObjectURL(item.thumbnailBlob);
          this.recentThumbUrls.push(url);
          const img = document.createElement('img');
          img.src = url;
          img.alt = item.title;
          chip.appendChild(img);
        }

        const info = document.createElement('div');
        info.className = 'recent-chip-info';
        const title = document.createElement('div');
        title.className = 'recent-chip-title';
        title.textContent = item.title;
        const pct = Math.round(item.progress * 100);
        const meta = document.createElement('div');
        meta.className = 'recent-chip-meta';
        meta.textContent = `${item.totalTiles} Teile · ${item.groupsLeft <= 1 ? 'Fertig ✓' : `${pct}%`}`;
        info.append(title, meta);

        chip.appendChild(info);
        chip.addEventListener('click', () => void this.openStoredPuzzle(item.id));
        listEl.appendChild(chip);
      }
    } catch {
      wrap.classList.add('hidden');
    }
  }

  private setJigsaw(jigsaw: Jigsaw, savedViewMatrix?: ViewMatrixTuple): void {
    if (this.jigsaw) this.jigsaw.dispose();
    this.jigsaw = jigsaw;
    this.jigsaw.onTileGroupsLeftChanged = () => {
      this.updateStatus();
      this.markDirty();
    };
    this.emptyState.classList.add('hidden');
    this.updateToolbarEnabled(true);
    this.updateStatus();
    if (savedViewMatrix) {
      this.applyViewMatrixTuple(savedViewMatrix);
    } else {
      this.viewAll();
    }
    this.invalidateSceneCache();
    this.draw();
  }

  private updateToolbarEnabled(enabled: boolean): void {
    for (const id of ['btn-export', 'btn-view-all', 'btn-view-loose', 'btn-view-1to1', 'btn-hint', 'btn-edges', 'btn-unrotate']) {
      (document.getElementById(id) as HTMLButtonElement).disabled = !enabled;
    }
  }

  private updateStatus(): void {
    if (!this.jigsaw) {
      this.statusText.textContent = 'Kein Puzzle geladen';
      return;
    }
    const name = this.currentPuzzleMeta?.title || this.jigsaw.filename.replace(/\.jgw$/i, '');
    const total = this.jigsaw.nx * this.jigsaw.ny;
    const left = this.jigsaw.getTileGroupsLeft();
    this.statusText.textContent = `${name} • ${this.jigsaw.nx}×${this.jigsaw.ny}=${total} (${left} Gruppen)`;
  }

  private adjustBoxButtons(): void {
    if (!this.jigsaw) {
      if (this.lastBoxButtonsKey !== '') {
        this.boxButtonsContainer.innerHTML = '';
        this.lastBoxButtonsKey = '';
      }
      return;
    }
    const counts = this.jigsaw.getBoxCounts();
    let key = '';
    for (let i = 0; i < 9; i++) {
      if (counts[i] <= 0) continue;
      const c = this.jigsaw.getBoxColor(i + 1);
      key += `${i + 1}:${counts[i]}:${c.r},${c.g},${c.b};`;
    }
    if (key === this.lastBoxButtonsKey) return;
    this.lastBoxButtonsKey = key;

    this.boxButtonsContainer.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      if (counts[i] <= 0) continue;
      const boxId = i + 1;
      const c = this.jigsaw.getBoxColor(boxId);
      const btn = document.createElement('button');
      btn.className = 'box-btn';
      btn.textContent = String(boxId);
      btn.title = `Box ${boxId} (${counts[i]} Gruppen)`;
      btn.style.borderColor = `rgb(${c.r}, ${c.g}, ${c.b})`;
      btn.style.color = `rgb(${c.r}, ${c.g}, ${c.b})`;
      btn.style.background = `rgba(${c.r}, ${c.g}, ${c.b}, 0.2)`;
      btn.addEventListener('click', () => {
        this.viewBox(boxId);
        this.draw();
      });
      this.boxButtonsContainer.appendChild(btn);
    }
  }

  private initEvents(): void {
    // Observe the canvas itself: layout changes without a window resize
    // (e.g. toolbar height change when box buttons appear) alter its size.
    const onResize = () => {
      this.resizeCanvas();
      this.drawNow();
    };
    window.addEventListener('resize', onResize);
    new ResizeObserver(() => {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width !== this.canvasCssWidth || rect.height !== this.canvasCssHeight) onResize();
    }).observe(this.canvas);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', (e) => this.onMouseUp(e));
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.onKeyDown(e));

    // Auto-save flush synchronously started on tab switch or page close
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.flushAutoSaveSync();
      }
    });
    window.addEventListener('pagehide', () => {
      this.flushAutoSaveSync();
    });

    // Global Drag & Drop for images, .jgwz and .jgw files
    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      this.dragCounter++;
      this.dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      this.dragCounter = Math.max(0, this.dragCounter - 1);
      if (this.dragCounter === 0) this.dropOverlay.classList.add('hidden');
    });
    window.addEventListener('drop', (e) => {
      this.dragCounter = 0;
      this.dropOverlay.classList.add('hidden');
      // If dropped directly inside the New Puzzle dropzone, let its own handler take it
      if ((e.target as HTMLElement | null)?.closest('#new-dropzone')) return;
      if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      void this.importFiles(e.dataTransfer.files);
    });

    // Clipboard paste (Ctrl+V) for images
    window.addEventListener('paste', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            const ext = blob.type.includes('png') ? 'png' : 'jpg';
            const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
            void this.newPuzzleModal.openWithBlob(blob, `Zwischenablage-${stamp}.${ext}`, {
              provider: 'local',
              title: `Zwischenablage ${stamp}`,
            });
            return;
          }
        }
      }
    });
  }

  private resizeCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.canvasCssWidth = rect.width;
    this.canvasCssHeight = rect.height;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.invalidateSceneCache();
  }

  private getDevicePos(e: MouseEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private deviceToWorld(p: Point): Point {
    const inv = this.viewMatrix.clone();
    inv.invert();
    return inv.transformPoint(p);
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.jigsaw) return;
    this.invalidateSceneCache();
    const posDev = this.getDevicePos(e);
    const posWorld = this.deviceToWorld(posDev);

    if (e.button === 0) {
      this.leftDown = true;
      this.jigsaw.unselectBox();
      if (e.shiftKey) {
        this.jigsaw.toggleSelectionIfHit(posWorld);
      } else {
        this.jigsaw.select(posWorld);
        if (!this.jigsaw.selected) {
          this.jigsaw.unselectAll();
          this.jigsaw.selectBox(posWorld);
        }
      }
      this.selectStart = { ...posDev };
      this.selectEnd = { ...posDev };
    } else if (e.button === 2) {
      this.rightDown = true;
    } else if (e.button === 1) {
      e.preventDefault();
      this.middleDown = true;
      this.jigsaw.unselectBox();
      this.jigsaw.toggleSelectionIfHit(posWorld);
      this.selectStart = { ...posDev };
      this.selectEnd = { ...posDev };
    }

    this.lastPosDevice = posDev;
    this.draw();
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.jigsaw) return;
    const posDev = this.getDevicePos(e);
    const inv = this.viewMatrix.clone();
    inv.invert();
    this.mousePosWorld = inv.transformPoint(posDev);
    const lastWorld = inv.transformPoint(this.lastPosDevice);

    const selected = this.jigsaw.selected;

    if (this.rightDown) {
      this.moveAll(posDev.x - this.lastPosDevice.x, posDev.y - this.lastPosDevice.y, e.ctrlKey);
      if (selected) {
        const dx = this.mousePosWorld.x - lastWorld.x;
        const dy = this.mousePosWorld.y - lastWorld.y;
        if (selected.isSelected) this.jigsaw.moveSelectedTileGroups(dx, dy);
        else this.jigsaw.moveSelectedTileGroup(dx, dy);
      }
      this.lastPosDevice = posDev;
      this.draw();
      return;
    }

    if (!selected || e.ctrlKey) {
      this.tdx = 0;
      this.tdy = 0;
      this.stopAutoScroll();
      if (this.leftDown || this.middleDown) {
        if (e.shiftKey || this.middleDown) {
          this.selectEnd = posDev;
        } else {
          if (!this.jigsaw.selectedBox || e.ctrlKey) {
            this.moveAll(posDev.x - this.lastPosDevice.x, posDev.y - this.lastPosDevice.y, e.ctrlKey);
          } else {
            this.jigsaw.selectedBox.move(this.mousePosWorld.x - lastWorld.x, this.mousePosWorld.y - lastWorld.y);
          }
        }
        this.draw();
      }
      this.lastPosDevice = posDev;
      return;
    }

    // Edge auto-scroll
    const margin = 15;
    if (posDev.x < margin) this.tdx = Math.min(margin, margin - posDev.x);
    else if (posDev.x > this.canvasCssWidth - margin) this.tdx = Math.max(-margin, this.canvasCssWidth - margin - posDev.x);
    else this.tdx = 0;

    if (posDev.y < margin) this.tdy = Math.min(margin, margin - posDev.y);
    else if (posDev.y > this.canvasCssHeight - margin) this.tdy = Math.max(-margin, this.canvasCssHeight - margin - posDev.y);
    else this.tdy = 0;
    this.updateAutoScroll();

    const dx = this.mousePosWorld.x - lastWorld.x;
    const dy = this.mousePosWorld.y - lastWorld.y;
    if (selected.isSelected) this.jigsaw.moveSelectedTileGroups(dx, dy);
    else this.jigsaw.moveSelectedTileGroup(dx, dy);

    this.lastPosDevice = posDev;
    this.draw();
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 2) {
      this.rightDown = false;
      return;
    }
    this.tdx = 0;
    this.tdy = 0;
    this.stopAutoScroll();
    this.invalidateSceneCache();
    if (!this.jigsaw) return;

    const eps = 1e-6;
    if (Math.abs(this.selectStart.x - this.selectEnd.x) > eps && Math.abs(this.selectStart.y - this.selectEnd.y) > eps) {
      const p1 = this.deviceToWorld(this.selectStart);
      const p2 = this.deviceToWorld(this.selectEnd);
      this.jigsaw.toggleSelectionIfEnclosed(
        Math.min(p1.x, p2.x),
        Math.min(p1.y, p2.y),
        Math.max(p1.x, p2.x),
        Math.max(p1.y, p2.y)
      );
    }
    const posDev = this.getDevicePos(e);
    this.selectStart = posDev;
    this.selectEnd = posDev;

    this.leftDown = false;
    this.middleDown = false;

    const hadActiveEdit = Boolean(this.jigsaw.selected || this.jigsaw.selectedBox);
    if (this.jigsaw.selected) {
      this.jigsaw.checkMatch();
      this.jigsaw.unselectTile();
    }
    if (hadActiveEdit) {
      this.markDirty();
    }
    this.draw();
  }

  private onWheel(e: WheelEvent): void {
    if (!this.jigsaw) return;
    e.preventDefault();

    const posDev = this.getDevicePos(e);
    const posWorld = this.deviceToWorld(posDev);

    let selected = null;
    if (!e.ctrlKey) {
      if (this.jigsaw.selected) {
        selected = this.jigsaw.selected;
      } else {
        const hitTile = this.jigsaw.hit(posWorld);
        if (hitTile) selected = hitTile.tileGroup;
      }
    }

    // Normalize wheel delta (browser deltaY is positive when scrolling down, opposite of WinForms e.Delta)
    const delta = -Math.sign(e.deltaY) * 120;

    if (!selected) {
      const b = e.altKey ? 0.9999 : 0.9995;
      const scale = delta < 0 ? 1 / Math.pow(b, delta) : Math.pow(b, -delta);
      this.viewMatrix.translate(posWorld.x, posWorld.y);
      this.viewMatrix.scale(scale, scale);
      this.viewMatrix.translate(-posWorld.x, -posWorld.y);
      this.draw();
      return;
    }

    selected.rotate(posWorld.x, posWorld.y, (delta / -120) * (360 / 32));
    this.markDirty();
    this.draw();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (this.jigsaw) {
        e.preventDefault();
        void this.saveCurrentPuzzleManual();
      }
      return;
    }

    if (e.key === 'Escape') {
      this.newPuzzleModal.close();
      this.libraryModal.close();
      document.getElementById('modal-export')?.classList.add('hidden');
      document.getElementById('modal-path')?.classList.add('hidden');
      document.getElementById('modal-colors')?.classList.add('hidden');
      return;
    }

    if (!this.jigsaw) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key >= '0' && e.key <= '9') {
      const box = parseInt(e.key, 10);
      this.jigsaw.moveToBoxAt(this.mousePosWorld, box);
      this.invalidateSceneCache();
      this.markDirty();
      this.draw();
    }
  }

  private moveAll(tdx: number, tdy: number, ctrlKey: boolean): void {
    this.viewMatrix.translate(tdx, tdy, 'append');
    const mtdx = tdx / this.viewMatrix.m11;
    const mtdy = tdy / this.viewMatrix.m22;
    if (this.jigsaw?.selected && !ctrlKey) {
      if (this.jigsaw.selected.isSelected) this.jigsaw.moveSelectedTileGroups(-mtdx, -mtdy);
      else this.jigsaw.moveSelectedTileGroup(-mtdx, -mtdy);
    }
  }

  private updateAutoScroll(): void {
    const active = Math.abs(this.tdx) >= 1e-6 || Math.abs(this.tdy) >= 1e-6;
    if (active && this.autoScrollRafId === null) {
      this.autoScrollLastTime = performance.now();
      this.autoScrollRafId = window.requestAnimationFrame((now) => this.onAutoScrollFrame(now));
    } else if (!active) {
      this.stopAutoScroll();
    }
  }

  private stopAutoScroll(): void {
    if (this.autoScrollRafId !== null) {
      window.cancelAnimationFrame(this.autoScrollRafId);
      this.autoScrollRafId = null;
    }
  }

  private onAutoScrollFrame(now: number): void {
    this.autoScrollRafId = null;
    if (!this.jigsaw?.selected || (Math.abs(this.tdx) < 1e-6 && Math.abs(this.tdy) < 1e-6)) {
      return;
    }
    const dt = Math.min(now - this.autoScrollLastTime, 100);
    this.autoScrollLastTime = now;
    if (dt > 0) {
      // Scale speed relative to the original 50ms timer step
      const scale = dt / 50;
      this.moveAll(this.tdx * scale, this.tdy * scale, false);
      this.drawNow();
    }
    this.autoScrollRafId = window.requestAnimationFrame((t) => this.onAutoScrollFrame(t));
  }

  private viewAll(): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBounds());
  }

  private viewTileGroups(): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBoundsTileGroups());
  }

  private viewBox(boxId: number): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBoundsBox(boxId));
  }

  private view1To1(): void {
    const scaleX = 1 / this.viewMatrix.m11;
    const scaleY = 1 / this.viewMatrix.m22;
    const rect = this.canvas.getBoundingClientRect();
    const centerWorld = this.deviceToWorld({ x: rect.width / 2, y: rect.height / 2 });
    this.viewMatrix.translate(centerWorld.x, centerWorld.y);
    this.viewMatrix.scale(scaleX, scaleY);
    this.viewMatrix.translate(-centerWorld.x, -centerWorld.y);
  }

  private viewTransform(bounds: Bounds | null): void {
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
    const margin = 20;
    const rect = this.canvas.getBoundingClientRect();
    const sx = (rect.width - 2 * margin) / bounds.width;
    const sy = (rect.height - 2 * margin) / bounds.height;
    const s = Math.min(sx, sy);
    const offsetX = (rect.width - bounds.width * s) / 2;
    const offsetY = (rect.height - bounds.height * s) / 2;

    this.viewMatrix.reset();
    this.viewMatrix.translate(offsetX, offsetY);
    this.viewMatrix.scale(s, s);
    this.viewMatrix.translate(-bounds.xMin, -bounds.yMin);
  }

  private invalidateSceneCache(): void {
    this.cacheValid = false;
  }

  private disposeSceneCache(): void {
    const gl = this.gl;
    if (this.cacheMsaaFbo) gl.deleteFramebuffer(this.cacheMsaaFbo);
    if (this.cacheMsaaColorRb) gl.deleteRenderbuffer(this.cacheMsaaColorRb);
    if (this.cacheMsaaDepthRb) gl.deleteRenderbuffer(this.cacheMsaaDepthRb);
    if (this.cacheResolveFbo) gl.deleteFramebuffer(this.cacheResolveFbo);
    if (this.cacheResolveColorTex) gl.deleteTexture(this.cacheResolveColorTex);
    if (this.cacheResolveDepthRb) gl.deleteRenderbuffer(this.cacheResolveDepthRb);
    this.cacheMsaaFbo = null;
    this.cacheMsaaColorRb = null;
    this.cacheMsaaDepthRb = null;
    this.cacheResolveFbo = null;
    this.cacheResolveColorTex = null;
    this.cacheResolveDepthRb = null;
    this.cacheWidth = 0;
    this.cacheHeight = 0;
    this.invalidateSceneCache();
  }

  private ensureSceneCache(w: number, h: number): boolean {
    if (w <= 0 || h <= 0) return false;
    if (this.cacheResolveFbo && this.cacheWidth === w && this.cacheHeight === h) {
      return true;
    }
    this.disposeSceneCache();

    const gl = this.gl;
    const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
    const samples = Math.min(4, maxSamples);

    const resolveFbo = gl.createFramebuffer();
    const resolveColor = gl.createTexture();
    if (!resolveFbo || !resolveColor) {
      if (resolveFbo) gl.deleteFramebuffer(resolveFbo);
      if (resolveColor) gl.deleteTexture(resolveColor);
      this.disposeSceneCache();
      return false;
    }

    gl.bindTexture(gl.TEXTURE_2D, resolveColor);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, resolveColor, 0);

    this.cacheResolveFbo = resolveFbo;
    this.cacheResolveColorTex = resolveColor;

    if (samples > 0) {
      const msaaFbo = gl.createFramebuffer();
      const msaaColor = gl.createRenderbuffer();
      const msaaDepth = gl.createRenderbuffer();
      if (msaaFbo && msaaColor && msaaDepth) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaColor);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaDepth);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT16, w, h);

        gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaColor);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msaaDepth);

        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          this.cacheMsaaFbo = msaaFbo;
          this.cacheMsaaColorRb = msaaColor;
          this.cacheMsaaDepthRb = msaaDepth;
        } else {
          gl.deleteFramebuffer(msaaFbo);
          gl.deleteRenderbuffer(msaaColor);
          gl.deleteRenderbuffer(msaaDepth);
        }
      }
    }

    if (!this.cacheMsaaFbo) {
      const resolveDepth = gl.createRenderbuffer();
      if (!resolveDepth) {
        this.disposeSceneCache();
        return false;
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, resolveDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, resolveDepth);
      this.cacheResolveDepthRb = resolveDepth;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    if (!ok) {
      this.disposeSceneCache();
      return false;
    }

    this.cacheWidth = w;
    this.cacheHeight = h;
    return true;
  }

  /** Schedules a redraw for the next animation frame; repeated calls within a frame are coalesced. */
  private draw(): void {
    if (this.drawRafId !== null) return;
    this.drawRafId = window.requestAnimationFrame(() => {
      this.drawRafId = null;
      this.renderFrame();
    });
  }

  /** Draws immediately and cancels any pending scheduled draw. */
  private drawNow(): void {
    if (this.drawRafId !== null) {
      window.cancelAnimationFrame(this.drawRafId);
      this.drawRafId = null;
    }
    this.renderFrame();
  }

  private renderFrame(): void {
    const perfStart = this.perfOverlay ? performance.now() : 0;
    this.renderScene();
    if (this.perfOverlay) this.updatePerfOverlay(performance.now() - perfStart);
  }

  private renderScene(): void {
    this.adjustBoxButtons();
    const gl = this.gl;
    const width = this.canvasCssWidth;
    const height = this.canvasCssHeight;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    if (this.jigsaw) {
      const proj = mat4OrthoOffCenter(0, width, height, 0, -1, 1);
      const view = mat4Multiply(this.viewMatrix.toMat4(), mat4Translation(0.375, 0.375, 0));
      const inv = this.viewMatrix.clone();
      inv.invert();
      const topLeft = inv.transformPoint({ x: 0, y: 0 });
      const bottomRight = inv.transformPoint({ x: width, y: height });
      const viewBounds = new Bounds(
        Math.min(topLeft.x, bottomRight.x),
        Math.min(topLeft.y, bottomRight.y),
        Math.max(topLeft.x, bottomRight.x),
        Math.max(topLeft.y, bottomRight.y)
      );
      const scale = Math.max(Math.abs(this.viewMatrix.m11), Math.abs(this.viewMatrix.m22), 1e-4);
      viewBounds.addMargin(24 / scale);
      const context = new RenderContext(gl, proj, view, width, height, viewBounds);

      const liftedGroups = this.jigsaw.getLiftedGroups();
      const isAutoScrolling = Math.abs(this.tdx) >= 1e-6 || Math.abs(this.tdy) >= 1e-6;
      const canUseCache = liftedGroups.size > 0 && !this.rightDown && !isAutoScrolling;

      if (canUseCache && this.ensureSceneCache(this.canvas.width, this.canvas.height)) {
        const k = this.cacheKeyCurrent;
        const vm = this.viewMatrix;
        k[0] = this.canvas.width; k[1] = this.canvas.height;
        k[2] = vm.m11; k[3] = vm.m12; k[4] = vm.m21; k[5] = vm.m22; k[6] = vm.dx; k[7] = vm.dy;
        k[8] = this.showImage ? 1 : 0;
        k[9] = this.showCutLines ? 1 : 0;
        k[10] = this.showBoxBackground ? 1 : 0;
        k[11] = Settings.instance.drawBoundings ? 1 : 0;
        k[12] = liftedGroups.size;
        let keyMatches = this.cacheValid;
        for (let i = 0; keyMatches && i < k.length; i++) keyMatches = k[i] === this.cacheKey[i];
        if (!keyMatches) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.cacheMsaaFbo ?? this.cacheResolveFbo);
          gl.viewport(0, 0, this.canvas.width, this.canvas.height);
          this.jigsaw.drawStaticScene(context, this.showImage, this.showCutLines, this.showBoxBackground, liftedGroups);
          if (this.cacheMsaaFbo) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.cacheMsaaFbo);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.cacheResolveFbo);
            gl.blitFramebuffer(
              0, 0, this.canvas.width, this.canvas.height,
              0, 0, this.canvas.width, this.canvas.height,
              gl.COLOR_BUFFER_BIT, gl.NEAREST
            );
          }
          this.cacheValid = true;
          this.cacheKey.set(k);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        PrimitiveRenderer.drawFullscreenTexture(gl, this.cacheResolveColorTex!);
        this.jigsaw.drawDynamicOverlay(context, this.showCutLines, this.showConnections, this.showBoxBackground, liftedGroups);
      } else {
        this.cacheValid = false;
        this.jigsaw.drawStaticScene(context, this.showImage, this.showCutLines, this.showBoxBackground, liftedGroups);
        this.jigsaw.drawDynamicOverlay(context, this.showCutLines, this.showConnections, this.showBoxBackground, liftedGroups);
      }
    } else {
      const bc = Settings.instance.backColor;
      gl.clearColor(bc.r / 255, bc.g / 255, bc.b / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    // Marquee selection rectangle
    const eps = 1e-6;
    if (Math.abs(this.selectStart.x - this.selectEnd.x) > eps && Math.abs(this.selectStart.y - this.selectEnd.y) > eps) {
      const x = Math.min(this.selectStart.x, this.selectEnd.x);
      const y = Math.min(this.selectStart.y, this.selectEnd.y);
      const w = Math.abs(this.selectEnd.x - this.selectStart.x);
      const h = Math.abs(this.selectEnd.y - this.selectStart.y);
      const screenMVP = mat4OrthoOffCenter(0, width, height, 0, -1, 1);
      const c1 = rgba(255, 255, 100, 150);
      const c2 = rgba(255, 255, 100, 100);
      const c3 = rgba(255, 255, 100, 50);

      PrimitiveRenderer.drawRectangle(gl, screenMVP, c1, x, y, w, h);
      PrimitiveRenderer.drawRectangle(gl, screenMVP, c2, x + 1, y + 1, w - 2, h - 2);
      PrimitiveRenderer.drawRectangle(gl, screenMVP, c3, x + 2, y + 2, w - 4, h - 4);
      PrimitiveRenderer.drawRectangle(gl, screenMVP, c2, x - 1, y - 1, w + 2, h + 2);
    }
  }

  // --- Path Editor ---
  private openPathEditor(): void {
    (document.getElementById('path-method') as HTMLSelectElement).value = TilePathMethod.current.name;
    this.renderPathControls();
    this.drawPathPreview();
    document.getElementById('modal-path')!.classList.remove('hidden');
  }

  private renderPathControls(): void {
    const container = document.getElementById('path-controls')!;
    container.innerHTML = '';
    const m = TilePathMethod.current;

    const addPct = (label: string, get: () => number, set: (v: number) => void) => {
      const row = document.createElement('div');
      row.className = 'param-row';
      row.innerHTML = `<span>${label}</span>`;
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '0'; inp.max = '100'; inp.step = '5';
      inp.value = String(Math.round(get() * 100));
      inp.addEventListener('input', () => {
        set(Math.max(0, Math.min(100, Number(inp.value) || 0)) / 100);
        this.drawPathPreview();
      });
      row.appendChild(inp);
      container.appendChild(row);
    };

    const addInt = (label: string, get: () => number, set: (v: number) => void) => {
      const row = document.createElement('div');
      row.className = 'param-row';
      row.innerHTML = `<span>${label}</span>`;
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '0'; inp.max = '10'; inp.step = '1';
      inp.value = String(get());
      inp.addEventListener('input', () => {
        set(Math.max(0, Math.min(10, parseInt(inp.value, 10) || 0)));
        this.drawPathPreview();
      });
      row.appendChild(inp);
      container.appendChild(row);
    };

    if (m instanceof TilePathMethodClassic) {
      addPct('Excess', () => m._excess, (v) => (m._excess = v));
      addPct('Variance', () => m._variance, (v) => (m._variance = v));
      addPct('Middle', () => m._middle, (v) => (m._middle = v));
      addPct('Height Min', () => m._heightMin, (v) => (m._heightMin = v));
      addPct('Height Max', () => m._heightMax, (v) => (m._heightMax = v));
      addPct('Base Min', () => m._baseMin, (v) => (m._baseMin = v));
      addPct('Base Max', () => m._baseMax, (v) => (m._baseMax = v));
      addPct('Waist Min', () => m._waistMin, (v) => (m._waistMin = v));
      addPct('Waist Max', () => m._waistMax, (v) => (m._waistMax = v));
      addPct('Breadth Min', () => m._breadthMin, (v) => (m._breadthMin = v));
      addPct('Breadth Max', () => m._breadthMax, (v) => (m._breadthMax = v));
      addPct('Wing Min', () => m._wingMin, (v) => (m._wingMin = v));
      addPct('Wing Max', () => m._wingMax, (v) => (m._wingMax = v));
      addPct('Flap Min', () => m._flapMin, (v) => (m._flapMin = v));
      addPct('Flap Max', () => m._flapMax, (v) => (m._flapMax = v));
      addInt('Interpolations', () => m._interpolations, (v) => (m._interpolations = v));
    } else if (m instanceof TilePathMethodOnePoint) {
      addPct('Excess', () => m._excess, (v) => (m._excess = v));
      addPct('Variance', () => m._variance, (v) => (m._variance = v));
      addPct('Middle', () => m._middle, (v) => (m._middle = v));
      addPct('Height Min', () => m._heightMin, (v) => (m._heightMin = v));
      addPct('Height Max', () => m._heightMax, (v) => (m._heightMax = v));
      addInt('Interpolations', () => m._interpolations, (v) => (m._interpolations = v));
    } else if (m instanceof TilePathMethodExperimental) {
      addPct('Excess', () => m._excess, (v) => (m._excess = v));
      addPct('Variance', () => m._variance, (v) => (m._variance = v));
      addPct('Middle Min', () => m._middleMin, (v) => (m._middleMin = v));
      addPct('Middle Max', () => m._middleMax, (v) => (m._middleMax = v));
      addPct('Height Min', () => m._heightMin, (v) => (m._heightMin = v));
      addPct('Height Max', () => m._heightMax, (v) => (m._heightMax = v));
      addPct('Base Min', () => m._baseMin, (v) => (m._baseMin = v));
      addPct('Base Max', () => m._baseMax, (v) => (m._baseMax = v));
      addInt('Interpolations', () => m._interpolations, (v) => (m._interpolations = v));
    }
  }

  private drawPathPreview(): void {
    const canvas = document.getElementById('path-preview-canvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    TilePathMethod.resetRandom();
    const poly = TilePathMethod.current.getPolygon(canvas.width - 20, canvas.height - 20);
    if (poly.length < 3) return;

    ctx.save();
    ctx.translate(10, 10);
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(76, 139, 245, 0.35)';
    ctx.fill();
    ctx.strokeStyle = '#e6e9ef';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // --- Colors Modal ---
  private openColorsModal(): void {
    const body = document.getElementById('colors-body')!;
    body.innerHTML = '';

    const addColorRow = (label: string, get: () => Color, set: (c: Color) => void) => {
      const row = document.createElement('div');
      row.className = 'color-row';
      row.innerHTML = `<span>${label}</span>`;
      const inputs = document.createElement('div');
      inputs.className = 'color-inputs';

      const colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = colorToHex(get());

      const alphaInp = document.createElement('input');
      alphaInp.type = 'range';
      alphaInp.min = '0';
      alphaInp.max = '255';
      alphaInp.value = String(get().a);

      const update = () => {
        set(hexToColor(colorInp.value, parseInt(alphaInp.value, 10)));
        this.draw();
      };
      colorInp.addEventListener('input', update);
      alphaInp.addEventListener('input', update);

      inputs.appendChild(colorInp);
      inputs.appendChild(alphaInp);
      row.appendChild(inputs);
      body.appendChild(row);
    };

    addColorRow('Hintergrund / Bild-Deckkraft', () => Settings.instance.backColor, (c) => (Settings.instance.backColor = c));
    for (let i = 1; i <= 9; i++) {
      const idx = i;
      addColorRow(`Box ${idx}`, () => Settings.instance.getBoxColor(idx), (c) => Settings.instance.setBoxColor(idx, c));
    }

    document.getElementById('modal-colors')!.classList.remove('hidden');
  }
}

new JigsawApp();
