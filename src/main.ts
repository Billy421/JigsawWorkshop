import './style.css';
import { AutoSaveController } from './app/AutoSaveController';
import {
  isValidBackgroundPresetId,
  recommendBackgroundPresetForImage,
} from './core/Background';
import { Bounds } from './core/Bounds';
import { Box, DEFAULT_BOX_COUNT, getBoxLabel, MAX_BOX_COUNT, parseBoxKey } from './core/Box';
import { CompletionCelebration, LightSweepState } from './core/CompletionCelebration';
import { Jigsaw, JigsawStateSnapshot, PuzzleImageSource, resizeImageIfTooBig } from './core/Jigsaw';
import { Settings } from './core/Settings';
import { Sound } from './core/Sound';
import { Tile } from './core/Tile';
import { TileGroup } from './core/TileGroup';
import { UndoHistory } from './core/UndoHistory';
import { fillBirchWoodBackground } from './core/ForegroundSegmenter';
import { computeCropSourceRect, scaleNormalizedOutline } from './core/PuzzleShapes';
import { hasUrlOption } from './core/UrlOptions';
import { TilePathMethod } from './core/TilePathMethod';
import {
  Color,
  Matrix2D,
  Point,
  isLightColor,
  mat4Multiply,
  mat4OrthoOffCenter,
  mat4Translation,
  rgba,
} from './core/types';
import { BackgroundRenderer } from './gl/BackgroundRenderer';
import { JigsawRenderer } from './gl/JigsawRenderer';
import { PrimitiveRenderer } from './gl/PrimitiveRenderer';
import { RenderContext } from './gl/RenderContext';
import { SceneCache } from './gl/SceneCache';
import {
  blobToImage,
  calculateProgress,
  generateId,
  prepareImageForStorage,
  sanitizeFileName,
} from './storage/ImageUtils';
import { exportPuzzleBundle, importPuzzleBundle } from './storage/PuzzleBundle';
import { IndexedDbPuzzleRepository } from './storage/PuzzleRepository';
import { PuzzleBackgroundConfig, StoredImage, StoredPuzzleMeta, ViewMatrixTuple } from './storage/types';
import { BackgroundPopover } from './ui/BackgroundPopover';
import { BoxPreviewPopover } from './ui/BoxPreviewPopover';
import { ColorsModal } from './ui/ColorsModal';
import { DisplayPopover } from './ui/DisplayPopover';
import { buildDropTargetCursorCss } from './ui/DropTargetCursor';
import { HelpModal } from './ui/HelpModal';
import { LibraryModal } from './ui/LibraryModal';
import { CreatePuzzleRequest, NewPuzzleModal } from './ui/NewPuzzleModal';
import { PathEditorModal } from './ui/PathEditorModal';
import { PerfOverlay } from './ui/PerfOverlay';
import { SoundPopover } from './ui/SoundPopover';

class JigsawApp {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private maxTextureSize = 2048;
  private contextLost = false;
  private loseContextExt: WEBGL_lose_context | null = null;
  private lostForPageHide = false;
  private contextLostEventFired = false;
  private pendingRestoreOnLost = false;
  private pageShowRestoreTimer: number | undefined;

  private jigsaw: Jigsaw | null = null;
  private jigsawRenderer: JigsawRenderer | null = null;
  private viewMatrix = new Matrix2D();

  // Storage & UI Modals
  private readonly repo = new IndexedDbPuzzleRepository();
  private autoSave!: AutoSaveController;
  private newPuzzleModal!: NewPuzzleModal;
  private libraryModal!: LibraryModal;
  private helpModal!: HelpModal;
  private pathEditorModal!: PathEditorModal;
  private colorsModal!: ColorsModal;
  private displayPopover!: DisplayPopover;
  private backgroundPopover!: BackgroundPopover;
  private soundPopover!: SoundPopover;
  private boxPreviewPopover!: BoxPreviewPopover;
  private currentPuzzleId: string | null = null;
  private currentPuzzleMeta: StoredPuzzleMeta | null = null;
  private currentStoredImage: StoredImage | null = null;
  private pendingJgwImport: { fileName: string; buffer: ArrayBuffer } | null = null;
  private jgwModalThumbUrls: string[] = [];
  private recentThumbUrls: string[] = [];
  private dragCounter = 0;

  // Undo / Redo state
  private readonly undoHistory = new UndoHistory<JigsawStateSnapshot>(1000);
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
  private selectStart: Point = { x: 0, y: 0 };
  private selectEnd: Point = { x: 0, y: 0 };
  private tdx = 0;
  private tdy = 0;
  private autoScrollRafId: number | null = null;
  private autoScrollLastTime = 0;
  private canvasCssWidth = 0;
  private canvasCssHeight = 0;

  // Offscreen FBO cache for static scene while dragging a piece
  private static readonly SCENE_CACHE_HIDDEN_DISPOSE_MS = 10_000;
  private readonly sceneCache = new SceneCache();
  private sceneCacheHiddenTimer: number | undefined;
  private readonly groupCacheIds = new WeakMap<TileGroup, number>();
  private nextGroupCacheId = 1;

  // Lift / settle animation state (purely visual; never mutates tile matrices)
  private readonly settlingGroups = new Set<TileGroup>();
  private settlingBox: Box | null = null;
  private liftStartTime = 0;
  private liftStartValue = 0;
  private liftTargetValue = 0;
  private liftCurrentValue = 0;
  private liftPivotWorld: Point | null = null;
  private completionCelebration: CompletionCelebration | null = null;

  // Frame scheduling (coalesces multiple input events into one draw per display frame)
  private drawRafId: number | null = null;

  // Optional performance overlay (enabled with ?perf)
  private perfOverlay: PerfOverlay | null = null;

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
  private dropOverlay = document.getElementById('drop-overlay')!;
  private boxButtonsContainer = document.getElementById('box-buttons')!;
  private lastBoxButtonsKey = '';
  private lastDropTargetCursorKey = '';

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
    this.loseContextExt = gl.getExtension('WEBGL_lose_context');
    this.initGlState();
    if (hasUrlOption('perf')) this.perfOverlay = new PerfOverlay(gl);
    document.body.classList.toggle('cheat-mode', hasUrlOption('cheat'));
    Settings.instance.drawBoundings = hasUrlOption('debug');

    this.autoSave = new AutoSaveController(this.repo, {
      getJigsaw: () => this.jigsaw,
      getCurrentPuzzleId: () => this.currentPuzzleId,
      getCurrentPuzzleMeta: () => this.currentPuzzleMeta,
      setCurrentPuzzleMeta: (meta) => {
        this.currentPuzzleMeta = meta;
      },
      getViewMatrixTuple: () => this.getViewMatrixTuple(),
      getCurrentBackgroundConfig: () => this.getCurrentBackgroundConfig(),
      isPointerActive: () => this.leftDown || this.rightDown || this.middleDown,
    });

    this.pathEditorModal = new PathEditorModal({
      onClosed: () => this.newPuzzleModal.refreshPiecesPreview(),
      onDownload: (blob, fileName) => this.triggerDownload(blob, fileName),
    });
    this.colorsModal = new ColorsModal({
      onChanged: () => this.draw(),
      onBackgroundColorChanged: (rgbChanged) => {
        if (rgbChanged) this.autoSave.markDirty();
        this.backgroundPopover.refresh();
      },
      getBoxCount: () => this.jigsaw?.boxesOrdered.length ?? DEFAULT_BOX_COUNT,
    });
    this.displayPopover = new DisplayPopover({
      onBeforeOpen: () => {
        this.backgroundPopover.close();
        this.soundPopover.close();
        this.boxPreviewPopover.hide();
      },
      onDisplayChanged: (dirty) => {
        this.showCutLines = Settings.instance.showCutLines;
        if (dirty) this.autoSave.markDirty();
        if (!Settings.instance.liftAnimation) this.clearLiftAnimation();
        this.invalidateSceneCache();
        this.draw();
      },
      getShowBoxBackground: () => this.showBoxBackground,
      setShowBoxBackground: (show) => { this.showBoxBackground = show; },
    });
    this.backgroundPopover = new BackgroundPopover({
      onBeforeOpen: () => {
        this.displayPopover.close();
        this.soundPopover.close();
        this.boxPreviewPopover.hide();
      },
      onChanged: (dirty) => {
        if (dirty) this.autoSave.markDirty();
        this.invalidateSceneCache();
        this.draw();
      },
      getActiveImage: () => this.jigsaw?.getPreviewImage() ?? null,
    });
    this.soundPopover = new SoundPopover({
      onBeforeOpen: () => {
        this.displayPopover.close();
        this.backgroundPopover.close();
        this.boxPreviewPopover.hide();
      },
      getClickStyle: () => (this.jigsaw?.isWoodFinish ? 'wood' : 'cardboard'),
    });
    this.boxPreviewPopover = new BoxPreviewPopover({
      getJigsaw: () => this.jigsaw,
      getDropTargetBoxId: () => this.dropTargetBoxId,
      getShowBoxBackground: () => this.showBoxBackground,
    });

    this.newPuzzleModal = new NewPuzzleModal(
      this.repo,
      this.maxTextureSize,
      (req) => this.createAndStorePuzzle(req),
      () => this.pathEditorModal.open()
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

  private releaseGpuForPageHide(): void {
    if (this.pageShowRestoreTimer !== undefined) {
      window.clearTimeout(this.pageShowRestoreTimer);
      this.pageShowRestoreTimer = undefined;
    }
    if (this.drawRafId !== null) {
      window.cancelAnimationFrame(this.drawRafId);
      this.drawRafId = null;
    }
    this.stopAutoScroll();
    this.clearLiftAnimation();
    this.disposeSceneCache();
    this.cancelCompletionCelebration(false);
    this.jigsawRenderer?.dispose();
    this.jigsaw?.dispose();
    if (!this.gl.isContextLost()) {
      PrimitiveRenderer.dispose(this.gl);
      BackgroundRenderer.dispose(this.gl);
      Tile.disposeContext(this.gl);
      Box.disposeContext(this.gl);
    } else {
      PrimitiveRenderer.resetContext();
      BackgroundRenderer.resetContext();
      Tile.resetContext();
      Box.resetContext();
    }
    this.canvas.width = 1;
    this.canvas.height = 1;
    this.contextLost = true;
    if (this.loseContextExt && !this.gl.isContextLost()) {
      this.lostForPageHide = true;
      this.contextLostEventFired = false;
      this.pendingRestoreOnLost = false;
      this.loseContextExt.loseContext();
    }
  }

  private onPageShowPersisted(): void {
    this.resizeCanvas();
    if (this.lostForPageHide) {
      if (this.contextLostEventFired) {
        this.restoreGpuAfterPageHide();
      } else {
        this.pendingRestoreOnLost = true;
      }
    } else if (this.contextLost) {
      this.onWebGLContextRestored();
    }
  }

  private restoreGpuAfterPageHide(): void {
    if (!this.lostForPageHide) return;
    if (this.gl.isContextLost()) {
      this.loseContextExt?.restoreContext();
    } else {
      this.onWebGLContextRestored();
    }
  }

  private onWebGLContextLost(e: Event): void {
    e.preventDefault();
    this.contextLost = true;
    this.contextLostEventFired = true;
    if (this.drawRafId !== null) {
      window.cancelAnimationFrame(this.drawRafId);
      this.drawRafId = null;
    }
    this.stopAutoScroll();
    this.clearLiftAnimation();
    this.disposeSceneCache();
    this.cancelCompletionCelebration(false);
    this.jigsawRenderer?.dispose();
    this.jigsaw?.dispose();
    PrimitiveRenderer.resetContext();
    BackgroundRenderer.resetContext();
    Tile.resetContext();
    Box.resetContext();
    if (this.pendingRestoreOnLost) {
      this.pendingRestoreOnLost = false;
      this.pageShowRestoreTimer = window.setTimeout(() => {
        this.pageShowRestoreTimer = undefined;
        this.restoreGpuAfterPageHide();
      }, 0);
    }
  }

  private onWebGLContextRestored(): void {
    if (this.pageShowRestoreTimer !== undefined) {
      window.clearTimeout(this.pageShowRestoreTimer);
      this.pageShowRestoreTimer = undefined;
    }
    this.contextLost = false;
    this.lostForPageHide = false;
    this.contextLostEventFired = false;
    this.pendingRestoreOnLost = false;
    if (this.canvas.width <= 1 || this.canvas.height <= 1) {
      this.resizeCanvas();
    }
    this.initGlState();
    this.invalidateSceneCache();
    if (this.jigsaw && !this.jigsaw.image && this.currentStoredImage) {
      const targetJigsaw = this.jigsaw;
      const blob = this.currentStoredImage.blob;
      void blobToImage(blob).then((img) => {
        if (this.jigsaw !== targetJigsaw || this.contextLost || this.gl.isContextLost()) return;
        const src = resizeImageIfTooBig(img, this.maxTextureSize);
        targetJigsaw.restoreFullImage(src);
        this.cancelCompletionCelebration(false);
    this.jigsawRenderer?.dispose();
        this.invalidateSceneCache();
        this.draw();
      }).catch(() => {});
    }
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

  private initUI(): void {
    const chkImage = document.getElementById('chk-image') as HTMLInputElement;
    const chkConnections = document.getElementById('chk-connections') as HTMLInputElement;

    chkImage.addEventListener('change', () => { this.showImage = chkImage.checked; this.draw(); });
    chkConnections.addEventListener('change', () => { this.showConnections = chkConnections.checked; this.draw(); });

    document.getElementById('btn-new')!.addEventListener('click', () => this.newPuzzleModal.open('local'));
    document.getElementById('btn-empty-new')!.addEventListener('click', () => this.newPuzzleModal.open('local'));
    document.getElementById('btn-empty-stock')!.addEventListener('click', () => this.newPuzzleModal.open('stock'));
    document.getElementById('btn-empty-sample')!.addEventListener('click', () => {
      void this.newPuzzleModal.loadBuiltInSample();
    });

    const openLibrary = () => {
      void this.autoSave.flush().then(() => this.libraryModal.open('puzzles'));
    };
    document.getElementById('btn-library')!.addEventListener('click', openLibrary);
    document.getElementById('btn-empty-library')!.addEventListener('click', openLibrary);

    const openHelp = () => this.helpModal.open();
    document.getElementById('btn-help')!.addEventListener('click', openHelp);
    document.getElementById('btn-empty-help')!.addEventListener('click', openHelp);

    this.btnUndo.addEventListener('click', () => this.performUndo());
    this.btnRedo.addEventListener('click', () => this.performRedo());

    document.getElementById('btn-view-all')!.addEventListener('click', () => {
      this.cancelCompletionCelebration(true);
      this.viewAll();
      this.draw();
    });
    document.getElementById('btn-view-1to1')!.addEventListener('click', () => {
      this.cancelCompletionCelebration(true);
      this.view1To1();
      this.draw();
    });

    document.getElementById('btn-hint')!.addEventListener('click', () => {
      this.cancelCompletionCelebration(true);
      this.jigsaw?.hint();
      this.draw();
    });
    document.getElementById('btn-edges')!.addEventListener('click', () => {
      if (!this.jigsaw) return;
      this.cancelCompletionCelebration(true);
      this.clearWheelUndoCoalescing();
      const before = this.jigsaw.captureState();
      if (this.jigsaw.moveEdgeTilesToBox(9)) {
        this.pushUndoSnapshot(before);
        this.invalidateSceneCache();
        this.autoSave.markDirty();
        this.draw();
      }
    });
    document.getElementById('btn-unrotate')!.addEventListener('click', () => {
      if (!this.jigsaw) return;
      this.cancelCompletionCelebration(true);
      this.clearWheelUndoCoalescing();
      const before = this.jigsaw.captureState();
      if (this.jigsaw.unrotateTiles()) {
        this.pushUndoSnapshot(before);
        this.invalidateSceneCache();
        this.autoSave.markDirty();
        this.draw();
      }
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

    document.getElementById('btn-path-editor')!.addEventListener('click', () => this.pathEditorModal.open());
    document.getElementById('btn-colors')!.addEventListener('click', () => this.colorsModal.open());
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
    this.backgroundPopover.refresh();
  }

  private async createAndStorePuzzle(req: CreatePuzzleRequest): Promise<void> {
    await this.autoSave.flush();

    let storedImage = req.storedImage;
    let canvasImg: PuzzleImageSource;
    let outline: Point[] | null = null;

    if (req.shapeOutlineNorm && req.shapeOutlineNorm.length >= 3) {
      const iw = req.imgElement.naturalWidth || req.imgElement.width;
      const ih = req.imgElement.naturalHeight || req.imgElement.height;
      const aspect = req.shapeAspect ?? iw / (ih || 1);
      const crop = req.crop ?? { zoom: 1, panX: 0, panY: 0 };
      const src = req.explicitCropRect ?? computeCropSourceRect(iw, ih, aspect, crop.zoom, crop.panX, crop.panY);

      let outW = Math.max(64, Math.round(src.sw));
      let outH = Math.max(64, Math.round(src.sh));
      if (outW > this.maxTextureSize || outH > this.maxTextureSize) {
        const s = Math.min(this.maxTextureSize / outW, this.maxTextureSize / outH);
        outW = Math.max(64, Math.round(outW * s));
        outH = Math.max(64, Math.round(outH * s));
      }

      canvasImg = document.createElement('canvas');
      canvasImg.width = outW;
      canvasImg.height = outH;
      const ctx = canvasImg.getContext('2d')!;
      const bgMode = req.cutoutBgMode ?? 'original';
      const hasCutoutMask = Boolean(req.cutoutMaskCanvas && (bgMode === 'wood' || bgMode === 'transparent'));

      if (hasCutoutMask && req.cutoutMaskCanvas) {
        const fgCanvas = document.createElement('canvas');
        fgCanvas.width = outW;
        fgCanvas.height = outH;
        const fgCtx = fgCanvas.getContext('2d')!;
        fgCtx.drawImage(req.imgElement, src.sx, src.sy, src.sw, src.sh, 0, 0, outW, outH);
        fgCtx.globalCompositeOperation = 'destination-in';
        const mw = req.cutoutMaskCanvas.width;
        const mh = req.cutoutMaskCanvas.height;
        fgCtx.drawImage(
          req.cutoutMaskCanvas,
          (src.sx / (iw || 1)) * mw,
          (src.sy / (ih || 1)) * mh,
          (src.sw / (iw || 1)) * mw,
          (src.sh / (ih || 1)) * mh,
          0,
          0,
          outW,
          outH
        );
        fgCtx.globalCompositeOperation = 'source-over';

        if (bgMode === 'wood') {
          fillBirchWoodBackground(ctx, 0, 0, outW, outH);
        } else {
          ctx.clearRect(0, 0, outW, outH);
        }
        ctx.drawImage(fgCanvas, 0, 0);
      } else {
        if (req.fillTransparentBackground) {
          ctx.fillStyle = '#f4efe6';
          ctx.fillRect(0, 0, outW, outH);
        }
        ctx.drawImage(req.imgElement, src.sx, src.sy, src.sw, src.sh, 0, 0, outW, outH);
      }

      const targetCanvas = canvasImg;
      const encodeCanvas = (mime: string, q: number): Promise<Blob | null> =>
        new Promise((resolve) => targetCanvas.toBlob((b) => resolve(b), mime, q));

      let croppedBlob: Blob | null = null;
      let cropExt = 'jpg';
      if (hasCutoutMask && bgMode === 'transparent') {
        croppedBlob = await encodeCanvas('image/webp', 0.92);
        if (croppedBlob && croppedBlob.type === 'image/webp' && croppedBlob.size > 0) {
          cropExt = 'webp';
        } else {
          croppedBlob = await encodeCanvas('image/png', 1);
          cropExt = 'png';
        }
      } else {
        croppedBlob = await encodeCanvas('image/jpeg', 0.92);
      }
      if (!croppedBlob) {
        throw new Error('Ausschnitt konnte nicht kodiert werden.');
      }
      const baseTitle = sanitizeFileName(req.title, 'puzzle');
      const cropFileName = `${baseTitle}-${req.shapeId ?? 'shape'}.${cropExt}`;
      const prepared = await prepareImageForStorage(
        croppedBlob,
        cropFileName,
        this.maxTextureSize,
        req.storedImage.attribution
      );
      storedImage = await this.repo.saveImage(prepared);
      outline = scaleNormalizedOutline(req.shapeOutlineNorm, canvasImg.width, canvasImg.height);
    } else {
      canvasImg = resizeImageIfTooBig(req.imgElement, this.maxTextureSize);
    }

    if (Settings.instance.autoContrastBackground) {
      const { presetId } = recommendBackgroundPresetForImage(canvasImg);
      Settings.instance.backgroundPreset = presetId;
      this.backgroundPopover.refresh();
    }
    const jgwName = `${sanitizeFileName(req.title, 'puzzle')}.jgw`;
    TilePathMethod.newRandom();
    const jigsaw = Jigsaw.createNew(
      storedImage.fileName,
      canvasImg,
      req.nx,
      req.ny,
      req.moveToGrid,
      req.rotate,
      true,
      outline
    );
    jigsaw.filename = jgwName;

    const now = Date.now();
    const puzzleId = generateId();
    const totalTiles = jigsaw.totalTiles;
    const groupsLeft = jigsaw.getTileGroupsLeft();
    const meta: StoredPuzzleMeta = {
      id: puzzleId,
      title: req.title,
      jgwFileName: jgwName,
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

    const bytes = jigsaw.serialize();
    const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    await this.repo.savePuzzle(meta, {
      puzzleId,
      jgwBytes: bufferCopy,
      viewMatrix: this.getViewMatrixTuple(),
      background: this.getCurrentBackgroundConfig(),
    });
    await this.repo.setLastOpenedPuzzleId(puzzleId);
    this.autoSave.reset('saved');
  }

  private async openStoredPuzzle(puzzleId: string, alertOnFail = true): Promise<boolean> {
    await this.autoSave.flush();
    const loaded = await this.repo.loadPuzzle(puzzleId);
    if (!loaded) {
      if (alertOnFail) alert('Puzzle konnte nicht aus der Bibliothek geladen werden.');
      return false;
    }

    try {
      const img = await blobToImage(loaded.image.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);
      const { jigsaw } = Jigsaw.deserialize(loaded.meta.jgwFileName, loaded.state.jgwBytes, canvasImg);

      const actualTotal = jigsaw.totalTiles;
      const actualGroupsLeft = jigsaw.getTileGroupsLeft();
      const actualProgress = calculateProgress(actualTotal, actualGroupsLeft);
      let meta = loaded.meta;
      if (
        meta.totalTiles !== actualTotal ||
        meta.groupsLeft !== actualGroupsLeft ||
        meta.progress !== actualProgress
      ) {
        meta = {
          ...meta,
          totalTiles: actualTotal,
          groupsLeft: actualGroupsLeft,
          progress: actualProgress,
        };
        await this.repo.savePuzzle(meta, loaded.state);
      }

      this.currentPuzzleId = meta.id;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = loaded.image;
      this.applyBackgroundConfig(loaded.state.background);
      this.setJigsaw(jigsaw, loaded.state.viewMatrix);

      await this.repo.setLastOpenedPuzzleId(meta.id);
      this.autoSave.reset('saved');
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
    await this.autoSave.flush();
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
      const totalTiles = jigsaw.totalTiles;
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
      this.autoSave.reset('saved');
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
    hintEl.replaceChildren();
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
    savedGrid.replaceChildren();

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
    await this.autoSave.flush();
    try {
      const img = await blobToImage(storedImage.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);
      const { jigsaw } = Jigsaw.deserialize(jgwFileName, buffer, canvasImg);

      const now = Date.now();
      const puzzleId = generateId();
      const totalTiles = jigsaw.totalTiles;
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
      this.autoSave.reset('saved');
    } catch (err) {
      alert('Fehler beim Laden der .jgw-Datei: ' + (err as Error).message);
    }
  }

  private markDirty(immediate = false): void {
    this.autoSave.markDirty(immediate);
  }

  // --- Export (.jgwz) ---
  private async exportStoredPuzzleBundle(puzzleId: string): Promise<void> {
    if (puzzleId === this.currentPuzzleId && this.jigsaw && this.currentPuzzleMeta && this.currentStoredImage) {
      await this.autoSave.flush();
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
          this.cancelCompletionCelebration(false);
    this.jigsawRenderer?.dispose();
          this.jigsawRenderer = null;
          this.jigsaw.dispose();
          this.jigsaw = null;
        }
        this.cancelCompletionCelebration(false);
        this.disposeSceneCache();
        this.dropTargetBoxId = null;
        this.currentPuzzleId = null;
        this.currentPuzzleMeta = null;
        this.currentStoredImage = null;
        this.autoSave.reset('hidden');
        this.clearUndoHistory();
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
    listEl.replaceChildren();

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
    this.cancelCompletionCelebration(false);
    this.jigsawRenderer?.dispose();
    if (this.jigsaw) this.jigsaw.dispose();
    this.disposeSceneCache();
    this.clearLiftAnimation();
    this.jigsaw = jigsaw;
    this.jigsawRenderer = new JigsawRenderer(jigsaw);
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
    for (const url of this.recentThumbUrls) URL.revokeObjectURL(url);
    this.recentThumbUrls = [];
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
    this.cancelCompletionCelebration(false);
    this.clearLiftAnimation();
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
    this.cancelCompletionCelebration(false);
    this.clearLiftAnimation();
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
    const total = this.jigsaw.totalTiles;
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
    const pieceLabel = this.jigsaw.nx * this.jigsaw.ny === total
      ? `${this.jigsaw.nx}×${this.jigsaw.ny} (${total} Teile)`
      : `${total} Teile`;
    this.statusText.title = `${name} · ${pieceLabel} · ${left} ${left === 1 ? 'Gruppe' : 'Gruppen'} übrig`;
  }

  private setDropTargetBox(boxId: number | null): void {
    if (this.dropTargetBoxId === boxId) return;
    this.dropTargetBoxId = boxId;
    if (this.jigsaw) this.jigsaw.dropTargetBoxId = boxId;
    this.invalidateSceneCache();
    this.adjustBoxButtons();
    this.draw();
  }

  private updateDropTargetCursor(): void {
    if (!this.jigsaw || this.dropTargetBoxId === null) {
      if (this.lastDropTargetCursorKey !== '') {
        this.lastDropTargetCursorKey = '';
        this.canvas.style.cursor = '';
      }
      return;
    }
    const color =
      this.dropTargetBoxId === 0
        ? Settings.instance.getEffectiveBackColor()
        : this.jigsaw.getBoxColor(this.dropTargetBoxId);
    const key = `${this.dropTargetBoxId}:${color.r},${color.g},${color.b}`;
    if (key === this.lastDropTargetCursorKey) return;
    this.lastDropTargetCursorKey = key;
    this.canvas.style.cursor = buildDropTargetCursorCss(this.dropTargetBoxId, color);
  }

  private toggleDropTargetBox(boxId: number): void {
    this.setDropTargetBox(this.dropTargetBoxId === boxId ? null : boxId);
  }

  private createBoxButton(
    boxId: number,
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
    btn.dataset.boxId = String(boxId);
    btn.className = `box-btn${isEmpty ? ' empty' : ''}${isDropTarget ? ' drop-target' : ''}`;
    btn.textContent = label;
    btn.setAttribute('aria-label', title);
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
    btn.addEventListener('click', () => {
      this.boxPreviewPopover.hide();
      onClick();
    });
    btn.addEventListener('mouseenter', () => {
      this.boxPreviewPopover.scheduleShow(boxId, btn);
    });
    btn.addEventListener('mouseleave', () => {
      this.boxPreviewPopover.scheduleHide();
    });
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
      this.updateDropTargetCursor();
      this.boxPreviewPopover.hide();
      if (this.lastBoxButtonsKey !== '') {
        this.boxButtonsContainer.replaceChildren();
        this.lastBoxButtonsKey = '';
      }
      return;
    }
    this.updateDropTargetCursor();
    const looseCount = this.jigsaw.getTileGroupsCount();
    const backColor = Settings.instance.getEffectiveBackColor();
    const counts = this.jigsaw.getBoxCounts();
    let key = `drop:${this.dropTargetBoxId ?? ''}|0:${looseCount}:${backColor.r},${backColor.g},${backColor.b};`;
    for (let i = 0; i < counts.length; i++) {
      const c = this.jigsaw.getBoxColor(i + 1);
      key += `${i + 1}:${counts[i]}:${c.r},${c.g},${c.b};`;
    }
    if (key === this.lastBoxButtonsKey) return;
    this.lastBoxButtonsKey = key;

    this.boxButtonsContainer.replaceChildren();
    {
      const isEmpty = looseCount <= 0;
      const countLabel = isEmpty ? 'leer' : `${looseCount} ${looseCount === 1 ? 'Gruppe' : 'Gruppen'}`;
      const isDropTarget = this.dropTargetBoxId === 0;
      const title = isDropTarget
        ? `Freie Teile (${countLabel}) · Aktiv: angeklickte/verschobene Teile werden aus Boxen gelöst (Mittelklick zum Beenden)`
        : `Freie Teile (${countLabel}) · Mittelklick: angeklickte/verschobene Teile aus Boxen lösen`;
      this.boxButtonsContainer.appendChild(
        this.createBoxButton(
          0,
          '0',
          title,
          backColor,
          () => {
            if (this.jigsaw && this.jigsaw.getTileGroupsCount() > 0) {
              this.cancelCompletionCelebration(true);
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
    for (let i = 0; i < counts.length; i++) {
      const boxId = i + 1;
      const label = getBoxLabel(boxId);
      const c = this.jigsaw.getBoxColor(boxId);
      const isEmpty = counts[i] <= 0;
      const countLabel = isEmpty ? 'leer' : `${counts[i]} ${counts[i] === 1 ? 'Gruppe' : 'Gruppen'}`;
      const isDropTarget = this.dropTargetBoxId === boxId;
      const title = isDropTarget
        ? `Box ${label} (${countLabel}) · Aktiv: angeklickte/verschobene Teile landen hier (Mittelklick zum Beenden)`
        : `Box ${label} (${countLabel}) · Mittelklick: angeklickte/verschobene Teile hier ablegen`;
      this.boxButtonsContainer.appendChild(
        this.createBoxButton(
          boxId,
          label,
          title,
          c,
          () => {
            if (this.jigsaw && this.jigsaw.getBoxCounts()[i] > 0) {
              this.cancelCompletionCelebration(true);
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
    if (counts.length < MAX_BOX_COUNT) {
      const nextLabel = getBoxLabel(counts.length + 1);
      const addBtn = document.createElement('button');
      addBtn.id = 'btn-add-box';
      addBtn.type = 'button';
      addBtn.className = 'box-btn box-btn-add';
      addBtn.textContent = '+';
      addBtn.title = `Weitere Sortierbox hinzufügen (Box ${nextLabel})`;
      addBtn.setAttribute('aria-label', addBtn.title);
      addBtn.addEventListener('click', () => {
        if (this.jigsaw?.addBox()) {
          this.adjustBoxButtons();
        }
      });
      this.boxButtonsContainer.appendChild(addBtn);
    }
    this.boxPreviewPopover.refreshIfVisible(this.boxButtonsContainer);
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
    document.addEventListener('mouseleave', (e) => {
      this.boxPreviewPopover.hide();
      this.onDocumentMouseLeave(e);
    });
    window.addEventListener('blur', () => {
      this.tdx = 0;
      this.tdy = 0;
      this.stopAutoScroll();
      this.rightDown = false;
      this.suppressNextContextMenu = false;
      this.dragCounter = 0;
      this.dropOverlay.classList.add('hidden');
      this.boxPreviewPopover.hide();
      if (this.leftDown || this.middleDown || this.jigsaw?.selected || this.jigsaw?.selectedBox) {
        this.leftDown = false;
        this.middleDown = false;
        this.clearDragAnchor();
        this.clearLiftAnimation();
        this.pendingDragSnapshot = null;
        this.dragDidMutate = false;
        this.selectStart = { ...this.lastPosDevice };
        this.selectEnd = { ...this.lastPosDevice };
        this.jigsaw?.unselectTile();
        this.jigsaw?.unselectBox();
        this.invalidateSceneCache();
        this.draw();
      }
    });
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.onKeyDown(e));

    // Auto-save flush synchronously started on tab switch or page close
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.autoSave.flushSync();
        this.scheduleSceneCacheHiddenDispose();
      } else {
        this.cancelSceneCacheHiddenDispose();
      }
    });
    window.addEventListener('pagehide', () => {
      this.autoSave.flushSync();
      this.releaseGpuForPageHide();
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) this.onPageShowPersisted();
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
    this.boxPreviewPopover.hide();
    if (!this.jigsaw) return;
    this.cancelCompletionCelebration(true);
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
      } else if (!e.ctrlKey) {
        const before = this.jigsaw.captureState();
        this.jigsaw.select(posWorld);
        if (this.jigsaw.selected) {
          this.startLiftUp(posWorld);
        } else {
          this.jigsaw.unselectAll();
          this.jigsaw.selectBox(posWorld);
          if (this.jigsaw.selectedBox) {
            this.startLiftUp(posWorld);
          } else {
            this.clearLiftAnimation();
          }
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
        this.liftPivotWorld = { ...targetWorld };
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
    this.liftPivotWorld = { ...targetWorld };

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
    const eps = 1e-6;
    const hasMarquee =
      Math.abs(this.selectStart.x - this.selectEnd.x) > eps &&
      Math.abs(this.selectStart.y - this.selectEnd.y) > eps;
    if (!this.leftDown && !this.middleDown && !this.jigsaw?.selected && !this.jigsaw?.selectedBox && !hasMarquee) {
      return;
    }

    this.tdx = 0;
    this.tdy = 0;
    this.stopAutoScroll();
    this.invalidateSceneCache();
    this.clearDragAnchor();
    if (!this.jigsaw) return;

    if (hasMarquee) {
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
    const groupsBefore = this.jigsaw.getTileGroupsLeft();
    let matched = false;
    if (this.jigsaw.selected) {
      const droppedGroups = [...this.jigsaw.getLiftedGroups()];
      const result = this.jigsaw.releaseSelected(
        e.ctrlKey ? null : this.dropTargetBoxId
      );
      matched = result.matched;
      const movedToDropBox = result.movedToDropBox;
      if (movedToDropBox || matched) {
        this.dragDidMutate = true;
      }
      if (!movedToDropBox && !matched) {
        this.startSettleDown(droppedGroups);
      } else {
        this.clearLiftAnimation();
      }
    }
    if (this.jigsaw.selectedBox) {
      const droppedBox = this.jigsaw.selectedBox;
      this.jigsaw.unselectBox();
      this.startSettleDownBox(droppedBox);
    }
    if (this.pendingDragSnapshot && this.dragDidMutate) {
      this.pushUndoSnapshot(this.pendingDragSnapshot);
    }
    this.pendingDragSnapshot = null;
    this.dragDidMutate = false;
    if (hadActiveEdit) {
      this.markDirty();
    }
    if (matched && groupsBefore > 1 && this.jigsaw.getTileGroupsLeft() === 1) {
      this.startCompletionCelebration();
    }
    this.draw();
  }

  private onWheel(e: WheelEvent): void {
    if (!this.jigsaw) return;
    e.preventDefault();
    this.cancelCompletionCelebration(true);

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
    if (e.deltaY === 0) return;
    const delta = -Math.sign(e.deltaY) * 120;

    if (!selected) {
      const b = e.altKey ? 0.9999 : 0.9995;
      const scale = delta < 0 ? 1 / Math.pow(b, delta) : Math.pow(b, -delta);
      const curScale = Math.hypot(this.viewMatrix.m11, this.viewMatrix.m12) || 1;
      const targetScale = Math.max(0.02, Math.min(20, curScale * scale));
      const effectiveScale = targetScale / curScale;
      this.viewMatrix.translate(posWorld.x, posWorld.y);
      this.viewMatrix.scale(effectiveScale, effectiveScale);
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
    if (selected.box) {
      selected.box.recalculateBounds();
    }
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
          void this.autoSave.saveManual();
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
      if (this.pathEditorModal.isOpen()) {
        this.pathEditorModal.close();
        return;
      }
      if (this.helpModal.isOpen()) {
        this.helpModal.close();
        return;
      }
      const hadOpenModal =
        this.isAnyModalOpen() ||
        this.displayPopover.isOpen() ||
        this.backgroundPopover.isOpen() ||
        this.soundPopover.isOpen();
      this.newPuzzleModal.close();
      this.libraryModal.close();
      this.helpModal.close();
      this.closeJgwImageModal();
      this.colorsModal.close();
      this.displayPopover.close();
      this.backgroundPopover.close();
      this.soundPopover.close();
      this.boxPreviewPopover.hide();
      if (!hadOpenModal && this.dropTargetBoxId !== null) {
        this.setDropTargetBox(null);
      }
      return;
    }

    if (!this.jigsaw) return;
    if (this.leftDown || this.middleDown) return;
    if (e.ctrlKey || e.metaKey || e.altKey || this.isAnyModalOpen()) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    const box = parseBoxKey(e.key);
    if (box !== null) {
      this.clearWheelUndoCoalescing();
      const posWorld = this.deviceToWorld(this.lastPosDevice);
      const before = this.jigsaw.captureState();
      if (this.jigsaw.moveToBoxAt(posWorld, box)) {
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
    if (rect.width <= 0 || rect.height <= 0) return;
    const availW = Math.max(1, rect.width - 2 * margin);
    const availH = Math.max(1, rect.height - 2 * margin);
    const sx = availW / bounds.width;
    const sy = availH / bounds.height;
    const s = Math.max(0.02, Math.min(sx, sy));
    const offsetX = (rect.width - bounds.width * s) / 2;
    const offsetY = (rect.height - bounds.height * s) / 2;

    this.viewMatrix.reset();
    this.viewMatrix.translate(offsetX, offsetY);
    this.viewMatrix.scale(s, s);
    this.viewMatrix.translate(-bounds.xMin, -bounds.yMin);
  }

  private clearLiftAnimation(): void {
    this.settlingGroups.clear();
    this.settlingBox = null;
    this.liftStartValue = 0;
    this.liftTargetValue = 0;
    this.liftCurrentValue = 0;
    this.liftPivotWorld = null;
  }

  private cancelCompletionCelebration(markDirtyIfMutated = false): void {
    if (!this.completionCelebration) return;
    if (markDirtyIfMutated && this.completionCelebration.didMutatePuzzle) {
      this.markDirty();
    }
    this.completionCelebration = null;
    this.invalidateSceneCache();
  }

  private startCompletionCelebration(): void {
    if (!this.jigsaw) return;
    const group = this.jigsaw.getSingleCompletedGroup();
    if (!group) return;
    Sound.complete(undefined, this.jigsaw.isWoodFinish ? 'wood' : 'cardboard');
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const celebration = CompletionCelebration.create(
      this.jigsaw,
      group,
      this.viewMatrix,
      this.canvasCssWidth,
      this.canvasCssHeight,
      performance.now(),
      reducedMotion
    );
    if (!celebration) return;
    if (reducedMotion) {
      celebration.update(performance.now(), this.viewMatrix, this.canvasCssWidth, this.canvasCssHeight);
      this.invalidateSceneCache();
      this.markDirty();
      this.draw();
      return;
    }
    this.completionCelebration = celebration;
    this.invalidateSceneCache();
    this.draw();
  }

  private startLiftUp(pivot: Point): void {
    if (!Settings.instance.liftAnimation) {
      this.clearLiftAnimation();
      return;
    }
    this.settlingGroups.clear();
    this.settlingBox = null;
    this.liftStartTime = performance.now();
    this.liftStartValue = this.liftCurrentValue;
    this.liftTargetValue = 1;
    this.liftPivotWorld = { ...pivot };
  }

  private startSettleDown(groups: readonly TileGroup[]): void {
    if (!Settings.instance.liftAnimation) {
      this.clearLiftAnimation();
      return;
    }
    this.settlingGroups.clear();
    this.settlingBox = null;
    for (const g of groups) {
      if (g.tiles.length > 0) this.settlingGroups.add(g);
    }
    if (this.settlingGroups.size === 0 || this.liftCurrentValue <= 0.01) {
      this.clearLiftAnimation();
      return;
    }
    this.liftStartTime = performance.now();
    this.liftStartValue = this.liftCurrentValue;
    this.liftTargetValue = 0;
  }

  private startSettleDownBox(box: Box): void {
    if (!Settings.instance.liftAnimation || box.tileGroups.length === 0 || this.liftCurrentValue <= 0.01) {
      this.clearLiftAnimation();
      return;
    }
    this.settlingGroups.clear();
    this.settlingBox = box;
    this.liftStartTime = performance.now();
    this.liftStartValue = this.liftCurrentValue;
    this.liftTargetValue = 0;
  }

  private invalidateSceneCache(): void {
    this.sceneCache.invalidate();
  }

  private disposeSceneCache(): void {
    this.cancelSceneCacheHiddenDispose();
    this.sceneCache.dispose(this.gl);
  }

  private cancelSceneCacheHiddenDispose(): void {
    if (this.sceneCacheHiddenTimer !== undefined) {
      window.clearTimeout(this.sceneCacheHiddenTimer);
      this.sceneCacheHiddenTimer = undefined;
    }
  }

  private scheduleSceneCacheHiddenDispose(): void {
    if (!this.sceneCache.colorTexture || this.sceneCacheHiddenTimer !== undefined) return;
    this.sceneCacheHiddenTimer = window.setTimeout(() => {
      this.sceneCacheHiddenTimer = undefined;
      if (
        document.visibilityState === 'hidden' &&
        !this.jigsaw?.selected &&
        !this.jigsaw?.selectedBox &&
        this.settlingGroups.size === 0 &&
        !this.settlingBox
      ) {
        this.disposeSceneCache();
      }
    }, JigsawApp.SCENE_CACHE_HIDDEN_DISPOSE_MS);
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
    if (this.perfOverlay) this.perfOverlay.recordFrame(performance.now() - perfStart);
  }

  private renderScene(): void {
    if (this.contextLost || this.gl.isContextLost()) return;
    this.adjustBoxButtons();
    const gl = this.gl;
    const width = this.canvasCssWidth;
    const height = this.canvasCssHeight;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    let liftAnimating = false;
    let celebrationAnimating = false;
    let celebrationCutLineOpacity = 1.0;
    let celebrationSweep: LightSweepState | null = null;
    if (this.jigsaw && this.jigsawRenderer) {
      if (this.completionCelebration) {
        const res = this.completionCelebration.update(performance.now(), this.viewMatrix, width, height);
        celebrationCutLineOpacity = res.cutLineOpacity;
        celebrationSweep = res.sweep;
        celebrationAnimating = res.active;
        if (res.finishedNow) {
          this.completionCelebration = null;
          this.invalidateSceneCache();
          this.markDirty();
        }
      }
      const renderer = this.jigsawRenderer;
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

      const rawLifted = this.jigsaw.getLiftedGroups();
      const rawLiftedBox = this.jigsaw.selectedBox;
      let liftedGroups = rawLifted;
      let liftedBox = rawLiftedBox ?? this.settlingBox;
      if (!Settings.instance.liftAnimation) {
        if (this.settlingGroups.size > 0) this.settlingGroups.clear();
        this.settlingBox = null;
        this.liftCurrentValue = (rawLifted.size > 0 || rawLiftedBox !== null) ? 1 : 0;
      } else {
        if (rawLifted.size === 0 && this.settlingGroups.size > 0) {
          liftedGroups = this.settlingGroups;
        }

        if (liftedGroups.size > 0 || liftedBox !== null) {
          const duration = this.liftTargetValue > this.liftStartValue ? 110 : 120;
          const rawT = duration > 0 ? Math.min(1, Math.max(0, (performance.now() - this.liftStartTime) / duration)) : 1;
          const eased = 1 - (1 - rawT) * (1 - rawT) * (1 - rawT);
          this.liftCurrentValue = this.liftStartValue + (this.liftTargetValue - this.liftStartValue) * eased;
          if (rawT < 1) {
            liftAnimating = true;
          } else if (this.liftTargetValue === 0) {
            this.settlingGroups.clear();
            this.settlingBox = null;
            this.liftCurrentValue = 0;
            this.liftPivotWorld = null;
            liftedGroups = rawLifted;
            liftedBox = rawLiftedBox;
            this.invalidateSceneCache();
          }
        } else {
          this.liftCurrentValue = 0;
        }
      }

      const isAutoScrolling = Math.abs(this.tdx) >= 1e-6 || Math.abs(this.tdy) >= 1e-6;
      const canUseCache =
        (liftedGroups.size > 0 || liftedBox !== null) &&
        !this.rightDown &&
        !isAutoScrolling &&
        !this.completionCelebration &&
        celebrationCutLineOpacity >= 0.999 &&
        !celebrationSweep;

      if (canUseCache && this.sceneCache.ensure(gl, this.canvas.width, this.canvas.height)) {
        this.cancelSceneCacheHiddenDispose();
        let liftedHash = liftedGroups.size * 1000003;
        for (const tg of liftedGroups) {
          let id = this.groupCacheIds.get(tg);
          if (id === undefined) {
            id = this.nextGroupCacheId++;
            this.groupCacheIds.set(tg, id);
          }
          liftedHash = Math.imul(liftedHash ^ id, 16777619) >>> 0;
        }
        this.sceneCache.updateIfNeeded(
          gl,
          this.canvas.width,
          this.canvas.height,
          this.viewMatrix,
          this.showCutLines,
          Settings.instance.drawBoundings,
          Settings.instance.contactShadows,
          Settings.instance.cutEdgeThickness,
          this.showBoxBackground,
          liftedHash,
          liftedBox ? liftedBox.index : 0,
          (targetFbo) => renderer.drawStaticForeground(context, this.showCutLines, liftedGroups, true, liftedBox, targetFbo)
        );
        renderer.drawBackgroundLayer(context, this.showImage, this.showBoxBackground, liftedBox);
        PrimitiveRenderer.drawFullscreenTexture(gl, this.sceneCache.colorTexture!, true);
        renderer.drawDynamicOverlay(
          context,
          this.showCutLines,
          this.showConnections,
          liftedGroups,
          this.liftCurrentValue,
          this.liftPivotWorld,
          liftedBox,
          this.showBoxBackground
        );
      } else {
        this.sceneCache.invalidate();
        renderer.drawBackgroundLayer(context, this.showImage, this.showBoxBackground, liftedBox);
        renderer.drawStaticForeground(
          context,
          this.showCutLines,
          liftedGroups,
          false,
          liftedBox,
          null,
          celebrationCutLineOpacity,
          celebrationSweep
        );
        renderer.drawDynamicOverlay(
          context,
          this.showCutLines,
          this.showConnections,
          liftedGroups,
          this.liftCurrentValue,
          this.liftPivotWorld,
          liftedBox,
          this.showBoxBackground
        );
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

    if (liftAnimating || celebrationAnimating) {
      this.draw();
    }
  }
}

new JigsawApp();
