import './style.css';
import {
  BACKGROUND_PRESETS,
  getBackgroundPreset,
  isValidBackgroundPresetId,
  recommendBackgroundPresetForImage,
} from './core/Background';
import { Bounds } from './core/Bounds';
import { Box } from './core/Box';
import { Jigsaw, JigsawStateSnapshot, resizeImageIfTooBig } from './core/Jigsaw';
import { Settings } from './core/Settings';
import { Sound } from './core/Sound';
import { Tile } from './core/Tile';
import { TileGroup } from './core/TileGroup';
import { UndoHistory } from './core/UndoHistory';
import { hasUrlOption } from './core/UrlOptions';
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
  isLightColor,
  mat4Multiply,
  mat4OrthoOffCenter,
  mat4Translation,
  rgba,
} from './core/types';
import { BackgroundRenderer } from './gl/BackgroundRenderer';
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
import { PuzzleBackgroundConfig, StoredImage, StoredPuzzleMeta, StoredPuzzleState, ViewMatrixTuple } from './storage/types';
import { HelpModal } from './ui/HelpModal';
import { LibraryModal } from './ui/LibraryModal';
import { CreatePuzzleRequest, NewPuzzleModal } from './ui/NewPuzzleModal';

class JigsawApp {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private maxTextureSize = 2048;
  private contextLost = false;

  private jigsaw: Jigsaw | null = null;
  private viewMatrix = new Matrix2D();

  // Storage & UI Modals
  private readonly repo = new IndexedDbPuzzleRepository();
  private newPuzzleModal!: NewPuzzleModal;
  private libraryModal!: LibraryModal;
  private helpModal!: HelpModal;
  private currentPuzzleId: string | null = null;
  private currentPuzzleMeta: StoredPuzzleMeta | null = null;
  private currentStoredImage: StoredImage | null = null;
  private pendingJgwImport: { fileName: string; buffer: ArrayBuffer } | null = null;
  private jgwModalThumbUrls: string[] = [];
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

  // Undo / Redo state
  private readonly undoHistory = new UndoHistory<JigsawStateSnapshot>(100);
  private pendingDragSnapshot: JigsawStateSnapshot | null = null;
  private dragDidMutate = false;
  private wheelUndoGroup: TileGroup | null = null;
  private wheelUndoTimer: number | undefined;
  private btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
  private btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;

  // Interaction state
  private leftDown = false;
  private rightDown = false;
  private middleDown = false;
  private suppressNextContextMenu = false;
  private dragAnchorTile: Tile | null = null;
  private dragAnchorLocal: Point | null = null;
  private dragBoxGrabOffset: Point | null = null;
  private dropTargetBoxId: number | null = null;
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
  private readonly cacheKey = new Float64Array(11);
  private readonly cacheKeyCurrent = new Float64Array(11);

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
  private statusEmptyEl = document.getElementById('status-empty')!;
  private statusTitleEl = document.getElementById('status-title')!;
  private statusPiecesEl = document.getElementById('status-pieces')!;
  private statusProgressEl = document.getElementById('status-progress')!;
  private autosaveSegment = document.getElementById('autosave-segment')!;
  private btnAutosaveToggle = document.getElementById('btn-autosave-toggle') as HTMLButtonElement;
  private btnAutosaveSave = document.getElementById('btn-autosave-save') as HTMLButtonElement;
  private autosaveStatusLabel = document.getElementById('autosave-status-label')!;
  private saveStatusState: 'hidden' | 'dirty' | 'saving' | 'saved' = 'hidden';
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
    this.initGlState();
    if (hasUrlOption('perf')) this.initPerfOverlay();
    document.body.classList.toggle('cheat-mode', hasUrlOption('cheat'));
    Settings.instance.drawBoundings = hasUrlOption('debug');

    this.newPuzzleModal = new NewPuzzleModal(
      this.repo,
      this.maxTextureSize,
      (req) => this.createAndStorePuzzle(req),
      () => this.openPathEditor()
    );
    this.libraryModal = new LibraryModal(this.repo, {
      onOpenPuzzle: async (id) => {
        await this.openStoredPuzzle(id);
      },
      onNewPuzzleFromImage: (img) => this.newPuzzleModal.openWithStoredImage(img),
      onExportPuzzle: (id) => this.exportStoredPuzzleBundle(id),
      onImportFiles: (files) => this.importFiles(files),
      onOpenNewDialog: () => this.newPuzzleModal.open('local'),
      onPuzzleChanged: (id) => void this.handleLibraryPuzzleChanged(id),
      getCurrentPuzzleId: () => this.currentPuzzleId,
    });
    this.helpModal = new HelpModal();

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

  private initGlState(): void {
    const gl = this.gl;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    PrimitiveRenderer.ensureInitialized(gl);
  }

  private onWebGLContextLost(e: Event): void {
    e.preventDefault();
    this.contextLost = true;
    this.stopAutoScroll();
    this.disposeSceneCache();
    this.jigsaw?.dispose();
    PrimitiveRenderer.resetContext();
    BackgroundRenderer.resetContext();
    Tile.resetContext();
    Box.resetContext();
  }

  private onWebGLContextRestored(): void {
    this.contextLost = false;
    this.initGlState();
    this.invalidateSceneCache();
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

    const openHelp = () => this.helpModal.open();
    document.getElementById('btn-help')!.addEventListener('click', openHelp);
    document.getElementById('btn-empty-help')!.addEventListener('click', openHelp);

    // Auto-save toggle & manual save segment
    this.btnAutosaveToggle.addEventListener('click', () => {
      const next = !Settings.instance.autoSaveEnabled;
      Settings.instance.autoSaveEnabled = next;
      if (!next) {
        this.clearAutoSaveTimers();
        if (!this.isSaving) {
          this.setSaveStatus(this.jigsaw ? (this.isDirty ? 'dirty' : 'saved') : 'hidden');
        } else {
          this.refreshAutoSaveToggleUI();
        }
      } else {
        if (this.jigsaw && this.isDirty && !this.isSaving) {
          if (this.jigsaw.getTileGroupsLeft() <= 1) {
            void this.flushAutoSave();
          } else {
            this.scheduleAutoSave();
          }
        } else if (!this.isSaving) {
          this.setSaveStatus(this.jigsaw ? (this.isDirty ? 'dirty' : 'saved') : 'hidden');
        } else {
          this.refreshAutoSaveToggleUI();
        }
      }
    });

    this.btnAutosaveSave.addEventListener('click', () => {
      if (this.jigsaw && !this.isSaving) {
        void this.saveCurrentPuzzleManual();
      }
    });
    this.setSaveStatus('hidden');

    this.btnUndo.addEventListener('click', () => this.performUndo());
    this.btnRedo.addEventListener('click', () => this.performRedo());

    document.getElementById('btn-view-all')!.addEventListener('click', () => { this.viewAll(); this.draw(); });
    document.getElementById('btn-view-1to1')!.addEventListener('click', () => { this.view1To1(); this.draw(); });

    document.getElementById('btn-hint')!.addEventListener('click', () => {
      this.jigsaw?.hint();
      this.draw();
    });
    document.getElementById('btn-edges')!.addEventListener('click', () => {
      if (!this.jigsaw) return;
      this.clearWheelUndoCoalescing();
      const before = this.jigsaw.captureState();
      if (this.jigsaw.moveEdgeTilesToBox(9)) {
        this.pushUndoSnapshot(before);
        this.invalidateSceneCache();
        this.markDirty();
        this.draw();
      }
    });
    document.getElementById('btn-unrotate')!.addEventListener('click', () => {
      if (!this.jigsaw) return;
      this.clearWheelUndoCoalescing();
      const before = this.jigsaw.captureState();
      if (this.jigsaw.unrotateTiles()) {
        this.pushUndoSnapshot(before);
        this.invalidateSceneCache();
        this.markDirty();
        this.draw();
      }
    });

    // Generic modals close buttons (Path, Colors)
    document.querySelectorAll('#modal-path [data-close], #modal-colors [data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = (el as HTMLElement).dataset.close!;
        document.getElementById(id)?.classList.add('hidden');
        if (id === 'modal-path') {
          this.newPuzzleModal.refreshPiecesPreview();
        }
      });
    });

    // JGW Missing Image Modal
    const fileJgwImg = document.getElementById('file-jgw-image') as HTMLInputElement;
    const jgwDropzone = document.getElementById('jgw-image-dropzone')!;
    const pickJgwImage = () => {
      fileJgwImg.value = '';
      fileJgwImg.click();
    };
    document.getElementById('btn-jgw-pick-image')!.addEventListener('click', pickJgwImage);
    jgwDropzone.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      pickJgwImage();
    });
    jgwDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      jgwDropzone.classList.add('dragover');
    });
    jgwDropzone.addEventListener('dragleave', () => jgwDropzone.classList.remove('dragover'));
    jgwDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      jgwDropzone.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/') && this.pendingJgwImport) {
        const pending = this.pendingJgwImport;
        this.closeJgwImageModal();
        void this.importJgwBufferWithImageFile(pending.fileName, pending.buffer, file);
      }
    });
    fileJgwImg.addEventListener('change', () => {
      const file = fileJgwImg.files?.[0];
      if (!file || !this.pendingJgwImport) return;
      const pending = this.pendingJgwImport;
      this.closeJgwImageModal();
      void this.importJgwBufferWithImageFile(pending.fileName, pending.buffer, file);
    });
    document.querySelectorAll('#modal-jgw-image [data-close]').forEach((el) => {
      el.addEventListener('click', () => this.closeJgwImageModal());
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

    // Background surface popover
    this.initBackgroundPopover();

    // Click sound volume & mute popover
    this.initSoundControl();
  }

  private getViewMatrixTuple(): ViewMatrixTuple {
    const m = this.viewMatrix;
    return [m.m11, m.m12, m.m21, m.m22, m.dx, m.dy];
  }

  private applyViewMatrixTuple(tuple: ViewMatrixTuple): void {
    this.viewMatrix = new Matrix2D(tuple[0], tuple[1], tuple[2], tuple[3], tuple[4], tuple[5]);
  }

  private getCurrentBackgroundConfig(): PuzzleBackgroundConfig {
    const preset = Settings.instance.backgroundPreset;
    if (preset === 'solid') {
      const c = Settings.instance.backColor;
      return { preset, solidColor: { r: c.r, g: c.g, b: c.b, a: c.a } };
    }
    return { preset };
  }

  private applyBackgroundConfig(bg?: PuzzleBackgroundConfig): void {
    if (!bg || !isValidBackgroundPresetId(bg.preset)) return;
    Settings.instance.backgroundPreset = bg.preset;
    if (bg.preset === 'solid' && bg.solidColor) {
      const prevA = Settings.instance.backColor.a;
      Settings.instance.backColor = rgba(bg.solidColor.r, bg.solidColor.g, bg.solidColor.b, prevA);
    }
    this.refreshBackgroundPopover();
  }

  private async createAndStorePuzzle(req: CreatePuzzleRequest): Promise<void> {
    await this.flushAutoSave();

    const canvasImg = resizeImageIfTooBig(req.imgElement, this.maxTextureSize);
    if (Settings.instance.autoContrastBackground) {
      const { presetId } = recommendBackgroundPresetForImage(canvasImg);
      Settings.instance.backgroundPreset = presetId;
      this.refreshBackgroundPopover();
    }
    const jgwName = `${sanitizeFileName(req.title, 'puzzle')}.jgw`;
    TilePathMethod.newRandom();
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
      background: this.getCurrentBackgroundConfig(),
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
      this.applyBackgroundConfig(loaded.state.background);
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
      await this.importJgwWithImage(jgwFile, imageFile);
      return;
    }
    if (jgwFile) {
      await this.importJgwFile(jgwFile);
      return;
    }
    if (imageFile) {
      if (this.pendingJgwImport) {
        const pending = this.pendingJgwImport;
        this.closeJgwImageModal();
        await this.importJgwBufferWithImageFile(pending.fileName, pending.buffer, imageFile);
        return;
      }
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
        attribution: manifest.attribution ?? storedImage.attribution,
      };

      this.currentPuzzleId = puzzleId;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = storedImage;
      this.applyBackgroundConfig(manifest.background);
      this.setJigsaw(jigsaw, manifest.viewMatrix);

      await this.repo.savePuzzle(meta, {
        puzzleId,
        jgwBytes,
        viewMatrix: manifest.viewMatrix ?? this.getViewMatrixTuple(),
        background: manifest.background ?? this.getCurrentBackgroundConfig(),
      });
      await this.repo.setLastOpenedPuzzleId(puzzleId);
      this.isDirty = false;
      this.setSaveStatus('saved');
    } catch (err) {
      alert('Fehler beim Importieren der .jgwz-Datei: ' + (err as Error).message);
    }
  }

  private async importJgwFile(jgwFile: File): Promise<void> {
    const buffer = await jgwFile.arrayBuffer();
    const expectedPicture = Jigsaw.peekPictureName(buffer);

    // 1. Try finding matching image in IndexedDB library (by embedded pictureName or .jgw basename)
    const storedByPicture = expectedPicture
      ? await this.repo.findImageByFileName(expectedPicture)
      : null;
    const storedByJgw = storedByPicture ?? (await this.repo.findImageByFileName(jgwFile.name));
    if (storedByJgw) {
      await this.importJgwWithStoredImage(jgwFile.name, buffer, storedByJgw);
      return;
    }

    // 2. Open dedicated modal so user click triggers the file picker with valid user activation
    await this.openJgwImageModal(jgwFile.name, buffer, expectedPicture);
  }

  private async openJgwImageModal(
    jgwFileName: string,
    buffer: ArrayBuffer,
    expectedPicture: string | null
  ): Promise<void> {
    this.closeJgwImageModal();
    this.pendingJgwImport = { fileName: jgwFileName, buffer };

    const hintEl = document.getElementById('jgw-image-hint')!;
    hintEl.innerHTML = '';
    const line1 = document.createElement('div');
    line1.textContent = `Spielstand: ${jgwFileName}`;
    hintEl.appendChild(line1);
    if (expectedPicture) {
      const line2 = document.createElement('div');
      line2.className = 'jgw-expected-name';
      line2.textContent = `Erwartetes Bild: ${expectedPicture}`;
      hintEl.appendChild(line2);
    }

    const savedWrap = document.getElementById('jgw-saved-wrap')!;
    const savedGrid = document.getElementById('jgw-saved-grid')!;
    savedGrid.innerHTML = '';

    try {
      const images = await this.repo.listImages();
      if (images.length > 0) {
        savedWrap.classList.remove('hidden');
        for (const imgSum of images) {
          const url = URL.createObjectURL(imgSum.thumbnailBlob);
          this.jgwModalThumbUrls.push(url);

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'jgw-saved-item';
          const img = document.createElement('img');
          img.src = url;
          img.alt = imgSum.fileName;
          const label = document.createElement('span');
          label.textContent = imgSum.fileName;
          label.title = imgSum.fileName;
          btn.append(img, label);
          btn.addEventListener('click', async () => {
            const pending = this.pendingJgwImport;
            this.closeJgwImageModal();
            if (!pending) return;
            const full = await this.repo.getImage(imgSum.id);
            if (full) {
              await this.importJgwWithStoredImage(pending.fileName, pending.buffer, full);
            }
          });
          savedGrid.appendChild(btn);
        }
      } else {
        savedWrap.classList.add('hidden');
      }
    } catch {
      savedWrap.classList.add('hidden');
    }

    document.getElementById('modal-jgw-image')!.classList.remove('hidden');
  }

  private closeJgwImageModal(): void {
    this.pendingJgwImport = null;
    for (const url of this.jgwModalThumbUrls) URL.revokeObjectURL(url);
    this.jgwModalThumbUrls = [];
    document.getElementById('modal-jgw-image')?.classList.add('hidden');
  }

  private async importJgwWithImage(jgwFile: File, imgFile: File): Promise<void> {
    const buffer = await jgwFile.arrayBuffer();
    await this.importJgwBufferWithImageFile(jgwFile.name, buffer, imgFile);
  }

  private async importJgwBufferWithImageFile(
    jgwFileName: string,
    buffer: ArrayBuffer,
    imgFile: File
  ): Promise<void> {
    try {
      const prepared = await prepareImageForStorage(imgFile, imgFile.name, this.maxTextureSize, {
        provider: 'local',
        title: imgFile.name.replace(/\.[^.]+$/, ''),
      });
      const storedImage = await this.repo.saveImage(prepared);
      await this.importJgwWithStoredImage(jgwFileName, buffer, storedImage);
    } catch (err) {
      alert('Fehler beim Importieren der .jgw-Datei: ' + (err as Error).message);
    }
  }

  private async importJgwWithStoredImage(
    jgwFileName: string,
    buffer: ArrayBuffer,
    storedImage: StoredImage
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
        background: this.getCurrentBackgroundConfig(),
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

  private scheduleAutoSave(delayMs = JigsawApp.AUTO_SAVE_INTERVAL_MS): void {
    if (!Settings.instance.autoSaveEnabled) return;
    if (this.autoSaveTimer !== undefined) return;
    this.autoSaveDueAt = Date.now() + delayMs;
    this.autoSaveTimer = window.setTimeout(() => {
      this.clearAutoSaveTimers();
      if (this.leftDown || this.rightDown || this.middleDown) {
        // Defer auto-save briefly while the user is actively dragging/panning
        this.scheduleAutoSave(500);
        return;
      }
      void this.flushAutoSave();
    }, delayMs);

    this.updateDirtyCountdown();
    this.autoSaveCountdownInterval = window.setInterval(() => {
      this.updateDirtyCountdown();
    }, 1000);
  }

  private updateDirtyCountdown(): void {
    if (!this.isDirty || this.isSaving || !Settings.instance.autoSaveEnabled) return;
    const remainingSec = Math.max(1, Math.ceil((this.autoSaveDueAt - Date.now()) / 1000));
    this.setSaveStatus('dirty', `In ${remainingSec} s`);
  }

  private markDirty(immediate = false): void {
    if (!this.jigsaw || !this.currentPuzzleId) return;
    this.isDirty = true;

    if (!Settings.instance.autoSaveEnabled) {
      this.setSaveStatus('dirty');
      return;
    }

    if (immediate || this.jigsaw.getTileGroupsLeft() <= 1) {
      void this.flushAutoSave();
      return;
    }

    // Throttle-style periodic auto-save: save 30s after the first unsaved change
    this.scheduleAutoSave();
  }

  private buildCurrentSnapshot(): { meta: StoredPuzzleMeta; state: StoredPuzzleState } | null {
    if (!this.jigsaw || !this.currentPuzzleId || !this.currentPuzzleMeta) return null;
    const bytes = this.jigsaw.serialize();
    const bufferCopy =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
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
        background: this.getCurrentBackgroundConfig(),
      },
    };
  }

  private async flushAutoSave(force = false): Promise<void> {
    if (!force && !Settings.instance.autoSaveEnabled) return;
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
          this.getViewMatrixTuple(),
          this.getCurrentBackgroundConfig()
        );
        if (updated) this.currentPuzzleMeta = updated;
      }

      if (this.isDirty) {
        if (Settings.instance.autoSaveEnabled) {
          this.scheduleAutoSave();
        } else {
          this.setSaveStatus('dirty');
        }
      } else {
        this.setSaveStatus('saved', force ? '✓ Gespeichert' : undefined);
      }
    } catch {
      this.isDirty = true;
      if (Settings.instance.autoSaveEnabled) {
        this.scheduleAutoSave();
      } else {
        this.setSaveStatus('dirty');
      }
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Synchronously starts the IndexedDB write on tab switch / page close without awaiting microtasks,
   * maximizing reliability when the browser closes the tab or window.
   */
  private flushAutoSaveSync(): void {
    if (!Settings.instance.autoSaveEnabled) return;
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
    await this.flushAutoSave(true);
  }

  private refreshAutoSaveToggleUI(): void {
    const enabled = Settings.instance.autoSaveEnabled;
    this.autosaveSegment.classList.toggle('is-disabled', !enabled);
    this.btnAutosaveToggle.setAttribute('aria-pressed', String(!enabled));
    this.btnAutosaveToggle.title = enabled
      ? 'Automatisches Speichern deaktivieren'
      : 'Automatisches Speichern aktivieren';
  }

  private setSaveStatus(state: 'hidden' | 'dirty' | 'saving' | 'saved', customText?: string): void {
    window.clearTimeout(this.saveFeedbackTimer);
    this.saveStatusState = state;
    const enabled = Settings.instance.autoSaveEnabled;
    this.refreshAutoSaveToggleUI();
    this.autosaveSegment.classList.remove('is-dirty', 'is-saving', 'is-saved');

    if (state === 'hidden' || !this.jigsaw) {
      this.autosaveStatusLabel.textContent = enabled ? 'Auto' : 'Aus';
      this.btnAutosaveSave.disabled = true;
      this.btnAutosaveSave.title = enabled
        ? 'Automatisches Speichern aktiv (kein Puzzle geladen)'
        : 'Automatisches Speichern deaktiviert (kein Puzzle geladen)';
      return;
    }

    if (state === 'saving') {
      this.autosaveSegment.classList.add('is-saving');
      this.autosaveStatusLabel.textContent = customText ?? 'Speichert…';
      this.btnAutosaveSave.disabled = true;
      this.btnAutosaveSave.title = 'Spielstand wird gespeichert…';
      return;
    }

    this.btnAutosaveSave.disabled = false;

    if (state === 'dirty') {
      this.autosaveSegment.classList.add('is-dirty');
      if (enabled) {
        this.autosaveStatusLabel.textContent = customText ?? 'Auto';
        this.btnAutosaveSave.title = 'Wird automatisch gespeichert – klicken zum sofortigen Speichern (Strg+S)';
      } else {
        this.autosaveStatusLabel.textContent = customText ?? 'Speichern';
        this.btnAutosaveSave.title = 'Ungespeicherte Änderungen (Auto-Save aus) – klicken zum Speichern (Strg+S)';
      }
      return;
    }

    // state === 'saved'
    if (customText) {
      this.autosaveSegment.classList.add('is-saved');
      this.autosaveStatusLabel.textContent = customText;
      this.btnAutosaveSave.title = 'Spielstand ist lokal im Browser gespeichert';
      this.saveFeedbackTimer = window.setTimeout(() => {
        if (!this.isDirty && !this.isSaving && this.jigsaw && this.saveStatusState === 'saved') {
          this.setSaveStatus('saved');
        }
      }, 2000);
      return;
    }

    if (enabled) {
      this.autosaveSegment.classList.add('is-saved');
      this.autosaveStatusLabel.textContent = '✓ Auto';
      this.btnAutosaveSave.title = 'Spielstand ist lokal im Browser gespeichert – klicken zum erneuten Speichern (Strg+S)';
    } else {
      this.autosaveStatusLabel.textContent = 'Aus';
      this.btnAutosaveSave.title = 'Auto-Save ist deaktiviert – klicken zum manuellen Speichern (Strg+S)';
    }
  }

  // --- Export (.jgwz) ---
  private async exportStoredPuzzleBundle(puzzleId: string): Promise<void> {
    if (puzzleId === this.currentPuzzleId && this.jigsaw && this.currentPuzzleMeta && this.currentStoredImage) {
      await this.flushAutoSave();
      const bytes = this.jigsaw.serialize();
      const { bytes: zipBytes, downloadName } = await exportPuzzleBundle(
        this.currentPuzzleMeta,
        bytes,
        this.currentStoredImage.blob,
        this.currentStoredImage.fileName,
        this.getViewMatrixTuple(),
        this.getCurrentBackgroundConfig()
      );
      this.triggerDownload(new Blob([zipBytes as BufferSource], { type: 'application/zip' }), downloadName);
      return;
    }
    const loaded = await this.repo.loadPuzzle(puzzleId);
    if (!loaded) return;
    const { bytes: zipBytes, downloadName } = await exportPuzzleBundle(
      loaded.meta,
      new Uint8Array(loaded.state.jgwBytes),
      loaded.image.blob,
      loaded.image.fileName,
      loaded.state.viewMatrix,
      loaded.state.background
    );
    this.triggerDownload(new Blob([zipBytes as BufferSource], { type: 'application/zip' }), downloadName);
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
        this.dropTargetBoxId = null;
        this.currentPuzzleId = null;
        this.currentPuzzleMeta = null;
        this.currentStoredImage = null;
        this.clearAutoSaveTimers();
        this.clearUndoHistory();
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
    this.leftDown = false;
    this.rightDown = false;
    this.middleDown = false;
    this.suppressNextContextMenu = false;
    this.clearDragAnchor();
    this.tdx = 0;
    this.tdy = 0;
    this.stopAutoScroll();
    this.dropTargetBoxId = null;
    this.clearUndoHistory();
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

  private clearWheelUndoCoalescing(): void {
    window.clearTimeout(this.wheelUndoTimer);
    this.wheelUndoTimer = undefined;
    this.wheelUndoGroup = null;
  }

  private clearUndoHistory(): void {
    this.undoHistory.clear();
    this.pendingDragSnapshot = null;
    this.dragDidMutate = false;
    this.clearWheelUndoCoalescing();
    this.updateUndoRedoButtons();
  }

  private pushUndoSnapshot(before: JigsawStateSnapshot): void {
    this.undoHistory.push(before);
    this.updateUndoRedoButtons();
  }

  private updateUndoRedoButtons(): void {
    const hasPuzzle = Boolean(this.jigsaw);
    this.btnUndo.disabled = !hasPuzzle || !this.undoHistory.canUndo;
    this.btnRedo.disabled = !hasPuzzle || !this.undoHistory.canRedo;
  }

  private isAnyModalOpen(): boolean {
    return ['#modal-new', '#modal-library', '#modal-jgw-image', '#modal-path', '#modal-colors', '#modal-help'].some((sel) => {
      const el = document.querySelector(sel);
      return Boolean(el && !el.classList.contains('hidden'));
    });
  }

  private performUndo(): void {
    if (!this.jigsaw || this.leftDown || this.middleDown) return;
    this.clearWheelUndoCoalescing();
    const prev = this.undoHistory.undo(this.jigsaw.captureState());
    if (!prev) return;
    this.jigsaw.restoreState(prev);
    this.updateUndoRedoButtons();
    this.invalidateSceneCache();
    this.adjustBoxButtons();
    this.updateStatus();
    this.markDirty();
    this.draw();
  }

  private performRedo(): void {
    if (!this.jigsaw || this.leftDown || this.middleDown) return;
    this.clearWheelUndoCoalescing();
    const next = this.undoHistory.redo(this.jigsaw.captureState());
    if (!next) return;
    this.jigsaw.restoreState(next);
    this.updateUndoRedoButtons();
    this.invalidateSceneCache();
    this.adjustBoxButtons();
    this.updateStatus();
    this.markDirty();
    this.draw();
  }

  private updateToolbarEnabled(enabled: boolean): void {
    for (const id of ['btn-view-all', 'btn-view-1to1', 'btn-hint', 'btn-edges', 'btn-unrotate']) {
      (document.getElementById(id) as HTMLButtonElement).disabled = !enabled;
    }
  }

  private updateStatus(): void {
    if (!this.jigsaw) {
      this.statusEmptyEl.classList.remove('hidden');
      this.statusTitleEl.classList.add('hidden');
      this.statusPiecesEl.classList.add('hidden');
      this.statusProgressEl.classList.add('hidden');
      this.statusText.title = '';
      return;
    }
    const name = this.currentPuzzleMeta?.title || this.jigsaw.filename.replace(/\.jgw$/i, '');
    const total = this.jigsaw.nx * this.jigsaw.ny;
    const left = this.jigsaw.getTileGroupsLeft();
    const isDone = left <= 1;
    const pct = Math.round(calculateProgress(total, left) * 100);

    this.statusEmptyEl.classList.add('hidden');
    this.statusTitleEl.classList.remove('hidden');
    this.statusPiecesEl.classList.remove('hidden');
    this.statusProgressEl.classList.remove('hidden');

    this.statusTitleEl.textContent = name;
    this.statusPiecesEl.textContent = `${total} Teile`;
    this.statusProgressEl.textContent = isDone ? 'Fertig ✓' : `${pct}%`;
    this.statusProgressEl.classList.toggle('done', isDone);
    this.statusText.title = `${name} · ${this.jigsaw.nx}×${this.jigsaw.ny} (${total} Teile) · ${left} ${left === 1 ? 'Gruppe' : 'Gruppen'} übrig`;
  }

  private setDropTargetBox(boxId: number | null): void {
    if (this.dropTargetBoxId === boxId) return;
    this.dropTargetBoxId = boxId;
    if (this.jigsaw) this.jigsaw.dropTargetBoxId = boxId;
    this.invalidateSceneCache();
    this.adjustBoxButtons();
    this.draw();
  }

  private toggleDropTargetBox(boxId: number): void {
    this.setDropTargetBox(this.dropTargetBoxId === boxId ? null : boxId);
  }

  private createBoxButton(
    label: string,
    title: string,
    color: Color,
    onClick: () => void,
    onMiddleClick: () => void,
    isDropTarget: boolean,
    isEmpty: boolean,
    id?: string
  ): HTMLButtonElement {
    const light = isLightColor(color);
    const btn = document.createElement('button');
    if (id) btn.id = id;
    btn.className = `box-btn${isEmpty ? ' empty' : ''}${isDropTarget ? ' drop-target' : ''}`;
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute('aria-pressed', String(isDropTarget));
    if (isEmpty) {
      const br = light ? color.r : Math.min(255, color.r + 55);
      const bg = light ? color.g : Math.min(255, color.g + 55);
      const bb = light ? color.b : Math.min(255, color.b + 55);
      btn.style.background = `rgba(${color.r}, ${color.g}, ${color.b}, 0.16)`;
      btn.style.color = 'rgba(230, 233, 239, 0.72)';
      btn.style.borderColor = `rgba(${br}, ${bg}, ${bb}, 0.75)`;
    } else {
      btn.style.background = `rgb(${color.r}, ${color.g}, ${color.b})`;
      btn.style.color = light ? '#181c24' : '#ffffff';
      btn.style.borderColor = light ? 'rgba(24, 28, 36, 0.28)' : 'rgba(255, 255, 255, 0.4)';
    }
    btn.addEventListener('click', onClick);
    btn.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    btn.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      onMiddleClick();
    });
    return btn;
  }

  private adjustBoxButtons(): void {
    if (!this.jigsaw) {
      this.dropTargetBoxId = null;
      if (this.lastBoxButtonsKey !== '') {
        this.boxButtonsContainer.innerHTML = '';
        this.lastBoxButtonsKey = '';
      }
      return;
    }
    const looseCount = this.jigsaw.getTileGroupsCount();
    const backColor = Settings.instance.getEffectiveBackColor();
    const counts = this.jigsaw.getBoxCounts();
    let key = `drop:${this.dropTargetBoxId ?? ''}|0:${looseCount}:${backColor.r},${backColor.g},${backColor.b};`;
    for (let i = 0; i < 9; i++) {
      const c = this.jigsaw.getBoxColor(i + 1);
      key += `${i + 1}:${counts[i]}:${c.r},${c.g},${c.b};`;
    }
    if (key === this.lastBoxButtonsKey) return;
    this.lastBoxButtonsKey = key;

    this.boxButtonsContainer.innerHTML = '';
    {
      const isEmpty = looseCount <= 0;
      const countLabel = isEmpty ? 'leer' : `${looseCount} ${looseCount === 1 ? 'Gruppe' : 'Gruppen'}`;
      const isDropTarget = this.dropTargetBoxId === 0;
      const title = isDropTarget
        ? `Freie Teile (${countLabel}) · Aktiv: angeklickte/verschobene Teile werden aus Boxen gelöst (Mittelklick zum Beenden)`
        : `Freie Teile (${countLabel}) · Mittelklick: angeklickte/verschobene Teile aus Boxen lösen`;
      this.boxButtonsContainer.appendChild(
        this.createBoxButton(
          '0',
          title,
          backColor,
          () => {
            if (this.jigsaw && this.jigsaw.getTileGroupsCount() > 0) {
              this.viewTileGroups();
              this.draw();
            }
          },
          () => this.toggleDropTargetBox(0),
          isDropTarget,
          isEmpty,
          'btn-view-loose'
        )
      );
    }
    for (let i = 0; i < 9; i++) {
      const boxId = i + 1;
      const c = this.jigsaw.getBoxColor(boxId);
      const isEmpty = counts[i] <= 0;
      const countLabel = isEmpty ? 'leer' : `${counts[i]} ${counts[i] === 1 ? 'Gruppe' : 'Gruppen'}`;
      const isDropTarget = this.dropTargetBoxId === boxId;
      const title = isDropTarget
        ? `Box ${boxId} (${countLabel}) · Aktiv: angeklickte/verschobene Teile landen hier (Mittelklick zum Beenden)`
        : `Box ${boxId} (${countLabel}) · Mittelklick: angeklickte/verschobene Teile hier ablegen`;
      this.boxButtonsContainer.appendChild(
        this.createBoxButton(
          String(boxId),
          title,
          c,
          () => {
            if (this.jigsaw && this.jigsaw.getBoxCounts()[i] > 0) {
              this.viewBox(boxId);
              this.draw();
            }
          },
          () => this.toggleDropTargetBox(boxId),
          isDropTarget,
          isEmpty
        )
      );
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

    this.canvas.addEventListener('webglcontextlost', (e) => this.onWebGLContextLost(e));
    this.canvas.addEventListener('webglcontextrestored', () => this.onWebGLContextRestored());

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('contextmenu', (e) => {
      if (this.rightDown || this.suppressNextContextMenu) {
        e.preventDefault();
        this.suppressNextContextMenu = false;
      }
    });

    this.canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', (e) => this.onMouseUp(e));
    document.addEventListener('mouseleave', (e) => this.onDocumentMouseLeave(e));
    window.addEventListener('blur', () => {
      this.tdx = 0;
      this.tdy = 0;
      this.stopAutoScroll();
      this.rightDown = false;
      this.suppressNextContextMenu = false;
    });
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
      // If dropped directly inside a modal dropzone, let its own handler take it
      if ((e.target as HTMLElement | null)?.closest('#new-dropzone, #jgw-image-dropzone')) return;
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

  private clampToCanvas(p: Point): Point {
    const maxX = Math.max(0, this.canvasCssWidth);
    const maxY = Math.max(0, this.canvasCssHeight);
    return {
      x: Math.min(maxX, Math.max(0, p.x)),
      y: Math.min(maxY, Math.max(0, p.y)),
    };
  }

  private deviceToWorld(p: Point): Point {
    const inv = this.viewMatrix.clone();
    inv.invert();
    return inv.transformPoint(p);
  }

  private captureDragAnchor(posWorld: Point): void {
    this.clearDragAnchor();
    if (!this.jigsaw) return;

    if (this.jigsaw.selected) {
      const anchorTile = this.jigsaw.selected.tiles[0] ?? null;
      if (anchorTile) {
        const inv = anchorTile.matrix.clone();
        inv.invert();
        this.dragAnchorTile = anchorTile;
        this.dragAnchorLocal = inv.transformPoint(posWorld);
      }
    } else if (this.jigsaw.selectedBox) {
      const bounds = this.jigsaw.selectedBox.calculateBounds();
      this.dragBoxGrabOffset = {
        x: posWorld.x - bounds.xMin,
        y: posWorld.y - bounds.yMin,
      };
    }
  }

  private clearDragAnchor(): void {
    this.dragAnchorTile = null;
    this.dragAnchorLocal = null;
    this.dragBoxGrabOffset = null;
  }

  private moveDraggedToWorld(targetWorld: Point, fallbackDx: number, fallbackDy: number): void {
    if (!this.jigsaw) return;
    const selected = this.jigsaw.selected;
    if (selected) {
      let dx = fallbackDx;
      let dy = fallbackDy;
      if (this.dragAnchorTile && this.dragAnchorLocal) {
        const currentWorld = this.dragAnchorTile.matrix.transformPoint(this.dragAnchorLocal);
        dx = targetWorld.x - currentWorld.x;
        dy = targetWorld.y - currentWorld.y;
      }
      if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) {
        if (selected.isSelected) this.jigsaw.moveSelectedTileGroups(dx, dy);
        else this.jigsaw.moveSelectedTileGroup(dx, dy);
        this.dragDidMutate = true;
      }
      return;
    }

    const selectedBox = this.jigsaw.selectedBox;
    if (selectedBox) {
      let dx = fallbackDx;
      let dy = fallbackDy;
      if (this.dragBoxGrabOffset) {
        const bounds = selectedBox.calculateBounds();
        dx = targetWorld.x - (bounds.xMin + this.dragBoxGrabOffset.x);
        dy = targetWorld.y - (bounds.yMin + this.dragBoxGrabOffset.y);
      }
      if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) {
        selectedBox.move(dx, dy);
        this.dragDidMutate = true;
      }
    }
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.jigsaw) return;
    this.invalidateSceneCache();
    const posDev = this.getDevicePos(e);
    const posWorld = this.deviceToWorld(posDev);

    if (e.button === 0) {
      this.leftDown = true;
      this.jigsaw.unselectBox();
      this.clearDragAnchor();
      this.pendingDragSnapshot = null;
      this.dragDidMutate = false;
      if (e.shiftKey) {
        this.jigsaw.toggleSelectionIfHit(posWorld);
      } else {
        const before = this.jigsaw.captureState();
        this.jigsaw.select(posWorld);
        if (!this.jigsaw.selected) {
          this.jigsaw.unselectAll();
          this.jigsaw.selectBox(posWorld);
        }
        if (this.jigsaw.selected || this.jigsaw.selectedBox) {
          this.captureDragAnchor(posWorld);
          this.pendingDragSnapshot = before;
          this.clearWheelUndoCoalescing();
        }
      }
      this.selectStart = { ...posDev };
      this.selectEnd = { ...posDev };
    } else if (e.button === 2) {
      this.rightDown = true;
      this.suppressNextContextMenu = true;
      if (this.jigsaw.selected || this.jigsaw.selectedBox) {
        this.moveDraggedToWorld(posWorld, 0, 0);
      }
    } else if (e.button === 1) {
      e.preventDefault();
      const hitBadgeBoxId = this.jigsaw.hitBoxBadge(posWorld);
      if (hitBadgeBoxId !== null) {
        this.toggleDropTargetBox(hitBadgeBoxId);
        this.lastPosDevice = posDev;
        return;
      }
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

    // Sync button state with the browser's live bitmask in case a mouseup was missed
    // while the pointer was outside the window.
    if (this.rightDown && (e.buttons & 2) === 0) {
      this.rightDown = false;
      this.suppressNextContextMenu = false;
    }
    if ((this.leftDown && (e.buttons & 1) === 0) || (this.middleDown && (e.buttons & 4) === 0)) {
      this.finishPointerDrag(e);
      this.lastPosDevice = posDev;
      return;
    }

    const inv = this.viewMatrix.clone();
    inv.invert();
    this.mousePosWorld = inv.transformPoint(posDev);
    const lastWorld = inv.transformPoint(this.lastPosDevice);

    const selected = this.jigsaw.selected;
    const selectedBox = this.jigsaw.selectedBox;

    if (this.rightDown) {
      this.tdx = 0;
      this.tdy = 0;
      this.stopAutoScroll();
      const panDx = posDev.x - this.lastPosDevice.x;
      const panDy = posDev.y - this.lastPosDevice.y;
      if (panDx !== 0 || panDy !== 0) {
        this.viewMatrix.translate(panDx, panDy, 'append');
      }
      this.mousePosWorld = this.deviceToWorld(posDev);
      if (selected || selectedBox) {
        const clampedDev = this.clampToCanvas(posDev);
        this.moveDraggedToWorld(this.deviceToWorld(clampedDev), 0, 0);
      }
      this.lastPosDevice = posDev;
      this.draw();
      return;
    }

    if (!selected || e.ctrlKey) {
      if (this.leftDown && !e.shiftKey && !this.middleDown && selectedBox && !e.ctrlKey) {
        this.updateEdgeAutoScroll(posDev);
        const clampedDev = this.clampToCanvas(posDev);
        const targetWorld = inv.transformPoint(clampedDev);
        const dx = targetWorld.x - lastWorld.x;
        const dy = targetWorld.y - lastWorld.y;
        this.moveDraggedToWorld(targetWorld, dx, dy);
        this.lastPosDevice = posDev;
        this.draw();
        return;
      }

      this.tdx = 0;
      this.tdy = 0;
      this.stopAutoScroll();
      if (this.leftDown || this.middleDown) {
        if (e.shiftKey || this.middleDown) {
          this.selectEnd = posDev;
        } else {
          this.moveAll(posDev.x - this.lastPosDevice.x, posDev.y - this.lastPosDevice.y, e.ctrlKey);
        }
        this.draw();
      }
      this.lastPosDevice = posDev;
      return;
    }

    this.updateEdgeAutoScroll(posDev);

    const clampedDev = this.clampToCanvas(posDev);
    const targetWorld = inv.transformPoint(clampedDev);
    const dx = targetWorld.x - lastWorld.x;
    const dy = targetWorld.y - lastWorld.y;
    this.moveDraggedToWorld(targetWorld, dx, dy);

    this.lastPosDevice = posDev;
    this.draw();
  }

  private onDocumentMouseLeave(e: MouseEvent): void {
    if (!this.jigsaw || this.rightDown || !this.leftDown) return;
    if (!this.jigsaw.selected && !this.jigsaw.selectedBox) return;

    const posDev = this.getDevicePos(e);
    const margin = 15;
    if (posDev.x <= margin) this.tdx = margin;
    else if (posDev.x >= this.canvasCssWidth - margin) this.tdx = -margin;
    else this.tdx = 0;

    if (posDev.y <= margin) this.tdy = margin;
    else if (posDev.y >= this.canvasCssHeight - margin) this.tdy = -margin;
    else this.tdy = 0;

    const clampedDev = this.clampToCanvas(posDev);
    this.moveDraggedToWorld(this.deviceToWorld(clampedDev), 0, 0);
    this.lastPosDevice = posDev;
    this.updateAutoScroll();
    this.draw();
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 2) {
      this.rightDown = false;
      window.setTimeout(() => {
        this.suppressNextContextMenu = false;
      }, 0);
      return;
    }
    this.finishPointerDrag(e);
  }

  private finishPointerDrag(e: MouseEvent): void {
    this.tdx = 0;
    this.tdy = 0;
    this.stopAutoScroll();
    this.invalidateSceneCache();
    this.clearDragAnchor();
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
      const movedToDropBox =
        this.dropTargetBoxId !== null &&
        !e.ctrlKey &&
        this.jigsaw.moveToBox(this.jigsaw.selected, this.dropTargetBoxId);
      const matched = !movedToDropBox && this.jigsaw.checkMatch();
      if (movedToDropBox || matched) {
        this.dragDidMutate = true;
      }
      this.jigsaw.unselectTile();
    }
    if (this.jigsaw.selectedBox) {
      this.jigsaw.unselectBox();
    }
    if (this.pendingDragSnapshot && this.dragDidMutate) {
      this.pushUndoSnapshot(this.pendingDragSnapshot);
    }
    this.pendingDragSnapshot = null;
    this.dragDidMutate = false;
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

    if (this.jigsaw.selected && this.pendingDragSnapshot) {
      this.dragDidMutate = true;
    } else {
      if (this.wheelUndoGroup !== selected) {
        this.pushUndoSnapshot(this.jigsaw.captureState());
        this.wheelUndoGroup = selected;
      }
      window.clearTimeout(this.wheelUndoTimer);
      this.wheelUndoTimer = window.setTimeout(() => {
        this.wheelUndoGroup = null;
        this.wheelUndoTimer = undefined;
      }, 500);
    }

    selected.rotate(posWorld.x, posWorld.y, (delta / -120) * (360 / 32));
    if (!this.jigsaw.selected) this.invalidateSceneCache();
    this.markDirty();
    this.draw();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 's') {
        if (this.jigsaw) {
          e.preventDefault();
          void this.saveCurrentPuzzleManual();
        }
        return;
      }
      const isTextTarget =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement;
      if (!isTextTarget && !this.isAnyModalOpen() && this.jigsaw) {
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) this.performRedo();
          else this.performUndo();
          return;
        }
        if (key === 'y' && !e.shiftKey) {
          e.preventDefault();
          this.performRedo();
          return;
        }
      }
    }

    if (e.key === 'F1') {
      e.preventDefault();
      if (this.helpModal.isOpen()) this.helpModal.close();
      else this.helpModal.open();
      return;
    }

    if (
      e.key === '?' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement)
    ) {
      e.preventDefault();
      this.helpModal.open();
      return;
    }

    if (e.key === 'Escape') {
      const pathModal = document.getElementById('modal-path');
      if (pathModal && !pathModal.classList.contains('hidden')) {
        pathModal.classList.add('hidden');
        this.newPuzzleModal.refreshPiecesPreview();
        return;
      }
      const hadOpenModal = ['#modal-new', '#modal-library', '#modal-jgw-image', '#modal-colors', '#modal-help', '#background-popover', '#sound-popover'].some((sel) => {
        const el = document.querySelector(sel);
        return Boolean(el && !el.classList.contains('hidden'));
      });
      this.newPuzzleModal.close();
      this.libraryModal.close();
      this.helpModal.close();
      this.closeJgwImageModal();
      document.getElementById('modal-colors')?.classList.add('hidden');
      this.closeBackgroundPopover();
      this.closeSoundPopover();
      if (!hadOpenModal && this.dropTargetBoxId !== null) {
        this.setDropTargetBox(null);
      }
      return;
    }

    if (!this.jigsaw) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key >= '0' && e.key <= '9') {
      const box = parseInt(e.key, 10);
      this.clearWheelUndoCoalescing();
      const before = this.jigsaw.captureState();
      if (this.jigsaw.moveToBoxAt(this.mousePosWorld, box)) {
        this.pushUndoSnapshot(before);
        this.invalidateSceneCache();
        this.markDirty();
        this.draw();
      }
    }
  }

  private moveAll(tdx: number, tdy: number, ctrlKey: boolean): void {
    this.viewMatrix.translate(tdx, tdy, 'append');
    const mtdx = tdx / this.viewMatrix.m11;
    const mtdy = tdy / this.viewMatrix.m22;
    if (this.jigsaw?.selected && !ctrlKey) {
      if (this.jigsaw.selected.isSelected) this.jigsaw.moveSelectedTileGroups(-mtdx, -mtdy);
      else this.jigsaw.moveSelectedTileGroup(-mtdx, -mtdy);
      if (tdx !== 0 || tdy !== 0) this.dragDidMutate = true;
    } else if (this.jigsaw?.selectedBox && !ctrlKey) {
      this.jigsaw.selectedBox.move(-mtdx, -mtdy);
      if (tdx !== 0 || tdy !== 0) this.dragDidMutate = true;
    }
  }

  private updateEdgeAutoScroll(posDev: Point): void {
    const margin = 15;
    if (posDev.x < margin) this.tdx = Math.min(margin, margin - posDev.x);
    else if (posDev.x > this.canvasCssWidth - margin) this.tdx = Math.max(-margin, this.canvasCssWidth - margin - posDev.x);
    else this.tdx = 0;

    if (posDev.y < margin) this.tdy = Math.min(margin, margin - posDev.y);
    else if (posDev.y > this.canvasCssHeight - margin) this.tdy = Math.max(-margin, this.canvasCssHeight - margin - posDev.y);
    else this.tdy = 0;
    this.updateAutoScroll();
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
    if ((!this.jigsaw?.selected && !this.jigsaw?.selectedBox) || (Math.abs(this.tdx) < 1e-6 && Math.abs(this.tdy) < 1e-6)) {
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
    if (this.contextLost || this.gl.isContextLost()) return;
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
      const context = new RenderContext(gl, proj, view, width, height, viewBounds, inv);

      const liftedGroups = this.jigsaw.getLiftedGroups();
      const isAutoScrolling = Math.abs(this.tdx) >= 1e-6 || Math.abs(this.tdy) >= 1e-6;
      const canUseCache = liftedGroups.size > 0 && !this.rightDown && !isAutoScrolling;

      if (canUseCache && this.ensureSceneCache(this.canvas.width, this.canvas.height)) {
        const k = this.cacheKeyCurrent;
        const vm = this.viewMatrix;
        k[0] = this.canvas.width; k[1] = this.canvas.height;
        k[2] = vm.m11; k[3] = vm.m12; k[4] = vm.m21; k[5] = vm.m22; k[6] = vm.dx; k[7] = vm.dy;
        k[8] = this.showCutLines ? 1 : 0;
        k[9] = Settings.instance.drawBoundings ? 1 : 0;
        k[10] = liftedGroups.size;
        let keyMatches = this.cacheValid;
        for (let i = 0; keyMatches && i < k.length; i++) keyMatches = k[i] === this.cacheKey[i];
        if (!keyMatches) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.cacheMsaaFbo ?? this.cacheResolveFbo);
          gl.viewport(0, 0, this.canvas.width, this.canvas.height);
          this.jigsaw.drawStaticForeground(context, this.showCutLines, liftedGroups, true);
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
        this.jigsaw.drawBackgroundLayer(context, this.showImage, this.showBoxBackground);
        PrimitiveRenderer.drawFullscreenTexture(gl, this.cacheResolveColorTex!, true);
        this.jigsaw.drawDynamicOverlay(context, this.showCutLines, this.showConnections, liftedGroups);
      } else {
        this.cacheValid = false;
        this.jigsaw.drawBackgroundLayer(context, this.showImage, this.showBoxBackground);
        this.jigsaw.drawStaticForeground(context, this.showCutLines, liftedGroups, false);
        this.jigsaw.drawDynamicOverlay(context, this.showCutLines, this.showConnections, liftedGroups);
      }
    } else {
      BackgroundRenderer.drawSurface(gl, width, height);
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

    addColorRow('Hintergrund / Bild-Deckkraft', () => Settings.instance.backColor, (c) => {
      const prev = Settings.instance.backColor;
      const rgbChanged = c.r !== prev.r || c.g !== prev.g || c.b !== prev.b;
      Settings.instance.backColor = c;
      if (rgbChanged && Settings.instance.backgroundPreset !== 'solid') {
        Settings.instance.backgroundPreset = 'solid';
      }
      if (rgbChanged) this.markDirty();
      this.refreshBackgroundPopover();
    });
    for (let i = 1; i <= 9; i++) {
      const idx = i;
      addColorRow(`Box ${idx}`, () => Settings.instance.getBoxColor(idx), (c) => Settings.instance.setBoxColor(idx, c));
    }

    const resetBtn = document.getElementById('btn-colors-reset');
    if (resetBtn) {
      resetBtn.onclick = () => {
        Settings.instance.resetBoxColors();
        this.openColorsModal();
        this.draw();
      };
    }

    document.getElementById('modal-colors')!.classList.remove('hidden');
  }

  // --- Background Surface Popover ---
  private initBackgroundPopover(): void {
    const btn = document.getElementById('btn-background')!;
    const popover = document.getElementById('background-popover')!;
    const closeBtn = document.getElementById('btn-bg-close')!;
    const solidColorInp = document.getElementById('bg-solid-color') as HTMLInputElement;
    const chkVignette = document.getElementById('chk-bg-vignette') as HTMLInputElement;
    const chkAuto = document.getElementById('chk-bg-autocontrast') as HTMLInputElement;
    const btnAutoNow = document.getElementById('btn-bg-auto-now') as HTMLButtonElement;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (popover.classList.contains('hidden')) {
        this.openBackgroundPopover();
      } else {
        this.closeBackgroundPopover();
      }
    });

    closeBtn.addEventListener('click', () => this.closeBackgroundPopover());

    document.addEventListener('pointerdown', (e) => {
      if (popover.classList.contains('hidden')) return;
      const target = e.target as Node | null;
      if (target && (popover.contains(target) || btn.contains(target))) return;
      this.closeBackgroundPopover();
    });

    solidColorInp.addEventListener('input', () => {
      const prevA = Settings.instance.backColor.a;
      Settings.instance.backColor = hexToColor(solidColorInp.value, prevA);
      Settings.instance.backgroundPreset = 'solid';
      this.markDirty();
      this.refreshBackgroundPopover();
      this.draw();
    });

    chkVignette.addEventListener('change', () => {
      Settings.instance.backgroundVignette = chkVignette.checked;
      this.draw();
    });

    chkAuto.addEventListener('change', () => {
      Settings.instance.autoContrastBackground = chkAuto.checked;
    });

    btnAutoNow.addEventListener('click', () => {
      if (!this.jigsaw) return;
      const { presetId, stats } = recommendBackgroundPresetForImage(this.jigsaw.image);
      Settings.instance.backgroundPreset = presetId;
      const preset = getBackgroundPreset(presetId);
      const hintEl = document.getElementById('bg-auto-hint');
      if (hintEl) {
        const lumaPct = Math.round(stats.meanLuminance * 100);
        hintEl.textContent = `Bildhelligkeit ${lumaPct} % → ${preset.label} gewählt`;
      }
      this.markDirty();
      this.refreshBackgroundPopover();
      this.draw();
    });

    this.refreshBackgroundPopover();
  }

  private openBackgroundPopover(): void {
    this.closeSoundPopover();
    const hintEl = document.getElementById('bg-auto-hint');
    if (hintEl) hintEl.textContent = '';
    this.refreshBackgroundPopover();
    document.getElementById('background-popover')?.classList.remove('hidden');
  }

  private closeBackgroundPopover(): void {
    document.getElementById('background-popover')?.classList.add('hidden');
  }

  private refreshBackgroundPopover(): void {
    const grid = document.getElementById('bg-preset-grid');
    if (!grid) return;
    const settings = Settings.instance;
    const activeId = settings.backgroundPreset;

    grid.innerHTML = '';
    for (const preset of BACKGROUND_PRESETS) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bg-preset-card' + (preset.id === activeId ? ' active' : '');
      card.title = preset.description;

      const swatch = document.createElement('span');
      swatch.className = 'bg-preset-swatch';
      swatch.style.background =
        preset.id === 'solid' ? colorToHex(settings.backColor) : preset.swatchCss;

      const label = document.createElement('span');
      label.className = 'bg-preset-name';
      label.textContent = preset.label;

      card.appendChild(swatch);
      card.appendChild(label);
      card.addEventListener('click', () => {
        settings.backgroundPreset = preset.id;
        const hintEl = document.getElementById('bg-auto-hint');
        if (hintEl) hintEl.textContent = '';
        this.markDirty();
        this.refreshBackgroundPopover();
        this.draw();
      });
      grid.appendChild(card);
    }

    const solidRow = document.getElementById('bg-solid-row');
    const solidColorInp = document.getElementById('bg-solid-color') as HTMLInputElement | null;
    if (solidRow) solidRow.classList.toggle('hidden', activeId !== 'solid');
    if (solidColorInp) solidColorInp.value = colorToHex(settings.backColor);

    const chkVignette = document.getElementById('chk-bg-vignette') as HTMLInputElement | null;
    const chkAuto = document.getElementById('chk-bg-autocontrast') as HTMLInputElement | null;
    const btnAutoNow = document.getElementById('btn-bg-auto-now') as HTMLButtonElement | null;

    if (chkVignette) chkVignette.checked = settings.backgroundVignette;
    if (chkAuto) chkAuto.checked = settings.autoContrastBackground;
    if (btnAutoNow) btnAutoNow.disabled = !this.jigsaw;
  }

  // --- Click Sound Control & Popover ---
  private lastAudibleClickVolume = 1;

  private initSoundControl(): void {
    const segment = document.getElementById('sound-segment')!;
    const btnMute = document.getElementById('btn-sound-mute') as HTMLButtonElement;
    const btnVolume = document.getElementById('btn-sound-volume') as HTMLButtonElement;
    const popover = document.getElementById('sound-popover')!;
    const closeBtn = document.getElementById('btn-sound-close')!;
    const chkEnabled = document.getElementById('chk-sound-enabled') as HTMLInputElement;
    const slider = document.getElementById('sound-volume-slider') as HTMLInputElement;
    const btnTest = document.getElementById('btn-sound-test') as HTMLButtonElement;

    if (Settings.instance.clickVolume > 0) {
      this.lastAudibleClickVolume = Settings.instance.clickVolume;
    }

    const setSoundEnabled = (enabled: boolean) => {
      if (enabled) {
        Settings.instance.clickMuted = false;
        if (Settings.instance.clickVolume <= 0) {
          Settings.instance.clickVolume = this.lastAudibleClickVolume > 0 ? this.lastAudibleClickVolume : 0.5;
        }
      } else {
        if (Settings.instance.clickVolume > 0) {
          this.lastAudibleClickVolume = Settings.instance.clickVolume;
        }
        Settings.instance.clickMuted = true;
      }
      this.refreshSoundUI();
    };

    btnMute.addEventListener('click', (e) => {
      e.stopPropagation();
      setSoundEnabled(Settings.instance.effectiveClickVolume <= 0);
    });

    btnVolume.addEventListener('click', (e) => {
      e.stopPropagation();
      if (popover.classList.contains('hidden')) {
        this.openSoundPopover();
      } else {
        this.closeSoundPopover();
      }
    });

    closeBtn.addEventListener('click', () => this.closeSoundPopover());

    document.addEventListener('pointerdown', (e) => {
      if (popover.classList.contains('hidden')) return;
      const target = e.target as Node | null;
      if (target && (popover.contains(target) || segment.contains(target))) return;
      this.closeSoundPopover();
    });

    chkEnabled.addEventListener('change', () => {
      setSoundEnabled(chkEnabled.checked);
    });

    slider.addEventListener('input', () => {
      const val = Number(slider.value) / 100;
      Settings.instance.clickVolume = val;
      if (val > 0) {
        this.lastAudibleClickVolume = val;
        Settings.instance.clickMuted = false;
      }
      this.refreshSoundUI();
    });

    slider.addEventListener('change', () => {
      if (Settings.instance.effectiveClickVolume > 0) {
        Sound.click();
      }
    });

    btnTest.addEventListener('click', () => {
      Sound.click();
    });

    this.refreshSoundUI();
  }

  private openSoundPopover(): void {
    this.closeBackgroundPopover();
    this.refreshSoundUI();
    const segment = document.getElementById('sound-segment');
    const popover = document.getElementById('sound-popover');
    const btnVolume = document.getElementById('btn-sound-volume');
    if (segment && popover) {
      const rect = segment.getBoundingClientRect();
      const rightOffset = Math.max(12, Math.round(window.innerWidth - rect.right));
      popover.style.right = `${rightOffset}px`;
      popover.style.top = `${Math.round(rect.bottom + 6)}px`;
    }
    popover?.classList.remove('hidden');
    btnVolume?.setAttribute('aria-expanded', 'true');
  }

  private closeSoundPopover(): void {
    document.getElementById('sound-popover')?.classList.add('hidden');
    document.getElementById('btn-sound-volume')?.setAttribute('aria-expanded', 'false');
  }

  private refreshSoundUI(): void {
    const segment = document.getElementById('sound-segment');
    const btnMute = document.getElementById('btn-sound-mute') as HTMLButtonElement | null;
    const labelEl = document.getElementById('sound-volume-label');
    const chkEnabled = document.getElementById('chk-sound-enabled') as HTMLInputElement | null;
    const slider = document.getElementById('sound-volume-slider') as HTMLInputElement | null;
    const pctEl = document.getElementById('sound-popover-pct');
    const btnTest = document.getElementById('btn-sound-test') as HTMLButtonElement | null;

    const settings = Settings.instance;
    const eff = settings.effectiveClickVolume;
    const isMuted = eff <= 0;
    const effPct = Math.round(eff * 100);
    const savedPct = Math.round(settings.clickVolume * 100);

    if (segment) {
      segment.classList.toggle('is-muted', isMuted);
      segment.classList.toggle('is-low', !isMuted && eff < 0.5);
    }
    if (btnMute) {
      btnMute.setAttribute('aria-pressed', String(isMuted));
      btnMute.title = isMuted
        ? 'Klickton beim Zusammenfügen einschalten'
        : 'Klickton beim Zusammenfügen stummschalten';
    }
    if (labelEl) {
      labelEl.textContent = isMuted ? 'Aus' : `${effPct} %`;
    }
    if (chkEnabled) {
      chkEnabled.checked = !isMuted;
    }
    if (slider) {
      slider.value = String(settings.clickMuted ? savedPct : effPct);
      slider.classList.toggle('is-muted', isMuted);
    }
    if (pctEl) {
      pctEl.textContent = isMuted ? 'Aus' : `${effPct} %`;
    }
    if (btnTest) {
      btnTest.disabled = isMuted;
    }
  }
}

new JigsawApp();
