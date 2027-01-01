import './style.css';
import { AutoSaveController } from './app/AutoSaveController';
import {
  isValidBackgroundPresetId,
  recommendBackgroundPresetForImage,
} from './core/Background';
import { Bounds } from './core/Bounds';
import { Box, DEFAULT_BOX_COUNT, getBoxLabel, MAX_BOX_COUNT, MAX_BOX_NAME_LENGTH, parseBoxKey } from './core/Box';
import { CompletionCelebration, LightSweepState } from './core/CompletionCelebration';
import { Jigsaw, JigsawStateSnapshot, PuzzleImageSource, resizeImageIfTooBig } from './core/Jigsaw';
import {
  capturePuzzleCutConfig,
  parsePuzzleCutConfigMethod,
  PuzzleCutConfig,
} from './core/PuzzleCutConfig';
import {
  archiveAndStartNextRun,
  createInitialPuzzleStats,
  formatDuration,
  getAllCompletedRuns,
  getBestCompletedRun,
  getStatusTimerDisplay,
  isUntrackedLegacyCompletedRun,
  PlayTimer,
  PuzzleStats,
  recordProgressSample,
} from './core/PuzzleStats';
import { Settings } from './core/Settings';
import { applyDomTranslations, getLocale, initLocale, onLocaleChange, t } from './i18n';
import { Sound } from './core/Sound';
import { Tile } from './core/Tile';
import { TileGroup } from './core/TileGroup';
import { UndoHistory } from './core/UndoHistory';
import {
  ViewBookmark,
  ViewHistory,
  VIEW_TRANSITION_DURATION_MS,
  applyViewBookmark,
  areViewBookmarksNearlyEqual,
  captureViewBookmark,
  computeBoundsViewBookmark,
  interpolateViewBookmark,
} from './core/ViewHistory';
import { fillBirchWoodBackground } from './core/ForegroundSegmenter';
import { computeCropSourceRect, scaleNormalizedOutline } from './core/PuzzleShapes';
import { hasUrlOption } from './core/UrlOptions';
import { computeWheelZoomScale, WheelRotationAccumulator } from './core/WheelInput';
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
import { appDialog } from './ui/AppDialog';
import { BackgroundPopover } from './ui/BackgroundPopover';
import { BoxPreviewPopover } from './ui/BoxPreviewPopover';
import { ColorsModal } from './ui/ColorsModal';
import { DebugPopover } from './ui/DebugPopover';
import { DisplayPopover } from './ui/DisplayPopover';
import { buildDropTargetCursorCss } from './ui/DropTargetCursor';
import { HelpModal } from './ui/HelpModal';
import { LibraryModal } from './ui/LibraryModal';
import { LoadingOverlay } from './ui/LoadingOverlay';
import { CreatePuzzleRequest, NewPuzzleModal } from './ui/NewPuzzleModal';
import { PathEditorModal } from './ui/PathEditorModal';
import { PerfOverlay } from './ui/PerfOverlay';
import { ReferenceImagePanel } from './ui/ReferenceImagePanel';
import { ReplayModal, ReplayOptions } from './ui/ReplayModal';
import { SoundPopover } from './ui/SoundPopover';
import { StatsModal } from './ui/StatsModal';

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
  private statsModal!: StatsModal;
  private replayModal!: ReplayModal;
  private helpModal!: HelpModal;
  private pathEditorModal!: PathEditorModal;
  private colorsModal!: ColorsModal;
  private debugPopover!: DebugPopover;
  private displayPopover!: DisplayPopover;
  private backgroundPopover!: BackgroundPopover;
  private soundPopover!: SoundPopover;
  private boxPreviewPopover!: BoxPreviewPopover;
  private referencePanel!: ReferenceImagePanel;
  private loadingOverlay!: LoadingOverlay;
  private isLoadingPuzzle = false;
  private static readonly IMMEDIATE_LOADING_TILES_THRESHOLD = 250;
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
  private dragDidRotate = false;
  private wheelUndoGroup: TileGroup | null = null;
  private wheelUndoTimer: number | undefined;
  private readonly wheelRotation = new WheelRotationAccumulator();
  private btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
  private btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;

  // View History state (in-memory only)
  private readonly viewHistory = new ViewHistory(50);
  private btnViewBack = document.getElementById('btn-view-back') as HTMLButtonElement;
  private btnViewForward = document.getElementById('btn-view-forward') as HTMLButtonElement;
  private btnViewMark = document.getElementById('btn-view-mark') as HTMLButtonElement;
  private viewMarkPulseTimer: number | undefined;
  private lastViewHistoryUiKey = '';
  private viewTransition: {
    from: ViewBookmark;
    to: ViewBookmark;
    startTime: number;
    durationMs: number;
  } | null = null;

  // Play timer & stats state
  private readonly playTimer = new PlayTimer();
  private sessionCountedForCurrentPuzzle = false;
  private unsavedPlayTimeMs = 0;
  private lastMouseMoveActivityAt = 0;

  // Interaction state
  private leftDown = false;
  private rightDown = false;
  private middleDown = false;
  private suppressNextContextMenu = false;
  private rightDownPos: Point = { x: 0, y: 0 };
  private rightDownBadgeBoxId: number | null = null;
  private rightDidPan = false;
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
  private completionCelebration: CompletionCelebration | null = null;

  // Frame scheduling (coalesces multiple input events into one draw per display frame)
  private drawRafId: number | null = null;

  // Optional performance overlay (enabled with ?perf)
  private perfOverlay: PerfOverlay | null = null;

  // Display flags
  private showImage = false;
  private showCutLines = Settings.instance.showCutLines;
  private showBoxBackground = Settings.instance.showBoxBackground;
  private showConnections = false;

  // UI elements
  private emptyState = document.getElementById('empty-state')!;
  private statusText = document.getElementById('status-text')!;
  private statusEmptyEl = document.getElementById('status-empty')!;
  private statusTitleEl = document.getElementById('status-title')!;
  private statusPiecesEl = document.getElementById('status-pieces')!;
  private statusProgressEl = document.getElementById('status-progress')!;
  private statusTimerEl = document.getElementById('status-timer')!;
  private dropOverlay = document.getElementById('drop-overlay')!;
  private boxButtonsContainer = document.getElementById('box-buttons')!;
  private lastBoxButtonsKey = '';
  private lastDropTargetCursorKey = '';

  constructor() {
    initLocale(Settings.instance.language);
    applyDomTranslations(document);

    this.canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
    const gl = this.canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      void appDialog.alert({
        title: t('app.webglTitle'),
        message: t('app.webglMsg'),
        tone: 'error',
      });
      throw new Error('WebGL 2 not supported');
    }
    this.gl = gl;
    this.loseContextExt = gl.getExtension('WEBGL_lose_context');
    this.initGlState();
    if (hasUrlOption('perf')) this.perfOverlay = new PerfOverlay(gl);
    document.body.classList.toggle('cheat-mode', hasUrlOption('cheat'));
    const debugMode = hasUrlOption('debug');
    document.body.classList.toggle('debug-mode', debugMode);
    Settings.instance.resetDebugOptions(debugMode);

    this.autoSave = new AutoSaveController(this.repo, {
      getJigsaw: () => this.jigsaw,
      getCurrentPuzzleId: () => this.currentPuzzleId,
      getCurrentPuzzleMeta: () => this.currentPuzzleMeta,
      setCurrentPuzzleMeta: (meta) => {
        this.currentPuzzleMeta = meta;
      },
      getViewMatrixTuple: () => this.getViewMatrixTuple(),
      getCurrentBackgroundConfig: () => this.getCurrentBackgroundConfig(),
      getBoxNames: () => this.jigsaw?.getBoxNames(),
      isPointerActive: () => this.leftDown || this.rightDown || this.middleDown,
      flushPlayTime: () => this.flushPlayTime(),
    });

    this.pathEditorModal = new PathEditorModal({
      onClosed: () => this.newPuzzleModal.refreshPiecesPreview(),
      onDownload: (blob, fileName) => this.triggerDownload(blob, fileName),
      onVisibilityChanged: () => this.syncTimerEnvironment(),
    });
    this.colorsModal = new ColorsModal({
      onChanged: (dirty) => {
        this.invalidateSceneCache();
        this.adjustBoxButtons();
        if (dirty) this.autoSave.markDirty();
        this.draw();
      },
      onBackgroundColorChanged: (rgbChanged) => {
        if (rgbChanged) this.autoSave.markDirty();
        this.backgroundPopover.refresh();
      },
      getBoxCount: () => this.jigsaw?.boxesOrdered.length ?? DEFAULT_BOX_COUNT,
      hasActivePuzzle: () => Boolean(this.jigsaw),
      getBoxName: (id) => this.jigsaw?.getBoxName(id) ?? '',
      setBoxName: (id, name) => {
        this.jigsaw?.setBoxName(id, name);
      },
      getBoxGroupCount: (id) => this.jigsaw?.getBoxCounts()[id - 1] ?? 0,
      removeExtraBox: (id) => this.removeExtraBox(id),
      isCheatMode: () => document.body.classList.contains('cheat-mode'),
      onVisibilityChanged: () => this.syncTimerEnvironment(),
    });
    this.debugPopover = new DebugPopover({
      onBeforeOpen: () => {
        this.displayPopover.close();
        this.backgroundPopover.close();
        this.soundPopover.close();
        this.boxPreviewPopover.hide();
      },
      onDebugChanged: () => {
        this.invalidateSceneCache();
        this.draw();
      },
    });
    this.displayPopover = new DisplayPopover({
      onBeforeOpen: () => {
        this.debugPopover.close();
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
      setShowBoxBackground: (show) => {
        this.showBoxBackground = show;
        Settings.instance.showBoxBackground = show;
      },
      onOpenBoxSettings: () => this.colorsModal.open(),
    });
    this.backgroundPopover = new BackgroundPopover({
      onBeforeOpen: () => {
        this.debugPopover.close();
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
        this.debugPopover.close();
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
    this.referencePanel = new ReferenceImagePanel({
      getJigsaw: () => this.jigsaw,
      getFullImageBlob: () => this.currentStoredImage?.blob ?? null,
    });

    this.newPuzzleModal = new NewPuzzleModal(
      this.repo,
      this.maxTextureSize,
      (req) => this.createAndStorePuzzle(req),
      () => this.pathEditorModal.open(),
      () => this.syncTimerEnvironment()
    );
    this.libraryModal = new LibraryModal(this.repo, {
      onOpenPuzzle: async (id) => {
        await this.openStoredPuzzle(id);
      },
      onNewPuzzleFromImage: (img) => this.newPuzzleModal.openWithStoredImage(img),
      onReplaySamePieces: (id) => void this.openReplayDialogForPuzzle(id),
      onExportPuzzle: (id) => this.exportStoredPuzzleBundle(id),
      onImportFiles: (files) => this.importFiles(files),
      onOpenNewDialog: () => this.newPuzzleModal.open('local'),
      onPuzzleChanged: (id) => void this.handleLibraryPuzzleChanged(id),
      onInspectCutConfig: (title, cutConfig) => this.openCutConfigInPathEditor(title, cutConfig),
      getCurrentPuzzleId: () => this.currentPuzzleId,
      onVisibilityChanged: () => this.syncTimerEnvironment(),
    });
    this.statsModal = new StatsModal(this.repo, {
      getCurrentContext: () =>
        this.jigsaw && this.currentPuzzleId && this.currentPuzzleMeta
          ? {
              puzzleId: this.currentPuzzleId,
              meta: this.currentPuzzleMeta,
              jigsaw: this.jigsaw,
              timerRunning: this.playTimer.isRunning,
            }
          : null,
      flushPlayTime: () => this.flushPlayTime(),
      onOpenPuzzle: async (id) => {
        await this.openStoredPuzzle(id);
      },
      onReplayPuzzle: (id) => void this.openReplayDialogForPuzzle(id),
      onNewPuzzle: () => this.newPuzzleModal.open('local'),
      onInspectCutConfig: (title, cutConfig) => this.openCutConfigInPathEditor(title, cutConfig),
      onVisibilityChanged: () => this.syncTimerEnvironment(),
    });
    this.replayModal = new ReplayModal({
      onConfirm: (id, opts) => this.replayPuzzleWithSamePieces(id, opts),
      onVisibilityChanged: () => this.syncTimerEnvironment(),
    });
    this.helpModal = new HelpModal({
      onVisibilityChanged: () => this.syncTimerEnvironment(),
    });
    this.loadingOverlay = new LoadingOverlay(() => this.syncTimerEnvironment());
    appDialog.setOnVisibilityChanged(() => this.syncTimerEnvironment());

    onLocaleChange(() => {
      this.displayPopover.refresh();
      this.backgroundPopover.refreshLocale();
      this.soundPopover.refresh();
      this.autoSave.refreshLocale();
      this.referencePanel.refreshLocale();
      this.boxPreviewPopover.hide();
      this.helpModal.refreshLocale();
      this.newPuzzleModal.refreshLocale();
      this.pathEditorModal.refreshLocale();
      this.libraryModal.refreshLocale();
      this.statsModal.refreshLocale();
      this.colorsModal.refreshLocale();
      this.replayModal.refreshLocale();
      this.lastBoxButtonsKey = '';
      this.adjustBoxButtons();
      this.lastViewHistoryUiKey = '';
      this.updateViewHistoryButtons();
      this.updateStatus();
      this.updateStatusTimer();
      void this.refreshEmptyRecentList();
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
    this.referencePanel.releaseFullImage();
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
    this.referencePanel.releaseFullImage();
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
    this.referencePanel.refresh();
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

    const openStats = () => {
      this.flushPlayTime();
      this.statsModal.open({ tab: this.jigsaw ? 'current' : 'overview' });
    };
    document.getElementById('btn-stats')!.addEventListener('click', openStats);
    this.statusTimerEl.addEventListener('click', openStats);
    this.statusTimerEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openStats();
      }
    });

    window.setInterval(() => {
      if (this.jigsaw && this.currentPuzzleMeta) {
        this.flushPlayTime();
      }
    }, 1000);

    const openHelp = () => this.helpModal.open();
    document.getElementById('btn-help')!.addEventListener('click', openHelp);
    document.getElementById('btn-empty-help')!.addEventListener('click', openHelp);

    this.btnUndo.addEventListener('click', () => this.performUndo());
    this.btnRedo.addEventListener('click', () => this.performRedo());

    document.getElementById('btn-view-all')!.addEventListener('click', () => {
      this.cancelCompletionCelebration(true);
      this.viewAll(true, true);
    });
    document.getElementById('btn-view-1to1')!.addEventListener('click', () => {
      this.cancelCompletionCelebration(true);
      this.view1To1(true, true);
    });
    this.btnViewBack.addEventListener('click', (e) => {
      this.navigateViewBack();
      (e.currentTarget as HTMLButtonElement).blur();
    });
    this.btnViewForward.addEventListener('click', (e) => {
      this.navigateViewForward();
      (e.currentTarget as HTMLButtonElement).blur();
    });
    this.btnViewMark.addEventListener('click', (e) => {
      this.markCurrentView();
      (e.currentTarget as HTMLButtonElement).blur();
    });
    document.getElementById('btn-reference')!.addEventListener('click', (e) => {
      this.referencePanel.toggle();
      (e.currentTarget as HTMLButtonElement).blur();
    });

    document.getElementById('btn-hint')!.addEventListener('click', () => {
      if (!this.jigsaw) return;
      this.cancelCompletionCelebration(true);
      this.recordPlayActivity();
      const stats = this.ensureCurrentStats();
      if (stats) stats.currentRun.hintsUsed++;
      this.jigsaw.hint();
      this.markDirty();
      this.draw();
    });
    document.getElementById('btn-edges')!.addEventListener('click', () => {
      if (!this.jigsaw) return;
      this.cancelCompletionCelebration(true);
      this.recordPlayActivity();
      this.clearWheelUndoCoalescing();
      const before = this.jigsaw.captureState();
      if (this.jigsaw.moveEdgeTilesToBox(9)) {
        const stats = this.ensureCurrentStats();
        if (stats) {
          stats.currentRun.usedEdgeSort = true;
          stats.currentRun.boxMoves++;
        }
        this.pushUndoSnapshot(before);
        this.invalidateSceneCache();
        this.autoSave.markDirty();
        this.draw();
      }
    });
    document.getElementById('btn-unrotate')!.addEventListener('click', () => {
      if (!this.jigsaw) return;
      this.cancelCompletionCelebration(true);
      this.recordPlayActivity();
      this.clearWheelUndoCoalescing();
      const before = this.jigsaw.captureState();
      if (this.jigsaw.unrotateTiles()) {
        const stats = this.ensureCurrentStats();
        if (stats) stats.currentRun.usedUnrotate = true;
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
    const jgwModal = document.getElementById('modal-jgw-image')!;
    jgwModal.addEventListener('click', (e) => {
      if (e.target === jgwModal) this.closeJgwImageModal();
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

  private async confirmDiscardUnsavedChanges(actionLabel: string): Promise<boolean> {
    if (!this.jigsaw || Settings.instance.autoSaveEnabled || !this.autoSave.dirty) {
      return true;
    }
    return appDialog.confirm({
      title: t('app.unsavedTitle'),
      message: t('app.unsavedMsg', { action: actionLabel }),
      confirmLabel: t('common.discard'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
  }

  private formatLoadingSubtitle(title: string, totalTiles?: number): string {
    if (totalTiles !== undefined && totalTiles > 0) {
      const pieces = totalTiles === 1 ? t('count.pieceOne') : t('count.pieceMany', { n: totalTiles });
      return t('loading.subtitlePieces', { title, pieces });
    }
    return title;
  }

  private async prepareRendererForJigsaw(
    jigsaw: Jigsaw,
    startProgress: number,
    endProgress: number
  ): Promise<JigsawRenderer> {
    const renderer = new JigsawRenderer(jigsaw);
    if (!this.contextLost && !this.gl.isContextLost()) {
      const span = endProgress - startProgress;
      this.loadingOverlay.update({
        stage: t('loading.stage.graphics'),
        progress: startProgress,
      });
      await renderer.prepareResourcesAsync(this.gl, (done, total) => {
        const ratio = total > 0 ? done / total : 1;
        this.loadingOverlay.update({
          stage: total > 0
            ? t('loading.stage.graphicsCount', { done, total })
            : t('loading.stage.graphics'),
          progress: startProgress + ratio * span,
        });
      });
    }
    return renderer;
  }

  private async createAndStorePuzzle(req: CreatePuzzleRequest): Promise<boolean> {
    if (this.isLoadingPuzzle) return false;
    if (!(await this.confirmDiscardUnsavedChanges(t('app.action.createNew')))) {
      return false;
    }

    this.isLoadingPuzzle = true;
    const estimatedTiles = req.nx * req.ny;
    const isLarge =
      estimatedTiles >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD ||
      Boolean(req.shapeOutlineNorm && req.shapeOutlineNorm.length >= 3 && estimatedTiles >= 100);
    this.loadingOverlay.begin({
      title: t('loading.creating'),
      subtitle: this.formatLoadingSubtitle(req.title, estimatedTiles),
      stage: t('loading.stage.image'),
      progress: 0.02,
      immediate: isLarge,
    });

    let createdJigsaw: Jigsaw | null = null;
    let preparedRenderer: JigsawRenderer | null = null;

    try {
      if (isLarge) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }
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
          throw new Error(t('app.error.cropEncode'));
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
      const cutConfig = capturePuzzleCutConfig(TilePathMethod.current, outline ? req.shapeId : undefined);
      TilePathMethod.newRandom();

      this.loadingOverlay.update({
        stage: t('loading.stage.generate'),
        progress: 0.1,
      });
      const jigsaw = await Jigsaw.createNewAsync(
        storedImage.fileName,
        canvasImg,
        req.nx,
        req.ny,
        req.moveToGrid,
        req.rotate,
        true,
        outline,
        (done, total) => {
          const ratio = total > 0 ? done / total : 1;
          this.loadingOverlay.update({
            stage: total > 0
              ? t('loading.stage.generateCount', { done, total })
              : t('loading.stage.generate'),
            progress: 0.1 + ratio * 0.45,
          });
        }
      );
      createdJigsaw = jigsaw;
      jigsaw.filename = jgwName;

      const totalTiles = jigsaw.totalTiles;
      this.loadingOverlay.update({
        subtitle: this.formatLoadingSubtitle(req.title, totalTiles),
      });
      if (totalTiles >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }

      const renderer = await this.prepareRendererForJigsaw(jigsaw, 0.55, 0.9);
      preparedRenderer = renderer;

      this.loadingOverlay.update({
        stage: t('loading.stage.saving'),
        progress: 0.92,
      });

      const now = Date.now();
      const puzzleId = generateId();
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
        stats: createInitialPuzzleStats(totalTiles, groupsLeft, now),
        cutConfig,
      };

      this.currentPuzzleId = puzzleId;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = storedImage;
      this.setJigsaw(jigsaw, undefined, renderer, true);
      createdJigsaw = null;
      preparedRenderer = null;

      const bytes = jigsaw.serialize();
      const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      await this.repo.savePuzzle(meta, {
        puzzleId,
        jgwBytes: bufferCopy,
        viewMatrix: this.getViewMatrixTuple(),
        background: this.getCurrentBackgroundConfig(),
      });
      await this.repo.setLastOpenedPuzzleId(puzzleId);
      this.unsavedPlayTimeMs = 0;
      this.autoSave.reset('saved');
      this.loadingOverlay.update({ stage: t('loading.stage.rendering'), progress: 1 });
      this.newPuzzleModal.close();
      return true;
    } catch (err) {
      preparedRenderer?.dispose();
      createdJigsaw?.dispose();
      throw err;
    } finally {
      this.loadingOverlay.end();
      this.isLoadingPuzzle = false;
    }
  }

  private async openStoredPuzzle(puzzleId: string, alertOnFail = true): Promise<boolean> {
    if (this.isLoadingPuzzle) return false;
    if (alertOnFail && !(await this.confirmDiscardUnsavedChanges(t('app.action.openSelected')))) {
      return false;
    }

    this.isLoadingPuzzle = true;
    const flushingLargeCurrent =
      this.autoSave.dirty && (this.jigsaw?.totalTiles ?? 0) >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD;
    this.loadingOverlay.begin({
      title: t('loading.opening'),
      stage: flushingLargeCurrent ? t('loading.stage.saving') : t('loading.stage.storage'),
      progress: null,
      immediate: flushingLargeCurrent,
    });

    let loadedJigsaw: Jigsaw | null = null;
    let preparedRenderer: JigsawRenderer | null = null;

    try {
      if (flushingLargeCurrent) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }
      await this.autoSave.flush();
      if (flushingLargeCurrent) {
        this.loadingOverlay.update({ stage: t('loading.stage.storage') });
      }
      const loaded = await this.repo.loadPuzzle(puzzleId);
      if (!loaded) {
        this.loadingOverlay.end();
        if (alertOnFail) {
          await appDialog.alert({
            title: t('common.error'),
            message: t('app.error.loadLibrary'),
            tone: 'error',
          });
        }
        return false;
      }

      const isLarge = loaded.meta.totalTiles >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD;
      this.loadingOverlay.update({
        subtitle: this.formatLoadingSubtitle(loaded.meta.title, loaded.meta.totalTiles),
        stage: t('loading.stage.image'),
        progress: 0.08,
      });
      if (isLarge) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }

      const img = await blobToImage(loaded.image.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);

      this.loadingOverlay.update({
        stage: t('loading.stage.tiles'),
        progress: 0.14,
      });
      const { jigsaw } = await Jigsaw.deserializeAsync(
        loaded.meta.jgwFileName,
        loaded.state.jgwBytes,
        canvasImg,
        (done, total) => {
          const ratio = total > 0 ? done / total : 1;
          this.loadingOverlay.update({
            stage: total > 0
              ? t('loading.stage.tilesCount', { done, total })
              : t('loading.stage.tiles'),
            progress: 0.14 + ratio * 0.44,
          });
        }
      );
      loadedJigsaw = jigsaw;
      jigsaw.applyBoxNames(loaded.state.boxNames);

      const actualTotal = jigsaw.totalTiles;
      const actualGroupsLeft = jigsaw.getTileGroupsLeft();
      const actualProgress = calculateProgress(actualTotal, actualGroupsLeft);
      let meta = loaded.meta;
      let metaChanged =
        meta.totalTiles !== actualTotal ||
        meta.groupsLeft !== actualGroupsLeft ||
        meta.progress !== actualProgress;
      const stats =
        meta.stats ??
        createInitialPuzzleStats(actualTotal, actualGroupsLeft, meta.updatedAt || Date.now(), {
          isLegacyUntracked: true,
        });
      if (!meta.stats) metaChanged = true;
      if (metaChanged) {
        meta = {
          ...meta,
          totalTiles: actualTotal,
          groupsLeft: actualGroupsLeft,
          progress: actualProgress,
          stats,
        };
        await this.repo.savePuzzle(meta, loaded.state);
      }

      this.loadingOverlay.update({
        subtitle: this.formatLoadingSubtitle(meta.title, actualTotal),
      });
      if (actualTotal >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }

      const renderer = await this.prepareRendererForJigsaw(jigsaw, 0.58, 0.96);
      preparedRenderer = renderer;

      this.loadingOverlay.update({
        stage: t('loading.stage.rendering'),
        progress: 0.98,
      });

      this.currentPuzzleId = meta.id;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = loaded.image;
      this.applyBackgroundConfig(loaded.state.background);
      this.setJigsaw(jigsaw, loaded.state.viewMatrix, renderer, true);
      loadedJigsaw = null;
      preparedRenderer = null;

      await this.repo.setLastOpenedPuzzleId(meta.id);
      this.unsavedPlayTimeMs = 0;
      this.autoSave.reset('saved');
      return true;
    } catch (err) {
      preparedRenderer?.dispose();
      loadedJigsaw?.dispose();
      this.loadingOverlay.end();
      if (alertOnFail) {
        await appDialog.alert({
          title: t('common.error'),
          message: t('app.error.openPuzzle', { msg: (err as Error).message }),
          tone: 'error',
        });
      }
      return false;
    } finally {
      this.loadingOverlay.end();
      this.isLoadingPuzzle = false;
    }
  }

  private async importFiles(files: FileList | File[]): Promise<void> {
    if (this.isLoadingPuzzle) return;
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
    if (this.isLoadingPuzzle) return;
    if (!(await this.confirmDiscardUnsavedChanges(t('app.action.importJgwz')))) return;

    this.isLoadingPuzzle = true;
    const isLargeFile = file.size >= 250 * 1024;
    this.loadingOverlay.begin({
      title: t('loading.importing'),
      subtitle: file.name,
      stage: t('loading.stage.unpack'),
      progress: 0.04,
      immediate: isLargeFile,
    });

    let loadedJigsaw: Jigsaw | null = null;
    let preparedRenderer: JigsawRenderer | null = null;

    try {
      if (isLargeFile) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }
      await this.autoSave.flush();
      const buffer = await file.arrayBuffer();
      const { manifest, jgwBytes, imageBlob } = await importPuzzleBundle(buffer);

      const displayTitle = manifest.title || file.name.replace(/\.jgwz$/i, '');
      this.loadingOverlay.update({
        subtitle: displayTitle,
        stage: t('loading.stage.image'),
        progress: 0.12,
      });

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

      this.loadingOverlay.update({
        stage: t('loading.stage.tiles'),
        progress: 0.18,
      });
      const { jigsaw } = await Jigsaw.deserializeAsync(jgwName, jgwBytes, canvasImg, (done, total) => {
        const ratio = total > 0 ? done / total : 1;
        this.loadingOverlay.update({
          subtitle: this.formatLoadingSubtitle(displayTitle, total),
          stage: total > 0
            ? t('loading.stage.tilesCount', { done, total })
            : t('loading.stage.tiles'),
          progress: 0.18 + ratio * 0.4,
        });
      });
      loadedJigsaw = jigsaw;
      jigsaw.applyBoxNames(manifest.boxNames);

      const now = Date.now();
      const puzzleId = generateId();
      const totalTiles = jigsaw.totalTiles;
      const groupsLeft = jigsaw.getTileGroupsLeft();
      const title = manifest.title || jgwName.replace(/\.jgw$/i, '');

      this.loadingOverlay.update({
        subtitle: this.formatLoadingSubtitle(title, totalTiles),
      });
      if (totalTiles >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }

      const renderer = await this.prepareRendererForJigsaw(jigsaw, 0.58, 0.92);
      preparedRenderer = renderer;

      this.loadingOverlay.update({
        stage: t('loading.stage.saving'),
        progress: 0.94,
      });

      const meta: StoredPuzzleMeta = {
        id: puzzleId,
        title,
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
        stats:
          manifest.stats ??
          createInitialPuzzleStats(totalTiles, groupsLeft, now, { isLegacyUntracked: true }),
        cutConfig: manifest.cutConfig,
      };

      this.currentPuzzleId = puzzleId;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = storedImage;
      this.applyBackgroundConfig(manifest.background);
      this.setJigsaw(jigsaw, manifest.viewMatrix, renderer, true);
      loadedJigsaw = null;
      preparedRenderer = null;

      await this.repo.savePuzzle(meta, {
        puzzleId,
        jgwBytes,
        viewMatrix: manifest.viewMatrix ?? this.getViewMatrixTuple(),
        background: manifest.background ?? this.getCurrentBackgroundConfig(),
        boxNames: jigsaw.getBoxNames(),
      });
      await this.repo.setLastOpenedPuzzleId(puzzleId);
      this.unsavedPlayTimeMs = 0;
      this.autoSave.reset('saved');
    } catch (err) {
      preparedRenderer?.dispose();
      loadedJigsaw?.dispose();
      this.loadingOverlay.end();
      await appDialog.alert({
        title: t('app.error.importTitle'),
        message: t('app.error.importJgwz', { msg: (err as Error).message }),
        tone: 'error',
      });
    } finally {
      this.loadingOverlay.end();
      this.isLoadingPuzzle = false;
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
    line1.textContent = t('jgw.hintSave', { name: jgwFileName });
    hintEl.appendChild(line1);
    if (expectedPicture) {
      const line2 = document.createElement('div');
      line2.className = 'jgw-expected-name';
      line2.textContent = t('jgw.hintExpected', { name: expectedPicture });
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
    this.syncTimerEnvironment();
  }

  private closeJgwImageModal(): void {
    this.pendingJgwImport = null;
    for (const url of this.jgwModalThumbUrls) URL.revokeObjectURL(url);
    this.jgwModalThumbUrls = [];
    const modal = document.getElementById('modal-jgw-image');
    const wasOpen = Boolean(modal && !modal.classList.contains('hidden'));
    modal?.classList.add('hidden');
    if (wasOpen) {
      this.syncTimerEnvironment();
    }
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
      await appDialog.alert({
        title: t('app.error.importTitle'),
        message: t('app.error.importJgw', { msg: (err as Error).message }),
        tone: 'error',
      });
    }
  }

  private async importJgwWithStoredImage(
    jgwFileName: string,
    buffer: ArrayBuffer,
    storedImage: StoredImage
  ): Promise<void> {
    if (this.isLoadingPuzzle) return;
    if (!(await this.confirmDiscardUnsavedChanges(t('app.action.importJgw')))) return;

    this.isLoadingPuzzle = true;
    const title = jgwFileName.replace(/\.jgw$/i, '');
    const isLargeBuffer = buffer.byteLength >= 150 * 1024;
    this.loadingOverlay.begin({
      title: t('loading.importing'),
      subtitle: title,
      stage: t('loading.stage.image'),
      progress: 0.06,
      immediate: isLargeBuffer,
    });

    let loadedJigsaw: Jigsaw | null = null;
    let preparedRenderer: JigsawRenderer | null = null;

    try {
      if (isLargeBuffer) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }
      await this.autoSave.flush();
      const img = await blobToImage(storedImage.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);

      this.loadingOverlay.update({
        stage: t('loading.stage.tiles'),
        progress: 0.14,
      });
      const { jigsaw } = await Jigsaw.deserializeAsync(jgwFileName, buffer, canvasImg, (done, total) => {
        const ratio = total > 0 ? done / total : 1;
        this.loadingOverlay.update({
          subtitle: this.formatLoadingSubtitle(title, total),
          stage: total > 0
            ? t('loading.stage.tilesCount', { done, total })
            : t('loading.stage.tiles'),
          progress: 0.14 + ratio * 0.44,
        });
      });
      loadedJigsaw = jigsaw;

      const now = Date.now();
      const puzzleId = generateId();
      const totalTiles = jigsaw.totalTiles;
      const groupsLeft = jigsaw.getTileGroupsLeft();

      this.loadingOverlay.update({
        subtitle: this.formatLoadingSubtitle(title, totalTiles),
      });
      if (totalTiles >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }

      const renderer = await this.prepareRendererForJigsaw(jigsaw, 0.58, 0.92);
      preparedRenderer = renderer;

      this.loadingOverlay.update({
        stage: t('loading.stage.saving'),
        progress: 0.94,
      });

      const meta: StoredPuzzleMeta = {
        id: puzzleId,
        title,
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
        stats: createInitialPuzzleStats(totalTiles, groupsLeft, now, { isLegacyUntracked: true }),
      };

      this.currentPuzzleId = puzzleId;
      this.currentPuzzleMeta = meta;
      this.currentStoredImage = storedImage;
      this.setJigsaw(jigsaw, undefined, renderer, true);
      loadedJigsaw = null;
      preparedRenderer = null;

      await this.repo.savePuzzle(meta, {
        puzzleId,
        jgwBytes: buffer,
        viewMatrix: this.getViewMatrixTuple(),
        background: this.getCurrentBackgroundConfig(),
      });
      await this.repo.setLastOpenedPuzzleId(puzzleId);
      this.unsavedPlayTimeMs = 0;
      this.autoSave.reset('saved');
    } catch (err) {
      preparedRenderer?.dispose();
      loadedJigsaw?.dispose();
      this.loadingOverlay.end();
      await appDialog.alert({
        title: t('app.error.importTitle'),
        message: t('app.error.loadJgw', { msg: (err as Error).message }),
        tone: 'error',
      });
    } finally {
      this.loadingOverlay.end();
      this.isLoadingPuzzle = false;
    }
  }

  private markDirty(immediate = false): void {
    this.autoSave.markDirty(immediate);
  }

  private ensureCurrentStats(): PuzzleStats | null {
    if (!this.jigsaw || !this.currentPuzzleMeta) return null;
    if (!this.currentPuzzleMeta.stats) {
      this.currentPuzzleMeta = {
        ...this.currentPuzzleMeta,
        stats: createInitialPuzzleStats(
          this.jigsaw.totalTiles,
          this.jigsaw.getTileGroupsLeft(),
          Date.now(),
          { isLegacyUntracked: true }
        ),
      };
    }
    return this.currentPuzzleMeta.stats!;
  }

  private flushPlayTime(): void {
    const dt = this.playTimer.tick();
    if (dt > 0) {
      const stats = this.ensureCurrentStats();
      if (stats && stats.currentRun.completedAt === undefined) {
        stats.currentRun.elapsedMs += dt;
        this.unsavedPlayTimeMs += dt;
      }
    }
    this.updateStatusTimer();
  }

  private recordPlayActivity(): void {
    if (!this.jigsaw || !this.currentPuzzleMeta) return;
    if (this.jigsaw.getTileGroupsLeft() <= 1 || this.isAnyModalOpen()) return;
    const stats = this.ensureCurrentStats();
    if (!stats || stats.currentRun.completedAt !== undefined) return;
    if (!this.sessionCountedForCurrentPuzzle) {
      stats.currentRun.sessions++;
      this.sessionCountedForCurrentPuzzle = true;
    }
    const dt = this.playTimer.recordActivity();
    if (dt > 0) {
      stats.currentRun.elapsedMs += dt;
      this.unsavedPlayTimeMs += dt;
    }
    this.updateStatusTimer();
  }

  private syncTimerEnvironment(): void {
    const shouldPause =
      !this.jigsaw ||
      this.jigsaw.getTileGroupsLeft() <= 1 ||
      document.visibilityState !== 'visible' ||
      !document.hasFocus() ||
      this.isAnyModalOpen();
    const dt = this.playTimer.setEnvironmentPaused(shouldPause);
    if (dt > 0) {
      const stats = this.ensureCurrentStats();
      if (stats && stats.currentRun.completedAt === undefined) {
        stats.currentRun.elapsedMs += dt;
        this.unsavedPlayTimeMs += dt;
      }
    }
    this.updateStatusTimer();
  }

  private updateStatusTimer(): void {
    if (!this.jigsaw || !this.currentPuzzleMeta) {
      this.statusTimerEl.classList.add('hidden');
      this.statusTimerEl.classList.remove('paused', 'done');
      return;
    }
    const stats = this.currentPuzzleMeta.stats;
    const run = stats?.currentRun;
    const isDone = this.jigsaw.getTileGroupsLeft() <= 1;
    if (!run || isUntrackedLegacyCompletedRun(run)) {
      this.statusTimerEl.classList.add('hidden');
      this.statusTimerEl.classList.remove('paused', 'done');
      return;
    }
    this.statusTimerEl.classList.remove('hidden');
    this.statusTimerEl.classList.toggle('done', isDone);
    this.statusTimerEl.classList.toggle('paused', !isDone && !this.playTimer.isRunning);
    const { text, title } = getStatusTimerDisplay(run.elapsedMs, isDone, this.playTimer.isRunning);
    const firstChild = this.statusTimerEl.firstChild;
    if (firstChild && firstChild.nodeType === Node.TEXT_NODE && this.statusTimerEl.childNodes.length === 1) {
      if (firstChild.nodeValue !== text) {
        firstChild.nodeValue = text;
      }
    } else if (this.statusTimerEl.textContent !== text) {
      this.statusTimerEl.textContent = text;
    }
    if (this.statusTimerEl.title !== title) {
      this.statusTimerEl.title = title;
    }
  }

  private completeCurrentRun(): void {
    if (!this.jigsaw) return;
    this.flushPlayTime();
    const stats = this.ensureCurrentStats();
    if (!stats) return;
    const run = stats.currentRun;
    if (run.completedAt === undefined) {
      run.completedAt = Date.now();
    }
    recordProgressSample(run, this.jigsaw.totalTiles, 1, true);
    this.playTimer.setEnvironmentPaused(true);
    this.updateStatus();
    this.updateStatusTimer();
    this.markDirty(true);
  }

  private async openReplayDialogForPuzzle(puzzleId: string): Promise<void> {
    if (puzzleId === this.currentPuzzleId && this.jigsaw && this.currentPuzzleMeta) {
      this.flushPlayTime();
      const totalTiles = this.jigsaw.totalTiles;
      const groupsLeft = this.jigsaw.getTileGroupsLeft();
      this.replayModal.open({
        puzzleId,
        title: this.currentPuzzleMeta.title,
        totalTiles,
        groupsLeft,
        progress: calculateProgress(totalTiles, groupsLeft),
        stats: this.currentPuzzleMeta.stats,
      });
      return;
    }
    const loaded = await this.repo.loadPuzzle(puzzleId);
    if (!loaded) {
      await appDialog.alert({
        title: t('common.error'),
        message: t('app.error.notFound'),
        tone: 'error',
      });
      return;
    }
    this.replayModal.open({
      puzzleId: loaded.meta.id,
      title: loaded.meta.title,
      totalTiles: loaded.meta.totalTiles,
      groupsLeft: loaded.meta.groupsLeft,
      progress: loaded.meta.progress,
      stats: loaded.meta.stats,
    });
  }

  private async replayPuzzleWithSamePieces(puzzleId: string, options: ReplayOptions): Promise<void> {
    if (this.isLoadingPuzzle) return;
    if (!(await this.confirmDiscardUnsavedChanges(t('app.action.replay')))) return;

    this.isLoadingPuzzle = true;
    const isInPlace =
      !options.asCopy &&
      puzzleId === this.currentPuzzleId &&
      Boolean(this.jigsaw) &&
      Boolean(this.currentPuzzleMeta);
    const inPlaceTiles = isInPlace ? this.jigsaw!.totalTiles : 0;
    const isLargeInPlace = inPlaceTiles >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD;

    this.loadingOverlay.begin({
      title: t('loading.replaying'),
      subtitle: isInPlace && this.currentPuzzleMeta
        ? this.formatLoadingSubtitle(this.currentPuzzleMeta.title, inPlaceTiles)
        : undefined,
      stage: isInPlace ? t('loading.stage.tiles') : t('loading.stage.storage'),
      progress: isInPlace ? 0.1 : null,
      immediate: isLargeInPlace,
    });

    let loadedJigsaw: Jigsaw | null = null;
    let preparedRenderer: JigsawRenderer | null = null;

    try {
      if (isLargeInPlace) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }
      await this.autoSave.flush();
      const now = Date.now();

      // Case A: In-place replay of currently open puzzle
      if (isInPlace && this.jigsaw && this.currentPuzzleMeta) {
        this.flushPlayTime();
        this.cancelCompletionCelebration(false);
        this.clearLiftAnimation();
        this.disposeSceneCache();

        for (const tile of this.jigsaw.getAllTiles()) {
          tile.dispose();
        }
        this.jigsawRenderer?.invalidateTileAtlas();
        this.jigsaw.resetWithSamePieces(options.moveToGrid, options.rotate, true);

        if (this.jigsawRenderer && !this.contextLost && !this.gl.isContextLost()) {
          this.loadingOverlay.update({
            stage: t('loading.stage.graphics'),
            progress: 0.25,
          });
          await this.jigsawRenderer.ensureTileAtlasAsync(this.gl, (done, total) => {
            const ratio = total > 0 ? done / total : 1;
            this.loadingOverlay.update({
              stage: total > 0
                ? t('loading.stage.graphicsCount', { done, total })
                : t('loading.stage.graphics'),
              progress: 0.25 + ratio * 0.65,
            });
          });
        }

        const nextStats = archiveAndStartNextRun(this.currentPuzzleMeta.stats, this.jigsaw.totalTiles, now);
        const groupsLeft = this.jigsaw.getTileGroupsLeft();
        const nextMeta: StoredPuzzleMeta = {
          ...this.currentPuzzleMeta,
          totalTiles: this.jigsaw.totalTiles,
          groupsLeft,
          progress: calculateProgress(this.jigsaw.totalTiles, groupsLeft),
          updatedAt: now,
          stats: nextStats,
        };
        this.currentPuzzleMeta = nextMeta;
        this.clearUndoHistory();
        this.sessionCountedForCurrentPuzzle = false;
        this.unsavedPlayTimeMs = 0;
        this.playTimer.reset(false);
        this.clearViewHistory();
        this.viewAll(false, false);
        this.invalidateSceneCache();
        this.adjustBoxButtons();
        this.updateStatus();
        this.updateStatusTimer();
        this.drawNow();

        this.loadingOverlay.update({
          stage: t('loading.stage.saving'),
          progress: 0.94,
        });
        const bytes = this.jigsaw.serialize();
        const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        await this.repo.savePuzzle(nextMeta, {
          puzzleId: nextMeta.id,
          jgwBytes: bufferCopy,
          viewMatrix: this.getViewMatrixTuple(),
          background: this.getCurrentBackgroundConfig(),
          boxNames: this.jigsaw.getBoxNames(),
        });
        await this.repo.setLastOpenedPuzzleId(nextMeta.id);
        this.autoSave.reset('saved');
        return;
      }

      // Load target puzzle from repository (Cases B & C)
      const loaded = await this.repo.loadPuzzle(puzzleId);
      if (!loaded) {
        this.loadingOverlay.end();
        await appDialog.alert({
          title: t('common.error'),
          message: t('app.error.loadLibrary'),
          tone: 'error',
        });
        return;
      }

      const isLarge = loaded.meta.totalTiles >= JigsawApp.IMMEDIATE_LOADING_TILES_THRESHOLD;
      this.loadingOverlay.update({
        subtitle: this.formatLoadingSubtitle(loaded.meta.title, loaded.meta.totalTiles),
        stage: t('loading.stage.image'),
        progress: 0.08,
      });
      if (isLarge) {
        await this.loadingOverlay.ensureVisibleAndPaint();
      }

      const img = await blobToImage(loaded.image.blob);
      const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);

      this.loadingOverlay.update({
        stage: t('loading.stage.tiles'),
        progress: 0.14,
      });
      const { jigsaw } = await Jigsaw.deserializeAsync(
        loaded.meta.jgwFileName,
        loaded.state.jgwBytes,
        canvasImg,
        (done, total) => {
          const ratio = total > 0 ? done / total : 1;
          this.loadingOverlay.update({
            stage: total > 0
              ? t('loading.stage.tilesCount', { done, total })
              : t('loading.stage.tiles'),
            progress: 0.14 + ratio * 0.42,
          });
        }
      );
      loadedJigsaw = jigsaw;
      jigsaw.applyBoxNames(loaded.state.boxNames);
      jigsaw.resetWithSamePieces(options.moveToGrid, options.rotate, true);

      const totalTiles = jigsaw.totalTiles;
      const groupsLeft = jigsaw.getTileGroupsLeft();

      const renderer = await this.prepareRendererForJigsaw(jigsaw, 0.56, 0.9);
      preparedRenderer = renderer;

      this.loadingOverlay.update({
        stage: t('loading.stage.saving'),
        progress: 0.93,
      });

      const bytes = jigsaw.serialize();
      const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

      let nextMeta: StoredPuzzleMeta;
      if (options.asCopy) {
        const copyId = generateId();
        nextMeta = {
          ...loaded.meta,
          id: copyId,
          title: t('replay.copySuffix', { title: loaded.meta.title }),
          totalTiles,
          groupsLeft,
          progress: calculateProgress(totalTiles, groupsLeft),
          createdAt: now,
          updatedAt: now,
          stats: createInitialPuzzleStats(totalTiles, groupsLeft, now),
        };
      } else {
        nextMeta = {
          ...loaded.meta,
          totalTiles,
          groupsLeft,
          progress: calculateProgress(totalTiles, groupsLeft),
          updatedAt: now,
          stats: archiveAndStartNextRun(loaded.meta.stats, totalTiles, now),
        };
      }

      this.currentPuzzleId = nextMeta.id;
      this.currentPuzzleMeta = nextMeta;
      this.currentStoredImage = loaded.image;
      this.applyBackgroundConfig(loaded.state.background);
      this.setJigsaw(jigsaw, undefined, renderer, true);
      loadedJigsaw = null;
      preparedRenderer = null;

      await this.repo.savePuzzle(nextMeta, {
        puzzleId: nextMeta.id,
        jgwBytes: bufferCopy,
        viewMatrix: this.getViewMatrixTuple(),
        background: this.getCurrentBackgroundConfig(),
        boxNames: jigsaw.getBoxNames(),
      });
      await this.repo.setLastOpenedPuzzleId(nextMeta.id);
      this.unsavedPlayTimeMs = 0;
      this.autoSave.reset('saved');
    } catch (err) {
      preparedRenderer?.dispose();
      loadedJigsaw?.dispose();
      this.loadingOverlay.end();
      await appDialog.alert({
        title: t('common.error'),
        message: t('app.error.replay', { msg: (err as Error).message }),
        tone: 'error',
      });
    } finally {
      this.loadingOverlay.end();
      this.isLoadingPuzzle = false;
      this.syncTimerEnvironment();
    }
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
        this.getCurrentBackgroundConfig(),
        this.jigsaw.getBoxNames()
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
      loaded.state.background,
      loaded.state.boxNames
    );
    this.triggerDownload(new Blob([zipBytes as BufferSource], { type: 'application/zip' }), downloadName);
  }

  private openCutConfigInPathEditor(title: string, cutConfig: PuzzleCutConfig): void {
    const method = parsePuzzleCutConfigMethod(cutConfig);
    if (!method) return;
    this.pathEditorModal.open({
      initialMethod: method,
      contextLabel: t('path.contextBanner', { title }),
    });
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
        this.playTimer.reset(true);
        this.sessionCountedForCurrentPuzzle = false;
        this.unsavedPlayTimeMs = 0;
        this.clearUndoHistory();
        this.updateToolbarEnabled(false);
        this.referencePanel.onPuzzleChanged(false);
        this.updateStatus();
        this.updateStatusTimer();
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
        const bestRun = getBestCompletedRun(item.stats);
        const completedCount = item.stats ? getAllCompletedRuns(item.stats).length : (item.groupsLeft <= 1 ? 1 : 0);
        const isDone = item.groupsLeft <= 1;
        const timePart = isDone
          ? bestRun
            ? ` · 🏆 ${formatDuration(bestRun.elapsedMs)}${completedCount > 1 ? ` (${completedCount}×)` : ''}`
            : ''
          : (item.stats?.currentRun.elapsedMs ?? 0) > 0
            ? ` · ${formatDuration(item.stats!.currentRun.elapsedMs)}`
            : '';
        meta.textContent = t('empty.recentMeta', {
          tiles: item.totalTiles,
          status: isDone ? t('toolbar.statusDone') : `${pct}%`,
          time: timePart,
        });
        info.append(title, meta);

        chip.appendChild(info);
        chip.addEventListener('click', () => void this.openStoredPuzzle(item.id));
        listEl.appendChild(chip);
      }
    } catch {
      wrap.classList.add('hidden');
    }
  }

  private setJigsaw(
    jigsaw: Jigsaw,
    savedViewMatrix?: ViewMatrixTuple,
    preparedRenderer?: JigsawRenderer,
    immediateDraw = false
  ): void {
    this.cancelCompletionCelebration(false);
    this.jigsawRenderer?.dispose();
    if (this.jigsaw) this.jigsaw.dispose();
    this.disposeSceneCache();
    this.clearLiftAnimation();
    this.jigsaw = jigsaw;
    this.jigsawRenderer = preparedRenderer ?? new JigsawRenderer(jigsaw);
    this.leftDown = false;
    this.rightDown = false;
    this.middleDown = false;
    this.suppressNextContextMenu = false;
    this.rightDownBadgeBoxId = null;
    this.rightDidPan = false;
    this.wheelRotation.reset();
    this.clearDragAnchor();
    this.tdx = 0;
    this.tdy = 0;
    this.stopAutoScroll();
    this.dropTargetBoxId = null;
    this.sessionCountedForCurrentPuzzle = false;
    this.unsavedPlayTimeMs = 0;
    this.playTimer.reset(true);
    this.clearUndoHistory();
    this.clearViewHistory();
    this.jigsaw.onTileGroupsLeftChanged = () => {
      this.updateStatus();
      this.markDirty();
    };
    this.emptyState.classList.add('hidden');
    for (const url of this.recentThumbUrls) URL.revokeObjectURL(url);
    this.recentThumbUrls = [];
    this.updateToolbarEnabled(true);
    this.referencePanel.onPuzzleChanged(true);
    this.updateStatus();
    this.syncTimerEnvironment();
    if (savedViewMatrix) {
      this.applyViewMatrixTuple(savedViewMatrix);
    } else {
      this.viewAll(false, false);
    }
    this.updateViewHistoryButtons();
    this.invalidateSceneCache();
    if (immediateDraw) {
      this.drawNow();
    } else {
      this.draw();
    }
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
    this.dragDidRotate = false;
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
    if (this.loadingOverlay?.isActive()) return true;
    return ['#modal-app-dialog', '#modal-new', '#modal-library', '#modal-jgw-image', '#modal-path', '#modal-colors', '#modal-stats', '#modal-replay', '#modal-help'].some((sel) => {
      const el = document.querySelector(sel);
      return Boolean(el && !el.classList.contains('hidden'));
    });
  }

  private performUndo(): void {
    if (!this.jigsaw || this.leftDown || this.middleDown) return;
    this.clearWheelUndoCoalescing();
    const prev = this.undoHistory.undo(this.jigsaw.captureState());
    if (!prev) return;
    const wasCompleted = this.jigsaw.getTileGroupsLeft() <= 1;
    this.cancelCompletionCelebration(false);
    this.clearLiftAnimation();
    this.jigsaw.restoreState(prev);
    const stats = this.ensureCurrentStats();
    if (stats) {
      stats.currentRun.undos++;
      if (wasCompleted && this.jigsaw.getTileGroupsLeft() > 1) {
        stats.currentRun.completedAt = undefined;
      }
      recordProgressSample(stats.currentRun, this.jigsaw.totalTiles, this.jigsaw.getTileGroupsLeft());
    }
    this.syncTimerEnvironment();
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
    const wasCompleted = this.jigsaw.getTileGroupsLeft() <= 1;
    this.cancelCompletionCelebration(false);
    this.clearLiftAnimation();
    this.jigsaw.restoreState(next);
    const stats = this.ensureCurrentStats();
    if (stats) {
      recordProgressSample(stats.currentRun, this.jigsaw.totalTiles, this.jigsaw.getTileGroupsLeft());
    }
    if (!wasCompleted && this.jigsaw.getTileGroupsLeft() <= 1) {
      this.completeCurrentRun();
    }
    this.syncTimerEnvironment();
    this.updateUndoRedoButtons();
    this.invalidateSceneCache();
    this.adjustBoxButtons();
    this.updateStatus();
    this.markDirty();
    this.draw();
  }

  private updateToolbarEnabled(enabled: boolean): void {
    for (const id of ['btn-view-all', 'btn-view-1to1', 'btn-reference', 'btn-hint', 'btn-edges', 'btn-unrotate']) {
      (document.getElementById(id) as HTMLButtonElement).disabled = !enabled;
    }
    this.updateViewHistoryButtons();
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

    const pieceCountText = total === 1 ? t('count.pieceOne') : t('count.pieceMany', { n: total });
    this.statusTitleEl.textContent = name;
    this.statusPiecesEl.textContent = pieceCountText;
    this.statusProgressEl.textContent = isDone ? t('toolbar.statusDone') : `${pct}%`;
    this.statusProgressEl.classList.toggle('done', isDone);
    const pieceLabel = this.jigsaw.nx * this.jigsaw.ny === total
      ? `${this.jigsaw.nx}×${this.jigsaw.ny} (${pieceCountText})`
      : pieceCountText;
    const groupWord = left === 1
      ? t('count.groupOne').replace(/^1 /, '')
      : t('count.groupMany', { n: left }).replace(/^\d+ /, '');
    this.statusText.title = t('toolbar.statusTooltip', { name, pieces: pieceLabel, left, groupWord });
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

  private removeExtraBox(boxId: number): boolean {
    if (!this.jigsaw) return false;
    this.clearWheelUndoCoalescing();
    const before = this.jigsaw.captureState();
    if (!this.jigsaw.removeBox(boxId)) return false;
    this.dropTargetBoxId = this.jigsaw.dropTargetBoxId;
    this.pushUndoSnapshot(before);
    this.invalidateSceneCache();
    this.adjustBoxButtons();
    this.autoSave.markDirty();
    this.draw();
    return true;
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
    onToggleDropTarget: () => void,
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
    btn.addEventListener('click', (e) => {
      this.boxPreviewPopover.hide();
      if (e.altKey) {
        e.preventDefault();
        onToggleDropTarget();
        return;
      }
      onClick();
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.boxPreviewPopover.hide();
      onToggleDropTarget();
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
      onToggleDropTarget();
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
    let key = `${getLocale()}|drop:${this.dropTargetBoxId ?? ''}|0:${looseCount}:${backColor.r},${backColor.g},${backColor.b};`;
    for (let i = 0; i < counts.length; i++) {
      const c = this.jigsaw.getBoxColor(i + 1);
      const name = this.jigsaw.getBoxName(i + 1);
      key += `${i + 1}:${counts[i]}:${c.r},${c.g},${c.b}:${name};`;
    }
    if (key === this.lastBoxButtonsKey) return;
    this.lastBoxButtonsKey = key;

    this.boxButtonsContainer.replaceChildren();
    {
      const isEmpty = looseCount <= 0;
      const countLabel = isEmpty
        ? t('common.emptyLower')
        : looseCount === 1
          ? t('count.groupOne')
          : t('count.groupMany', { n: looseCount });
      const isDropTarget = this.dropTargetBoxId === 0;
      const title = isDropTarget
        ? t('box.btn.freeTarget', { count: countLabel })
        : t('box.btn.free', { count: countLabel });
      this.boxButtonsContainer.appendChild(
        this.createBoxButton(
          0,
          '0',
          title,
          backColor,
          () => {
            if (this.jigsaw && this.jigsaw.getTileGroupsCount() > 0) {
              this.cancelCompletionCelebration(true);
              this.viewTileGroups(true, true);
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
      const countLabel = isEmpty
        ? t('common.emptyLower')
        : counts[i] === 1
          ? t('count.groupOne')
          : t('count.groupMany', { n: counts[i] });
      const isDropTarget = this.dropTargetBoxId === boxId;
      const customName = this.jigsaw.getBoxName(boxId);
      const boxTitle = customName
        ? t('box.labelWithName', { label, name: customName })
        : t('box.label', { label });
      const title = isDropTarget
        ? t('box.btn.boxTarget', { box: boxTitle, count: countLabel })
        : t('box.btn.box', { box: boxTitle, count: countLabel });
      this.boxButtonsContainer.appendChild(
        this.createBoxButton(
          boxId,
          label,
          title,
          c,
          () => {
            if (this.jigsaw && this.jigsaw.getBoxCounts()[i] > 0) {
              this.cancelCompletionCelebration(true);
              this.viewBox(boxId, true, true);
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
      addBtn.title = t('box.btn.addTitle', { label: nextLabel });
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
      this.referencePanel.onContainerResized();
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
    this.canvas.addEventListener('dblclick', (e) => this.onCanvasDoubleClick(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', (e) => this.onMouseUp(e));
    document.addEventListener('mouseleave', (e) => {
      this.boxPreviewPopover.hide();
      this.onDocumentMouseLeave(e);
    });
    window.addEventListener('blur', () => {
      this.syncTimerEnvironment();
      this.tdx = 0;
      this.tdy = 0;
      this.stopAutoScroll();
      this.rightDown = false;
      this.suppressNextContextMenu = false;
      this.rightDownBadgeBoxId = null;
      this.rightDidPan = false;
      this.wheelRotation.reset();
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
        this.dragDidRotate = false;
        this.selectStart = { ...this.lastPosDevice };
        this.selectEnd = { ...this.lastPosDevice };
        this.jigsaw?.unselectTile();
        this.jigsaw?.unselectBox();
        this.invalidateSceneCache();
        this.draw();
      }
    });
    window.addEventListener('focus', () => {
      this.syncTimerEnvironment();
    });
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.onKeyDown(e));

    // Auto-save flush synchronously started on tab switch or page close
    window.addEventListener('beforeunload', (e) => {
      if (this.jigsaw && !Settings.instance.autoSaveEnabled && this.autoSave.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    document.addEventListener('visibilitychange', () => {
      this.syncTimerEnvironment();
      if (document.visibilityState === 'hidden') {
        if (this.unsavedPlayTimeMs >= 3000) this.markDirty();
        this.autoSave.flushSync();
        this.scheduleSceneCacheHiddenDispose();
      } else {
        this.cancelSceneCacheHiddenDispose();
      }
    });
    window.addEventListener('pagehide', () => {
      this.flushPlayTime();
      if (this.unsavedPlayTimeMs >= 3000) this.markDirty();
      this.autoSave.flushSync();
      this.releaseGpuForPageHide();
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) this.onPageShowPersisted();
    });

    // Global Drag & Drop for images, .jgwz and .jgw files
    window.addEventListener('dragenter', (e) => {
      if (this.loadingOverlay.isActive()) return;
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      this.dragCounter++;
      this.dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragover', (e) => {
      if (this.loadingOverlay.isActive()) return;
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
      if (this.loadingOverlay.isActive()) {
        e.preventDefault();
        return;
      }
      // If dropped directly inside a modal dropzone, let its own handler take it
      if ((e.target as HTMLElement | null)?.closest('#new-dropzone, #jgw-image-dropzone')) return;
      if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      void this.importFiles(e.dataTransfer.files);
    });

    // Clipboard paste (Ctrl+V) for images
    window.addEventListener('paste', (e) => {
      if (this.loadingOverlay.isActive()) return;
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

  private onCanvasDoubleClick(e: MouseEvent): void {
    if (!this.jigsaw || appDialog.isOpen()) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const posWorld = this.deviceToWorld(this.getDevicePos(e));
    const hitBadgeBoxId = this.jigsaw.hitBoxBadge(posWorld);
    if (hitBadgeBoxId === null) return;
    e.preventDefault();
    this.boxPreviewPopover.hide();
    this.clearLiftAnimation();
    void this.promptRenameBox(hitBadgeBoxId);
  }

  private async promptRenameBox(boxId: number): Promise<void> {
    if (!this.jigsaw || appDialog.isOpen()) return;
    const jigsaw = this.jigsaw;
    const label = getBoxLabel(boxId);
    const currentName = jigsaw.getBoxName(boxId);
    const next = await appDialog.prompt({
      title: t('box.rename.title', { label }),
      message: t('box.rename.message'),
      defaultValue: currentName,
      placeholder: t('box.rename.placeholder'),
      confirmLabel: t('common.save'),
      maxLength: MAX_BOX_NAME_LENGTH,
    });
    if (next === null || this.jigsaw !== jigsaw) return;
    if (jigsaw.setBoxName(boxId, next)) {
      this.invalidateSceneCache();
      this.adjustBoxButtons();
      this.markDirty();
      this.draw();
    }
  }

  private onMouseDown(e: MouseEvent): void {
    this.boxPreviewPopover.hide();
    if (!this.jigsaw) return;
    this.cancelCompletionCelebration(true);
    this.cancelViewTransition();
    this.recordPlayActivity();
    this.invalidateSceneCache();
    const posDev = this.getDevicePos(e);
    const posWorld = this.deviceToWorld(posDev);

    if (e.button === 0) {
      if (e.altKey) {
        const hitBadgeBoxId = this.jigsaw.hitBoxBadge(posWorld);
        if (hitBadgeBoxId !== null) {
          e.preventDefault();
          this.toggleDropTargetBox(hitBadgeBoxId);
          this.lastPosDevice = posDev;
          return;
        }
      }
      this.leftDown = true;
      this.jigsaw.unselectBox();
      this.clearDragAnchor();
      this.pendingDragSnapshot = null;
      this.dragDidMutate = false;
      this.dragDidRotate = false;
      if (e.shiftKey) {
        this.jigsaw.toggleSelectionIfHit(posWorld);
      } else if (!e.ctrlKey) {
        const before = this.jigsaw.captureState();
        this.jigsaw.select(posWorld);
        if (this.jigsaw.selected) {
          this.startLiftUp();
        } else {
          this.jigsaw.unselectAll();
          this.jigsaw.selectBox(posWorld);
          if (this.jigsaw.selectedBox) {
            this.startLiftUp();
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
      this.rightDownPos = { ...posDev };
      this.rightDidPan = false;
      this.rightDownBadgeBoxId = !this.leftDown ? this.jigsaw.hitBoxBadge(posWorld) : null;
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
    const now = performance.now();
    if (now - this.lastMouseMoveActivityAt >= 1000 && e.target === this.canvas) {
      this.lastMouseMoveActivityAt = now;
      this.recordPlayActivity();
    }
    const posDev = this.getDevicePos(e);

    // Sync button state with the browser's live bitmask in case a mouseup was missed
    // while the pointer was outside the window.
    if (this.rightDown && (e.buttons & 2) === 0) {
      this.rightDown = false;
      this.suppressNextContextMenu = false;
      this.rightDownBadgeBoxId = null;
      this.rightDidPan = false;
      this.wheelRotation.reset();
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
      if (!this.rightDidPan && Math.hypot(posDev.x - this.rightDownPos.x, posDev.y - this.rightDownPos.y) > 4) {
        this.rightDidPan = true;
      }
      const panDx = posDev.x - this.lastPosDevice.x;
      const panDy = posDev.y - this.lastPosDevice.y;
      if (panDx !== 0 || panDy !== 0) {
        this.cancelViewTransition();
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
      const toggleBadgeBoxId = !this.rightDidPan && !this.leftDown ? this.rightDownBadgeBoxId : null;
      this.rightDown = false;
      this.rightDownBadgeBoxId = null;
      this.rightDidPan = false;
      if (toggleBadgeBoxId !== null) {
        this.toggleDropTargetBox(toggleBadgeBoxId);
      }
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
    this.wheelRotation.reset();

    const hadActiveEdit = Boolean(this.jigsaw.selected || this.jigsaw.selectedBox);
    const draggedTileGroup = Boolean(this.jigsaw.selected);
    const groupsBefore = this.jigsaw.getTileGroupsLeft();
    let matched = false;
    let movedToDropBox = false;
    if (this.jigsaw.selected) {
      const droppedGroups = [...this.jigsaw.getLiftedGroups()];
      const result = this.jigsaw.releaseSelected(
        e.ctrlKey ? null : this.dropTargetBoxId
      );
      matched = result.matched;
      movedToDropBox = result.movedToDropBox;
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
    const stats = this.ensureCurrentStats();
    if (stats && stats.currentRun.completedAt === undefined) {
      if (draggedTileGroup && this.dragDidMutate) {
        stats.currentRun.moves++;
      }
      if (movedToDropBox) {
        stats.currentRun.boxMoves++;
      }
      if (matched) {
        const groupsAfter = this.jigsaw.getTileGroupsLeft();
        const mergedDelta = Math.max(1, groupsBefore - groupsAfter);
        stats.currentRun.merges += mergedDelta;
        recordProgressSample(stats.currentRun, this.jigsaw.totalTiles, groupsAfter);
      }
    }
    if (this.pendingDragSnapshot && this.dragDidMutate) {
      this.pushUndoSnapshot(this.pendingDragSnapshot);
    }
    this.pendingDragSnapshot = null;
    this.dragDidMutate = false;
    this.dragDidRotate = false;
    if (hadActiveEdit) {
      this.markDirty();
    }
    if (matched && groupsBefore > 1 && this.jigsaw.getTileGroupsLeft() === 1) {
      this.completeCurrentRun();
      this.startCompletionCelebration();
    }
    this.draw();
  }

  private zoomAtWorldPoint(posWorld: Point, scale: number): void {
    this.cancelViewTransition();
    const curScale = Math.hypot(this.viewMatrix.m11, this.viewMatrix.m12) || 1;
    const targetScale = Math.max(0.02, Math.min(20, curScale * scale));
    const effectiveScale = targetScale / curScale;
    this.viewMatrix.translate(posWorld.x, posWorld.y);
    this.viewMatrix.scale(effectiveScale, effectiveScale);
    this.viewMatrix.translate(-posWorld.x, -posWorld.y);
    this.updateViewHistoryButtons();
    this.draw();
  }

  private rotateGroupSteps(group: TileGroup, pivotWorld: Point, steps: number): void {
    if (steps === 0 || !this.jigsaw) return;

    if (this.jigsaw.selected === group && this.pendingDragSnapshot) {
      this.dragDidMutate = true;
      if (!this.dragDidRotate) {
        this.dragDidRotate = true;
        const stats = this.ensureCurrentStats();
        if (stats && stats.currentRun.completedAt === undefined) {
          stats.currentRun.rotations++;
        }
      }
    } else {
      if (this.wheelUndoGroup !== group) {
        this.pushUndoSnapshot(this.jigsaw.captureState());
        this.wheelUndoGroup = group;
        const stats = this.ensureCurrentStats();
        if (stats && stats.currentRun.completedAt === undefined) {
          stats.currentRun.rotations++;
        }
      }
      window.clearTimeout(this.wheelUndoTimer);
      this.wheelUndoTimer = window.setTimeout(() => {
        this.wheelUndoGroup = null;
        this.wheelUndoTimer = undefined;
      }, 500);
    }

    group.rotate(pivotWorld.x, pivotWorld.y, steps * (360 / 32));
    if (group.box) {
      group.box.recalculateBounds();
    }
    if (!this.jigsaw.selected) this.invalidateSceneCache();
    this.markDirty();
    this.draw();
  }

  private onWheel(e: WheelEvent): void {
    if (!this.jigsaw) return;
    e.preventDefault();
    this.cancelCompletionCelebration(true);
    this.recordPlayActivity();

    const posDev = this.getDevicePos(e);
    const posWorld = this.deviceToWorld(posDev);

    let selected: TileGroup | null = null;
    if (!e.ctrlKey) {
      if (this.jigsaw.selected) {
        selected = this.jigsaw.selected;
      } else {
        const hitTile = this.jigsaw.hit(posWorld);
        if (hitTile) selected = hitTile.tileGroup;
      }
    }

    if (e.deltaY === 0) return;

    if (!selected) {
      const scale = computeWheelZoomScale(e.deltaY, e.deltaMode, e.ctrlKey, e.altKey);
      this.zoomAtWorldPoint(posWorld, scale);
      return;
    }

    const steps = this.wheelRotation.consume(e.deltaY, e.deltaMode, selected);
    if (steps !== 0) {
      this.rotateGroupSteps(selected, posWorld, steps);
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.loadingOverlay.isActive()) return;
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
        if (e.key === 'ArrowLeft' && !e.shiftKey) {
          e.preventDefault();
          this.navigateViewBack();
          return;
        }
        if (e.key === 'ArrowRight' && !e.shiftKey) {
          e.preventDefault();
          this.navigateViewForward();
          return;
        }
        if (e.key === 'ArrowDown' && !e.shiftKey) {
          e.preventDefault();
          this.markCurrentView();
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
      if (appDialog.isOpen()) {
        appDialog.closeActiveAsCancel();
        return;
      }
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
        this.debugPopover.isOpen() ||
        this.displayPopover.isOpen() ||
        this.backgroundPopover.isOpen() ||
        this.soundPopover.isOpen();
      this.newPuzzleModal.close();
      this.libraryModal.close();
      this.statsModal.close();
      this.replayModal.close();
      this.helpModal.close();
      this.closeJgwImageModal();
      this.colorsModal.close();
      this.debugPopover.close();
      this.displayPopover.close();
      this.backgroundPopover.close();
      this.soundPopover.close();
      this.boxPreviewPopover.hide();
      if (!hadOpenModal && this.dropTargetBoxId !== null) {
        this.setDropTargetBox(null);
      } else if (!hadOpenModal && this.referencePanel.isOpen()) {
        this.referencePanel.close();
      }
      return;
    }

    if (
      (e.code === 'Space' || e.key === ' ') &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.repeat &&
      this.jigsaw &&
      !this.leftDown &&
      !this.middleDown &&
      !this.rightDown &&
      !this.isAnyModalOpen()
    ) {
      const target = e.target as HTMLElement | null;
      const isInteractiveTarget =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLButtonElement ||
        target?.getAttribute('role') === 'button';
      if (!isInteractiveTarget) {
        e.preventDefault();
        this.referencePanel.toggle();
        return;
      }
    }

    if (!this.jigsaw) return;
    if (e.ctrlKey || e.metaKey || e.altKey || this.isAnyModalOpen()) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (this.middleDown) return;

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const posWorld = this.deviceToWorld(this.lastPosDevice);
      const targetGroup = this.jigsaw.selected ?? this.jigsaw.hit(posWorld)?.tileGroup ?? null;
      if (targetGroup) {
        e.preventDefault();
        this.cancelCompletionCelebration(true);
        this.recordPlayActivity();
        const magnitude = e.shiftKey ? 8 : 1;
        const steps = e.key === 'ArrowLeft' ? -magnitude : magnitude;
        this.rotateGroupSteps(targetGroup, posWorld, steps);
        return;
      }
    }

    if (!this.leftDown && (!e.shiftKey || e.key === '+')) {
      const isZoomIn = e.key === '+' || e.code === 'NumpadAdd';
      const isZoomOut = e.key === '-' || e.code === 'NumpadSubtract';
      if (isZoomIn || isZoomOut) {
        e.preventDefault();
        this.cancelCompletionCelebration(true);
        this.recordPlayActivity();
        const insideCanvas =
          this.lastPosDevice.x >= 0 &&
          this.lastPosDevice.x <= this.canvasCssWidth &&
          this.lastPosDevice.y >= 0 &&
          this.lastPosDevice.y <= this.canvasCssHeight;
        const anchorDev = insideCanvas
          ? this.lastPosDevice
          : { x: this.canvasCssWidth * 0.5, y: this.canvasCssHeight * 0.5 };
        const scale = Math.pow(0.9995, isZoomIn ? -240 : 240);
        this.zoomAtWorldPoint(this.deviceToWorld(anchorDev), scale);
        return;
      }
    }

    if (this.leftDown) return;
    const box = parseBoxKey(e.key);
    if (box !== null) {
      this.recordPlayActivity();
      this.clearWheelUndoCoalescing();
      const posWorld = this.deviceToWorld(this.lastPosDevice);
      const before = this.jigsaw.captureState();
      if (this.jigsaw.moveToBoxAt(posWorld, box)) {
        const stats = this.ensureCurrentStats();
        if (stats && stats.currentRun.completedAt === undefined) {
          stats.currentRun.boxMoves++;
        }
        this.pushUndoSnapshot(before);
        this.invalidateSceneCache();
        this.markDirty();
        this.draw();
      }
    }
  }

  private moveAll(tdx: number, tdy: number, ctrlKey: boolean): void {
    if (tdx !== 0 || tdy !== 0) {
      this.cancelViewTransition();
    }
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

  private getViewportSize(): { width: number; height: number } {
    if (this.canvasCssWidth > 0 && this.canvasCssHeight > 0) {
      return { width: this.canvasCssWidth, height: this.canvasCssHeight };
    }
    const rect = this.canvas.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }

  private captureCurrentView(): ViewBookmark | null {
    const { width, height } = this.getViewportSize();
    return captureViewBookmark(this.viewMatrix, width, height);
  }

  private getLogicalCurrentView(): ViewBookmark | null {
    return this.viewTransition ? this.viewTransition.to : this.captureCurrentView();
  }

  private prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  private cancelViewTransition(): void {
    this.viewTransition = null;
  }

  private clearViewHistory(): void {
    this.cancelViewTransition();
    this.viewHistory.clear();
    if (this.viewMarkPulseTimer !== undefined) {
      window.clearTimeout(this.viewMarkPulseTimer);
      this.viewMarkPulseTimer = undefined;
    }
    this.btnViewMark.classList.remove('is-just-marked');
    this.lastViewHistoryUiKey = '';
    this.updateViewHistoryButtons();
  }

  private syncDraggedToPointer(): void {
    if (!this.jigsaw || (!this.jigsaw.selected && !this.jigsaw.selectedBox)) return;
    const clampedDev = this.clampToCanvas(this.lastPosDevice);
    this.moveDraggedToWorld(this.deviceToWorld(clampedDev), 0, 0);
  }

  private startViewTransition(target: ViewBookmark, animate = true): void {
    this.tdx = 0;
    this.tdy = 0;
    this.stopAutoScroll();
    const { width, height } = this.getViewportSize();
    const from = this.captureCurrentView();
    if (!animate || !from || areViewBookmarksNearlyEqual(from, target) || this.prefersReducedMotion()) {
      this.viewTransition = null;
      applyViewBookmark(this.viewMatrix, target, width, height);
      this.syncDraggedToPointer();
      this.invalidateSceneCache();
    } else {
      this.viewTransition = {
        from,
        to: target,
        startTime: performance.now(),
        durationMs: VIEW_TRANSITION_DURATION_MS,
      };
      this.invalidateSceneCache();
    }
    this.updateViewHistoryButtons();
    this.draw();
  }

  private jumpToViewBookmark(target: ViewBookmark | null, recordHistory: boolean, animate: boolean): void {
    if (!target) return;
    if (recordHistory) {
      const before = this.getLogicalCurrentView();
      if (before) this.viewHistory.recordJump(before, target);
    }
    this.startViewTransition(target, animate);
  }

  private navigateViewBack(): void {
    if (!this.jigsaw || this.rightDown || this.middleDown) return;
    if (this.leftDown && !this.jigsaw.selected && !this.jigsaw.selectedBox) return;
    const current = this.getLogicalCurrentView();
    if (!current) return;
    const prev = this.viewHistory.back(current);
    if (!prev) return;
    this.cancelCompletionCelebration(true);
    this.recordPlayActivity();
    this.startViewTransition(prev, true);
  }

  private navigateViewForward(): void {
    if (!this.jigsaw || this.rightDown || this.middleDown) return;
    if (this.leftDown && !this.jigsaw.selected && !this.jigsaw.selectedBox) return;
    const current = this.getLogicalCurrentView();
    if (!current) return;
    const next = this.viewHistory.forward(current);
    if (!next) return;
    this.cancelCompletionCelebration(true);
    this.recordPlayActivity();
    this.startViewTransition(next, true);
  }

  private markCurrentView(): void {
    if (!this.jigsaw) return;
    const current = this.getLogicalCurrentView();
    if (!current) return;
    this.recordPlayActivity();
    this.viewHistory.mark(current);

    if (this.viewMarkPulseTimer !== undefined) {
      window.clearTimeout(this.viewMarkPulseTimer);
      this.viewMarkPulseTimer = undefined;
    }
    this.btnViewMark.classList.remove('is-just-marked');
    void this.btnViewMark.offsetWidth;
    this.btnViewMark.classList.add('is-just-marked');
    this.viewMarkPulseTimer = window.setTimeout(() => {
      this.viewMarkPulseTimer = undefined;
      this.btnViewMark.classList.remove('is-just-marked');
    }, 360);

    this.lastViewHistoryUiKey = '';
    this.updateViewHistoryButtons();
  }

  private updateViewHistoryButtons(): void {
    const hasPuzzle = Boolean(this.jigsaw);
    const logicalCurrent = hasPuzzle ? this.getLogicalCurrentView() : null;
    const canBack = hasPuzzle && this.viewHistory.canBack(logicalCurrent);
    const canForward = hasPuzzle && this.viewHistory.canForward(logicalCurrent);
    const isMarked = hasPuzzle && this.viewHistory.isCurrentMarked(logicalCurrent);
    const key = `${hasPuzzle ? 1 : 0}|${canBack ? 1 : 0}|${canForward ? 1 : 0}|${isMarked ? 1 : 0}`;
    if (key === this.lastViewHistoryUiKey) return;
    this.lastViewHistoryUiKey = key;
    this.btnViewBack.disabled = !canBack;
    this.btnViewForward.disabled = !canForward;
    this.btnViewMark.disabled = !hasPuzzle;
    this.btnViewMark.setAttribute('aria-pressed', String(isMarked));
    this.btnViewMark.title = isMarked
      ? t('toolbar.viewMarkActiveTitle')
      : t('toolbar.viewMarkTitle');
  }

  private viewAll(recordHistory = false, animate = false): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBounds(), recordHistory, animate);
  }

  private viewTileGroups(recordHistory = false, animate = false): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBoundsTileGroups(), recordHistory, animate);
  }

  private viewBox(boxId: number, recordHistory = false, animate = false): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBoundsBox(boxId), recordHistory, animate);
  }

  private view1To1(recordHistory = false, animate = false): void {
    const current = this.getLogicalCurrentView();
    if (!current) return;
    const target: ViewBookmark = {
      centerX: current.centerX,
      centerY: current.centerY,
      scale: 1,
    };
    this.jumpToViewBookmark(target, recordHistory, animate);
  }

  private viewTransform(bounds: Bounds | null, recordHistory = false, animate = false): void {
    const { width, height } = this.getViewportSize();
    const target = computeBoundsViewBookmark(bounds, width, height, 20);
    this.jumpToViewBookmark(target, recordHistory, animate);
  }

  private clearLiftAnimation(): void {
    this.settlingGroups.clear();
    this.settlingBox = null;
    this.liftStartValue = 0;
    this.liftTargetValue = 0;
    this.liftCurrentValue = 0;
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
    this.cancelViewTransition();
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

  private startLiftUp(): void {
    if (!Settings.instance.liftAnimation) {
      this.clearLiftAnimation();
      return;
    }
    this.settlingGroups.clear();
    this.settlingBox = null;
    this.liftStartTime = performance.now();
    this.liftStartValue = this.liftCurrentValue;
    this.liftTargetValue = 1;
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
    this.updateViewHistoryButtons();
    const gl = this.gl;
    const width = this.canvasCssWidth;
    const height = this.canvasCssHeight;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    let liftAnimating = false;
    let celebrationAnimating = false;
    let viewTransitionAnimating = false;
    let celebrationCutLineOpacity = 1.0;
    let celebrationSweep: LightSweepState | null = null;
    if (this.jigsaw && this.jigsawRenderer) {
      if (this.viewTransition) {
        const elapsed = performance.now() - this.viewTransition.startTime;
        const rawT =
          this.viewTransition.durationMs > 0
            ? Math.min(1, Math.max(0, elapsed / this.viewTransition.durationMs))
            : 1;
        const current = interpolateViewBookmark(this.viewTransition.from, this.viewTransition.to, rawT);
        applyViewBookmark(this.viewMatrix, current, width, height);
        this.syncDraggedToPointer();
        if (rawT < 1) {
          viewTransitionAnimating = true;
        } else {
          this.viewTransition = null;
          this.invalidateSceneCache();
        }
      }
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
        !this.viewTransition &&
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
          Settings.instance.debugRenderKey,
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

    if (liftAnimating || celebrationAnimating || viewTransitionAnimating) {
      this.draw();
    }
  }
}

new JigsawApp();
