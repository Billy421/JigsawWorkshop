import {
  AlphaOutlineResult,
  SampledRgbaBuffer,
  detectTransparencyFromRgba,
  extractAlphaOutlineFromRgba,
  sampleImageToRgbaBuffer,
} from '../core/AlphaContour';
import {
  deleteContourVertex,
  findNearestContourEdge,
  findNearestContourVertex,
  imagePointsToOutlineResult,
  insertContourVertex,
  moveContourVertex,
  outlineResultToImagePoints,
} from '../core/ContourEdit';
import {
  CutoutBgMode,
  CutoutMethod,
  ForegroundSegmentResult,
  SegmentationSeed,
  featherAlphaMask,
  fillBirchWoodBackground,
  segmentForegroundFromRgba,
} from '../core/ForegroundSegmenter';
import { segmentForegroundGrabCut } from '../core/GrabCutSegmenter';
import { samSegmenter } from '../core/SamSegmenter';
import { getWhimsyThemeName, isSimplePolygon } from '../core/WhimsyShapes';
import { t } from '../i18n';
import {
  PUZZLE_SHAPES,
  PieceGridConfig,
  PuzzleShapeId,
  computeCropSourceRect,
  computeMaxPieceSliderValue,
  computePuzzleGrid,
  getPuzzleShapeName,
  getPuzzleShapeById,
  parseSvgOutline,
} from '../core/PuzzleShapes';
import { Settings } from '../core/Settings';
import { TilePathMethod, TilePathMethodWoodcut } from '../core/TilePathMethod';
import { WHIMSY_THEMES, WhimsyThemeId, getWhimsyShapesForTheme } from '../core/WhimsyShapes';
import { Point } from '../core/types';
import { getApiKey, hasApiKey, setApiKey } from '../images/ApiKeyStore';
import {
  evaluateImageSuitability,
  ImageOrientation,
  ImageSearchSort,
  ImageSource,
  RemoteImageCandidate,
} from '../images/ImageSource';
import { NasaSource } from '../images/NasaSource';
import { PexelsSource } from '../images/PexelsSource';
import { findPixabayAttributionForFileName, PixabaySource } from '../images/PixabaySource';
import { SmkMuseumSource } from '../images/SmkMuseumSource';
import { WikimediaSource } from '../images/WikimediaSource';
import {
  blobToImage,
  estimateRecommendedPieces,
  formatBytes,
  prepareImageForStorage,
  sanitizeFileName,
} from '../storage/ImageUtils';
import { isSafeHttpUrl } from '../storage/PuzzleBundle';
import { PuzzleRepository } from '../storage/PuzzleRepository';
import { ImageAttribution, StoredImage } from '../storage/types';
import { appDialog } from './AppDialog';
import {
  DEFAULT_POSITION_SEED,
  DEFAULT_ROTATION_SEED,
  PREVIEW_PIECE_COUNT,
  PreviewPieceShape,
  generatePreviewShapes,
  renderPiecesPreview,
} from './PiecesPreview';

export interface CreatePuzzleRequest {
  title: string;
  storedImage: StoredImage;
  imgElement: HTMLImageElement;
  nx: number;
  ny: number;
  moveToGrid: boolean;
  rotate: boolean;
  shapeId?: PuzzleShapeId;
  shapeOutlineNorm?: Point[] | null;
  shapeAspect?: number;
  crop?: { zoom: number; panX: number; panY: number } | null;
  explicitCropRect?: { sx: number; sy: number; sw: number; sh: number } | null;
  fillTransparentBackground?: boolean;
  cutoutBgMode?: CutoutBgMode;
  cutoutMaskCanvas?: HTMLCanvasElement | null;
}

export type NewPuzzleStartTab = 'local' | 'stock' | 'saved';

export class NewPuzzleModal {
  private readonly modal = document.getElementById('modal-new')!;
  private readonly stepSource = document.getElementById('new-step-source')!;
  private readonly stepConfig = document.getElementById('new-step-config')!;
  private readonly footerConfig = document.getElementById('new-footer-config')!;

  private readonly tabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#modal-new .tab-btn')
  );
  private readonly tabPanels: Record<NewPuzzleStartTab, HTMLElement> = {
    local: document.getElementById('new-tab-local')!,
    stock: document.getElementById('new-tab-stock')!,
    saved: document.getElementById('new-tab-saved')!,
  };

  // Stock search controls
  private readonly stockProviderSelect = document.getElementById('stock-provider') as HTMLSelectElement;
  private readonly stockQueryInput = document.getElementById('stock-query') as HTMLInputElement;
  private readonly stockMinPiecesSelect = document.getElementById('stock-min-pieces') as HTMLSelectElement;
  private readonly stockOrientationSelect = document.getElementById('stock-orientation') as HTMLSelectElement;
  private readonly stockFeaturedCheck = document.getElementById('stock-featured') as HTMLInputElement;
  private readonly stockFeaturedLabel = document.getElementById('stock-featured-label')!;
  private readonly stockShuffleBtn = document.getElementById('btn-stock-shuffle') as HTMLButtonElement;
  private readonly stockChipsContainer = document.getElementById('stock-chips')!;
  private readonly stockApiKeyPanel = document.getElementById('stock-apikey-panel')!;
  private readonly stockStatus = document.getElementById('stock-status')!;
  private readonly stockGrid = document.getElementById('stock-grid')!;
  private readonly stockMoreBtn = document.getElementById('btn-stock-more') as HTMLButtonElement;

  // Saved images panel
  private readonly savedGrid = document.getElementById('new-saved-grid')!;

  // Config controls
  private readonly titleInput = document.getElementById('new-title') as HTMLInputElement;
  private readonly styleSelect = document.getElementById('new-style') as HTMLSelectElement;
  private readonly whimsyThemeField = document.getElementById('new-whimsy-theme-field')!;
  private readonly whimsyThemeSelect = document.getElementById('new-whimsy-theme') as HTMLSelectElement;
  private readonly shapeField = document.getElementById('new-shape-field')!;
  private readonly shapeSelect = document.getElementById('new-shape') as HTMLSelectElement;
  private readonly shapeSvgBtn = document.getElementById('btn-new-shape-svg') as HTMLButtonElement;
  private readonly shapeCutoutBtn = document.getElementById('btn-new-shape-cutout') as HTMLButtonElement;
  private readonly shapeSvgInput = document.getElementById('file-shape-svg') as HTMLInputElement;
  private readonly cropToolbar = document.getElementById('new-crop-toolbar')!;
  private readonly cropZoomInput = document.getElementById('new-crop-zoom') as HTMLInputElement;
  private readonly cropZoomLabel = document.getElementById('new-crop-zoom-label')!;
  private readonly cropResetBtn = document.getElementById('btn-new-crop-reset') as HTMLButtonElement;
  private readonly alphaToolbar = document.getElementById('new-alpha-toolbar')!;
  private readonly alphaSmoothInput = document.getElementById('new-alpha-smooth') as HTMLInputElement;
  private readonly alphaSmoothLabel = document.getElementById('new-alpha-smooth-label')!;
  private readonly alphaMarginInput = document.getElementById('new-alpha-margin') as HTMLInputElement;
  private readonly alphaMarginLabel = document.getElementById('new-alpha-margin-label')!;
  private readonly cutoutToolbar = document.getElementById('new-cutout-toolbar')!;
  private readonly cutoutMethodSelect = document.getElementById('new-cutout-method') as HTMLSelectElement;
  private readonly cutoutStatusEl = document.getElementById('new-cutout-status')!;
  private readonly cutoutToleranceInput = document.getElementById('new-cutout-tolerance') as HTMLInputElement;
  private readonly cutoutToleranceLabel = document.getElementById('new-cutout-tolerance-label')!;
  private readonly cutoutSmoothInput = document.getElementById('new-cutout-smooth') as HTMLInputElement;
  private readonly cutoutSmoothLabel = document.getElementById('new-cutout-smooth-label')!;
  private readonly cutoutMarginInput = document.getElementById('new-cutout-margin') as HTMLInputElement;
  private readonly cutoutMarginLabel = document.getElementById('new-cutout-margin-label')!;
  private readonly cutoutModeBgBtn = document.getElementById('btn-cutout-mode-bg') as HTMLButtonElement;
  private readonly cutoutModeFgBtn = document.getElementById('btn-cutout-mode-fg') as HTMLButtonElement;
  private readonly cutoutModeContourBtn = document.getElementById('btn-cutout-mode-contour') as HTMLButtonElement;
  private readonly cutoutUndoBtn = document.getElementById('btn-cutout-undo') as HTMLButtonElement;
  private readonly cutoutRedoBtn = document.getElementById('btn-cutout-redo') as HTMLButtonElement;
  private readonly cutoutResetBtn = document.getElementById('btn-cutout-reset') as HTMLButtonElement;
  private readonly cutoutZoomInput = document.getElementById('new-cutout-zoom') as HTMLInputElement;
  private readonly cutoutZoomLabel = document.getElementById('new-cutout-zoom-label')!;
  private readonly cutoutExpandBtn = document.getElementById('btn-cutout-expand') as HTMLButtonElement;
  private readonly newPuzzleGrid = document.querySelector('#new-step-config .new-puzzle-grid') as HTMLElement;
  private readonly cutoutBgModeSelect = document.getElementById('new-cutout-bg-mode') as HTMLSelectElement;
  private readonly cutoutHintEl = document.getElementById('new-cutout-hint')!;
  private readonly styleEditBtn = document.getElementById('btn-new-style-edit') as HTMLButtonElement;
  private readonly rerollBtn = document.getElementById('btn-new-reroll') as HTMLButtonElement;
  private readonly piecesPreviewCanvas = document.getElementById('new-pieces-preview-canvas') as HTMLCanvasElement;
  private readonly piecesInput = document.getElementById('new-pieces') as HTMLInputElement;
  private readonly countLabel = document.getElementById('new-count-label')!;
  private readonly resInfo = document.getElementById('new-res-info')!;
  private readonly attributionInfo = document.getElementById('new-attribution')!;
  private readonly gridInput = document.getElementById('new-grid') as HTMLInputElement;
  private readonly rotInput = document.getElementById('new-rotate') as HTMLInputElement;
  private readonly previewCanvas = document.getElementById('new-preview-canvas') as HTMLCanvasElement;
  private readonly createBtn = document.getElementById('btn-create-puzzle') as HTMLButtonElement;

  private readonly stockSources: Record<'wikimedia' | 'smk' | 'nasa' | 'pexels' | 'pixabay', ImageSource> = {
    wikimedia: new WikimediaSource(),
    smk: new SmkMuseumSource(),
    nasa: new NasaSource(),
    pexels: new PexelsSource(),
    pixabay: new PixabaySource(),
  };
  private activeStockSource: ImageSource = this.stockSources.wikimedia;
  private searchAbort: AbortController | null = null;
  private downloadAbort: AbortController | null = null;
  private stockOffset = 0;
  private stockHasLoadedOnce = false;
  private stockLoading = false;
  private stockSortMode: ImageSearchSort = 'random';
  private seenStockIds = new Set<string>();
  private activeObjectUrls: string[] = [];
  private pixabayThumbWarmed = false;
  private pendingThumbTimers: number[] = [];

  // Pending image state for Step 2
  private cachedSampleBlob: Blob | null = null;
  private pendingStoredImage: StoredImage | null = null;
  private pendingImageEl: HTMLImageElement | null = null;
  private pendingAspect = 1;
  private pendingWidthGreaterHeight = true;
  private previewShapes: PreviewPieceShape[] = [];
  private previewShapeSeed = 12345;
  private previewPositionSeed = DEFAULT_POSITION_SEED;
  private previewRotationSeed = DEFAULT_ROTATION_SEED;
  private selectedShapeId: PuzzleShapeId = 'rectangle';
  private customSvgShape: { name: string; points: Point[]; aspect: number } | null = null;
  private cropZoom = 1;
  private cropPanX = 0;
  private cropPanY = 0;
  private cropDragging = false;
  private cropDragStartX = 0;
  private cropDragStartY = 0;
  private cropDragStartPanX = 0;
  private cropDragStartPanY = 0;
  private pendingAlphaSample: SampledRgbaBuffer | null = null;
  private autoAlphaShape: AlphaOutlineResult | null = null;
  private alphaSmooth = 0.45;
  private alphaMarginPx = 4;
  private autoCutoutShape: AlphaOutlineResult | null = null;
  private cutoutTolerance = 0.45;
  private cutoutSmooth = 0.30;
  private cutoutMarginPx = 1;
  private cutoutMethod: CutoutMethod = 'mbd';
  private cutoutMode: 'bg' | 'fg' | 'contour' = 'bg';
  private samImageKey = 0;
  private samRequestId = 0;
  private lastCutoutSeg: ForegroundSegmentResult | null = null;
  private samToleranceTimer: number | null = null;
  private cutoutStrokes: SegmentationSeed[][] = [];
  private customContourImgPts: Point[] | null = null;
  private cutoutUndoStack: { strokes: SegmentationSeed[][]; customContourImgPts: Point[] | null }[] = [];
  private cutoutRedoStack: { strokes: SegmentationSeed[][]; customContourImgPts: Point[] | null }[] = [];
  private activeCutoutStroke: SegmentationSeed[] | null = null;
  private activeStrokeBeforeSnap: { strokes: SegmentationSeed[][]; customContourImgPts: Point[] | null } | null = null;
  private cutoutPainting = false;
  private cutoutViewZoom = 1;
  private cutoutViewPanX = 0;
  private cutoutViewPanY = 0;
  private cutoutPanning = false;
  private cutoutPanStartX = 0;
  private cutoutPanStartY = 0;
  private cutoutPanOrigX = 0;
  private cutoutPanOrigY = 0;
  private cutoutBgMode: CutoutBgMode = 'original';
  private autoCutoutMaskCanvas: HTMLCanvasElement | null = null;
  private cutoutCompCanvas: HTMLCanvasElement | null = null;
  private contourDragIndex = -1;
  private contourDragSnapshot: { strokes: SegmentationSeed[][]; customContourImgPts: Point[] | null } | null = null;
  private contourDragMoved = false;
  private contourDragStartClientX = 0;
  private contourDragStartClientY = 0;
  private contourHoverVertex = -1;
  private contourHoverEdge: { edgeIndex: number; point: Point } | null = null;
  private contourSelfIntersecting = false;
  private cutoutPreviewExpanded = false;

  constructor(
    private readonly repo: PuzzleRepository,
    private readonly maxTextureSize: number,
    private readonly onCreate: (req: CreatePuzzleRequest) => Promise<boolean | void>,
    private readonly onOpenPathEditor?: () => void,
    private readonly onVisibilityChanged?: () => void
  ) {
    this.initEvents();
    this.populateWhimsyThemes();
    this.populateShapes();
    this.syncStockSourceUI();
  }

  public refreshLocale(): void {
    this.populateShapes();
    this.populateWhimsyThemes();
    this.syncStyleSelection();
    this.cutoutExpandBtn.textContent = this.cutoutPreviewExpanded
      ? t('new.cutout.collapse')
      : t('new.cutout.expand');
    this.syncStockSourceUI();
    if (this.pendingStoredImage) {
      this.renderAttribution(this.pendingStoredImage);
    }
    if (this.isOpen()) {
      if (!this.stepConfig.classList.contains('hidden')) {
        this.updateConfigUI();
      } else if (!this.tabPanels.saved.classList.contains('hidden')) {
        void this.renderSavedImages();
      }
    }
  }

  private populateShapes(): void {
    this.shapeSelect.replaceChildren();
    for (const s of PUZZLE_SHAPES) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.icon} ${getPuzzleShapeName(s.id)}`;
      this.shapeSelect.appendChild(opt);
      if (s.id === 'rectangle' && this.autoAlphaShape) {
        const alphaOpt = document.createElement('option');
        alphaOpt.value = 'auto-alpha';
        alphaOpt.textContent = t('new.shapeAlpha');
        this.shapeSelect.appendChild(alphaOpt);
      }
      if (s.id === 'rectangle' && (this.autoCutoutShape || this.selectedShapeId === 'auto-cutout')) {
        const cutoutOpt = document.createElement('option');
        cutoutOpt.value = 'auto-cutout';
        cutoutOpt.textContent = t('new.shapeCutout');
        this.shapeSelect.appendChild(cutoutOpt);
      }
    }
    if (this.customSvgShape) {
      const opt = document.createElement('option');
      opt.value = 'custom-svg';
      opt.textContent = `📐 ${this.customSvgShape.name}`;
      this.shapeSelect.appendChild(opt);
    }
    this.shapeSelect.value = this.selectedShapeId;
    this.syncShapeUI();
  }

  private recomputeAutoAlphaShape(): void {
    if (!this.pendingAlphaSample) {
      this.autoAlphaShape = null;
      return;
    }
    const s = this.pendingAlphaSample;
    this.autoAlphaShape = extractAlphaOutlineFromRgba(
      s.rgba,
      s.width,
      s.height,
      s.origWidth,
      s.origHeight,
      { smoothing: this.alphaSmooth, marginPx: this.alphaMarginPx }
    );
  }

  private setCutoutPreviewExpanded(expanded: boolean): void {
    if (this.cutoutPreviewExpanded === expanded) return;
    this.cutoutPreviewExpanded = expanded;
    this.newPuzzleGrid.classList.toggle('preview-expanded', expanded);
    this.previewCanvas.width = expanded ? 860 : 480;
    this.previewCanvas.height = expanded ? 540 : 330;
    this.cutoutExpandBtn.textContent = expanded ? t('new.cutout.collapse') : t('new.cutout.expand');
    if (this.pendingImageEl) {
      this.drawPreview(this.getGrid().nx, this.getGrid().ny);
    }
  }

  private getAllCutoutSeeds(): SegmentationSeed[] {
    return this.cutoutStrokes.flat();
  }

  private getCutoutPreviewTransform(iw: number, ih: number): {
    scale: number;
    dw: number;
    dh: number;
    ox: number;
    oy: number;
  } {
    const cw = this.previewCanvas.width;
    const ch = this.previewCanvas.height;
    const baseScale = Math.min(cw / (iw || 1), ch / (ih || 1));
    const scale = baseScale * this.cutoutViewZoom;
    const dw = iw * scale;
    const dh = ih * scale;
    const maxPanX = Math.max(0, (dw - cw) * 0.5);
    const maxPanY = Math.max(0, (dh - ch) * 0.5);
    this.cutoutViewPanX = Math.max(-maxPanX, Math.min(maxPanX, this.cutoutViewPanX));
    this.cutoutViewPanY = Math.max(-maxPanY, Math.min(maxPanY, this.cutoutViewPanY));
    return {
      scale,
      dw,
      dh,
      ox: (cw - dw) * 0.5 + this.cutoutViewPanX,
      oy: (ch - dh) * 0.5 + this.cutoutViewPanY,
    };
  }

  private captureCutoutSnapshot(): { strokes: SegmentationSeed[][]; customContourImgPts: Point[] | null } {
    return {
      strokes: this.cutoutStrokes.map((s) => s.map((pt) => ({ ...pt }))),
      customContourImgPts: this.customContourImgPts
        ? this.customContourImgPts.map((p) => ({ x: p.x, y: p.y }))
        : null,
    };
  }

  private pushCutoutUndo(snap: { strokes: SegmentationSeed[][]; customContourImgPts: Point[] | null }): void {
    this.cutoutUndoStack.push(snap);
    this.cutoutRedoStack = [];
  }

  private strokesEqual(a: readonly SegmentationSeed[][], b: readonly SegmentationSeed[][]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const sa = a[i];
      const sb = b[i];
      if (sa.length !== sb.length) return false;
      for (let j = 0; j < sa.length; j++) {
        if (sa[j].x !== sb[j].x || sa[j].y !== sb[j].y || sa[j].kind !== sb[j].kind) return false;
      }
    }
    return true;
  }

  private applyCutoutSnapshot(snap: { strokes: SegmentationSeed[][]; customContourImgPts: Point[] | null }): void {
    const strokesChanged = !this.strokesEqual(this.cutoutStrokes, snap.strokes);
    this.cutoutStrokes = snap.strokes.map((s) => s.map((pt) => ({ ...pt })));
    this.customContourImgPts = snap.customContourImgPts
      ? snap.customContourImgPts.map((p) => ({ x: p.x, y: p.y }))
      : null;
    if (!strokesChanged && this.customContourImgPts && this.pendingImageEl) {
      const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
      const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
      this.autoCutoutShape = imagePointsToOutlineResult(this.customContourImgPts, iw, ih);
      return;
    }
    this.recomputeAutoCutoutShape();
  }

  private undoCutoutStroke(): void {
    const prev = this.cutoutUndoStack.pop();
    if (!prev) return;
    this.cutoutRedoStack.push(this.captureCutoutSnapshot());
    this.applyCutoutSnapshot(prev);
    this.syncShapeUI();
    this.updateConfigUI();
  }

  private redoCutoutStroke(): void {
    const next = this.cutoutRedoStack.pop();
    if (!next) return;
    this.cutoutUndoStack.push(this.captureCutoutSnapshot());
    this.applyCutoutSnapshot(next);
    this.syncShapeUI();
    this.updateConfigUI();
  }

  private setCutoutStatus(message: string | null, state: 'info' | 'loading' | 'error' = 'info'): void {
    if (!message) {
      this.cutoutStatusEl.textContent = '';
      this.cutoutStatusEl.classList.add('hidden');
      this.cutoutStatusEl.classList.remove('loading', 'error');
      return;
    }
    this.cutoutStatusEl.textContent = message;
    this.cutoutStatusEl.classList.remove('hidden', 'loading', 'error');
    if (state === 'loading') this.cutoutStatusEl.classList.add('loading');
    if (state === 'error') this.cutoutStatusEl.classList.add('error');
  }

  private applyCutoutSegResult(seg: ForegroundSegmentResult): void {
    if (!this.pendingAlphaSample) return;
    const s = this.pendingAlphaSample;
    this.lastCutoutSeg = seg;
    if (this.customContourImgPts && this.customContourImgPts.length >= 3) {
      this.autoCutoutShape = imagePointsToOutlineResult(this.customContourImgPts, s.origWidth, s.origHeight);
    } else {
      this.autoCutoutShape = extractAlphaOutlineFromRgba(
        seg.rgba,
        seg.width,
        seg.height,
        s.origWidth,
        s.origHeight,
        { smoothing: this.cutoutSmooth, marginPx: this.cutoutMarginPx }
      );
    }
    if (!this.autoCutoutMaskCanvas) {
      this.autoCutoutMaskCanvas = document.createElement('canvas');
    }
    this.autoCutoutMaskCanvas.width = seg.width;
    this.autoCutoutMaskCanvas.height = seg.height;
    const maskCtx = this.autoCutoutMaskCanvas.getContext('2d')!;
    const feathered = featherAlphaMask(seg.rgba, seg.width, seg.height, 1);
    const imgData = maskCtx.createImageData(seg.width, seg.height);
    imgData.data.set(feathered);
    maskCtx.putImageData(imgData, 0, 0);
  }

  private async runSamSegmentation(reqId: number): Promise<void> {
    if (!this.pendingAlphaSample) return;
    const s = this.pendingAlphaSample;
    const imageKey = this.samImageKey;
    try {
      const seg = await samSegmenter.segment(imageKey, s.rgba, s.width, s.height, {
        tolerance: this.cutoutTolerance,
        seeds: this.getAllCutoutSeeds(),
        onStatus: (msg) => {
          if (reqId === this.samRequestId && this.cutoutMethod === 'sam') {
            this.setCutoutStatus(msg, 'loading');
          }
        },
      });
      if (reqId !== this.samRequestId || this.cutoutMethod !== 'sam') return;
      this.applyCutoutSegResult(seg);
      const backendLabel = samSegmenter.activeBackend === 'webgpu' ? 'WebGPU' : 'WASM';
      this.setCutoutStatus(t('new.cutout.samReady', { backend: backendLabel }), 'info');
      this.syncShapeUI();
      this.updateConfigUI();
    } catch (err) {
      if (reqId !== this.samRequestId || this.cutoutMethod !== 'sam') return;
      const msg = err instanceof Error ? err.message : String(err);
      this.setCutoutStatus(t('new.cutout.samFailed', { msg }), 'error');
    }
  }

  private recomputeAutoCutoutShape(opts?: { maskOnly?: boolean }): void {
    if (!this.pendingAlphaSample) {
      this.autoCutoutShape = null;
      return;
    }
    if (opts?.maskOnly && this.lastCutoutSeg) {
      this.applyCutoutSegResult(this.lastCutoutSeg);
      return;
    }
    const s = this.pendingAlphaSample;
    if (this.cutoutMethod === 'sam') {
      const reqId = ++this.samRequestId;
      this.setCutoutStatus(t('new.cutout.samRunning'), 'loading');
      void this.runSamSegmentation(reqId);
      return;
    }
    this.setCutoutStatus(null);
    const seg =
      this.cutoutMethod === 'grabcut'
        ? segmentForegroundGrabCut(s.rgba, s.width, s.height, {
            tolerance: this.cutoutTolerance,
            seeds: this.getAllCutoutSeeds(),
          })
        : segmentForegroundFromRgba(s.rgba, s.width, s.height, {
            tolerance: this.cutoutTolerance,
            seeds: this.getAllCutoutSeeds(),
          });
    this.applyCutoutSegResult(seg);
  }

  private getActiveShapeSpec(): { id: PuzzleShapeId; points: Point[] | null; aspect: number } {
    if (!(TilePathMethod.current instanceof TilePathMethodWoodcut)) {
      return { id: 'rectangle', points: null, aspect: this.pendingAspect };
    }
    if (this.selectedShapeId === 'auto-cutout' && this.autoCutoutShape) {
      return {
        id: 'auto-cutout',
        points: this.autoCutoutShape.points,
        aspect: this.autoCutoutShape.aspect,
      };
    }
    if (this.selectedShapeId === 'auto-alpha' && this.autoAlphaShape) {
      return {
        id: 'auto-alpha',
        points: this.autoAlphaShape.points,
        aspect: this.autoAlphaShape.aspect,
      };
    }
    if (this.selectedShapeId === 'custom-svg' && this.customSvgShape) {
      return {
        id: 'custom-svg',
        points: this.customSvgShape.points,
        aspect: this.customSvgShape.aspect,
      };
    }
    const def = getPuzzleShapeById(this.selectedShapeId);
    if (!def || def.id === 'rectangle' || def.points.length < 3) {
      return { id: 'rectangle', points: null, aspect: this.pendingAspect };
    }
    return {
      id: def.id,
      points: def.points.map((p) => ({ x: p.x, y: p.y })),
      aspect: def.aspect,
    };
  }

  private syncShapeUI(): void {
    const isWoodcut = TilePathMethod.current instanceof TilePathMethodWoodcut;
    this.shapeField.classList.toggle('hidden', !isWoodcut);
    const active = this.getActiveShapeSpec();
    const isAutoAlpha = isWoodcut && active.id === 'auto-alpha' && Boolean(this.autoAlphaShape);
    const isAutoCutout = isWoodcut && this.selectedShapeId === 'auto-cutout';
    const hasCropEditor =
      isWoodcut &&
      active.id !== 'rectangle' &&
      active.id !== 'auto-alpha' &&
      !isAutoCutout &&
      Boolean(active.points);
    this.alphaToolbar.classList.toggle('hidden', !isAutoAlpha);
    this.cutoutToolbar.classList.toggle('hidden', !isAutoCutout);
    this.cropToolbar.classList.toggle('hidden', !hasCropEditor);
    this.previewCanvas.classList.toggle('crop-active', hasCropEditor);
    this.previewCanvas.classList.toggle('cutout-active', isAutoCutout);
    this.cropZoomInput.value = String(this.cropZoom);
    this.cropZoomLabel.textContent = `${Math.round(this.cropZoom * 100)} %`;
    this.alphaSmoothInput.value = String(Math.round(this.alphaSmooth * 100));
    this.alphaSmoothLabel.textContent = `${Math.round(this.alphaSmooth * 100)} %`;
    this.alphaMarginInput.value = String(this.alphaMarginPx);
    this.alphaMarginLabel.textContent = `${this.alphaMarginPx} px`;
    this.cutoutToleranceInput.value = String(Math.round(this.cutoutTolerance * 100));
    this.cutoutToleranceLabel.textContent = `${Math.round(this.cutoutTolerance * 100)} %`;
    this.cutoutSmoothInput.value = String(Math.round(this.cutoutSmooth * 100));
    this.cutoutSmoothLabel.textContent = `${Math.round(this.cutoutSmooth * 100)} %`;
    this.cutoutMarginInput.value = String(this.cutoutMarginPx);
    this.cutoutMarginLabel.textContent = `${this.cutoutMarginPx} px`;
    this.cutoutModeBgBtn.classList.toggle('active', this.cutoutMode === 'bg');
    this.cutoutModeFgBtn.classList.toggle('active', this.cutoutMode === 'fg');
    this.cutoutModeContourBtn.classList.toggle('active', this.cutoutMode === 'contour');
    this.cutoutUndoBtn.disabled = this.cutoutUndoStack.length === 0;
    this.cutoutRedoBtn.disabled = this.cutoutRedoStack.length === 0;
    this.cutoutZoomInput.value = String(this.cutoutViewZoom);
    this.cutoutZoomLabel.textContent = `${Math.round(this.cutoutViewZoom * 100)} %`;
    if (!isAutoCutout && this.cutoutPreviewExpanded) {
      this.setCutoutPreviewExpanded(false);
    }
    this.cutoutBgModeSelect.value = this.cutoutBgMode;
    this.cutoutMethodSelect.value = this.cutoutMethod;
    this.cutoutHintEl.textContent =
      this.cutoutMode === 'contour'
        ? t('new.cutout.hintContour')
        : t('new.cutout.hintDefault');
  }

  private resetCrop(): void {
    this.cropZoom = 1;
    this.cropPanX = 0;
    this.cropPanY = 0;
    this.syncShapeUI();
    this.updateConfigUI();
  }

  private populateWhimsyThemes(): void {
    this.whimsyThemeSelect.replaceChildren();
    for (const theme of WHIMSY_THEMES) {
      const opt = document.createElement('option');
      opt.value = theme.id;
      opt.textContent = `${theme.icon} ${getWhimsyThemeName(theme.id)} (${getWhimsyShapesForTheme(theme.id).length})`;
      this.whimsyThemeSelect.appendChild(opt);
    }
    this.syncWhimsyThemeUI();
  }

  private syncWhimsyThemeUI(): void {
    const m = TilePathMethod.current;
    const isWhimsy = m instanceof TilePathMethodWoodcut && m._whimsies;
    this.whimsyThemeField.classList.toggle('hidden', !isWhimsy);
    if (isWhimsy) {
      this.whimsyThemeSelect.value = m._whimsyTheme;
    }
    this.syncShapeUI();
  }

  public populateStyles(): void {
    this.styleSelect.replaceChildren();
    TilePathMethod.styles.forEach((st, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = st.name;
      this.styleSelect.appendChild(opt);
    });
    this.syncStyleSelection();
    if (!this.modal.classList.contains('hidden') && !this.stepConfig.classList.contains('hidden')) {
      this.regeneratePreviewShapes();
      this.drawPiecesPreview();
    }
  }

  public refreshPiecesPreview(): void {
    this.syncStyleSelection();
    this.syncWhimsyThemeUI();
    this.regeneratePreviewShapes();
    if (!this.modal.classList.contains('hidden') && !this.stepConfig.classList.contains('hidden')) {
      this.drawPiecesPreview();
      this.updateConfigUI();
    }
  }

  private syncStyleSelection(): void {
    const existingCustom = this.styleSelect.querySelector<HTMLOptionElement>('option[value="__custom__"]');
    const matchIdx = TilePathMethod.findStyleIndex(TilePathMethod.current, true);
    if (matchIdx >= 0) {
      existingCustom?.remove();
      this.styleSelect.value = String(matchIdx);
    } else {
      const opt = existingCustom ?? document.createElement('option');
      opt.value = '__custom__';
      opt.textContent = t('new.styleCustom', { method: TilePathMethod.current.name });
      if (!existingCustom) this.styleSelect.appendChild(opt);
      this.styleSelect.value = '__custom__';
    }
    this.syncWhimsyThemeUI();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }

  public open(startTab: NewPuzzleStartTab = 'local'): void {
    this.showStep('source');
    this.switchTab(startTab);
    this.modal.classList.remove('hidden');
    this.onVisibilityChanged?.();
  }

  public async openWithBlob(
    blob: Blob,
    fileName: string,
    attribution?: ImageAttribution
  ): Promise<void> {
    this.modal.classList.remove('hidden');
    this.onVisibilityChanged?.();
    this.showStep('source');
    try {
      let resolvedAttribution = attribution;
      if (!resolvedAttribution || resolvedAttribution.provider === 'local') {
        const matchedPixabay = findPixabayAttributionForFileName(fileName);
        if (matchedPixabay) {
          resolvedAttribution = matchedPixabay;
        }
      }
      const prepared = await prepareImageForStorage(
        blob,
        fileName,
        this.maxTextureSize,
        resolvedAttribution
      );
      const stored = await this.repo.saveImage(prepared);
      await this.openWithStoredImage(stored);
    } catch (err) {
      await appDialog.alert({
        title: t('common.error'),
        message: t('new.imageLoadError', { msg: (err as Error).message }),
        tone: 'error',
      });
    }
  }

  public async openWithStoredImage(stored: StoredImage): Promise<void> {
    const img = await blobToImage(stored.blob);
    this.pendingStoredImage = stored;
    this.pendingImageEl = img;
    this.cropZoom = 1;
    this.cropPanX = 0;
    this.cropPanY = 0;
    this.autoCutoutShape = null;
    this.autoCutoutMaskCanvas = null;
    this.lastCutoutSeg = null;
    this.samImageKey++;
    this.samRequestId++;
    if (this.samToleranceTimer !== null) {
      window.clearTimeout(this.samToleranceTimer);
      this.samToleranceTimer = null;
    }
    samSegmenter.clearImageCache();
    this.setCutoutStatus(null);
    this.cutoutBgMode = 'original';
    this.cutoutStrokes = [];
    this.customContourImgPts = null;
    this.cutoutUndoStack = [];
    this.cutoutRedoStack = [];
    this.activeCutoutStroke = null;
    this.activeStrokeBeforeSnap = null;
    this.contourDragIndex = -1;
    this.contourDragSnapshot = null;
    this.contourHoverVertex = -1;
    this.contourHoverEdge = null;
    this.setCutoutPreviewExpanded(false);
    this.cutoutViewZoom = 1;
    this.cutoutViewPanX = 0;
    this.cutoutViewPanY = 0;
    if (this.selectedShapeId === 'auto-cutout') {
      this.selectedShapeId = 'rectangle';
    }

    this.pendingAlphaSample = sampleImageToRgbaBuffer(img, 320);
    const alphaInfo = detectTransparencyFromRgba(
      this.pendingAlphaSample.rgba,
      this.pendingAlphaSample.width,
      this.pendingAlphaSample.height
    );
    if (alphaInfo.hasTransparency) {
      this.recomputeAutoAlphaShape();
      if (this.autoAlphaShape) {
        this.selectedShapeId = 'auto-alpha';
      } else if (this.selectedShapeId === 'auto-alpha') {
        this.selectedShapeId = 'rectangle';
      }
    } else {
      this.autoAlphaShape = null;
      if (this.selectedShapeId === 'auto-alpha') {
        this.selectedShapeId = 'rectangle';
      }
    }
    this.populateShapes();

    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    let aspect = iw / (ih || 1);
    this.pendingWidthGreaterHeight = aspect >= 1;
    if (!this.pendingWidthGreaterHeight) aspect = 1 / aspect;
    this.pendingAspect = aspect;

    this.syncPiecesSliderRange(true);

    const s = Settings.instance;
    this.gridInput.checked = s.moveTilesToGrid;
    this.rotInput.checked = s.rotateTiles;

    const defaultTitle =
      stored.attribution?.title || stored.fileName.replace(/\.[^.]+$/, '') || t('new.title');
    this.titleInput.value = defaultTitle;

    this.renderAttribution(stored);
    this.showStep('config');
    this.modal.classList.remove('hidden');
    this.onVisibilityChanged?.();
    this.updateConfigUI();
    this.refreshPiecesPreview();
  }

  public close(): void {
    const wasOpen = this.isOpen();
    this.searchAbort?.abort();
    this.downloadAbort?.abort();
    this.samRequestId++;
    if (this.samToleranceTimer !== null) {
      window.clearTimeout(this.samToleranceTimer);
      this.samToleranceTimer = null;
    }
    this.clearPendingThumbTimers();
    this.revokeObjectUrls();
    this.setCutoutPreviewExpanded(false);
    if (this.autoCutoutMaskCanvas) {
      this.autoCutoutMaskCanvas.width = 0;
      this.autoCutoutMaskCanvas.height = 0;
      this.autoCutoutMaskCanvas = null;
    }
    if (this.cutoutCompCanvas) {
      this.cutoutCompCanvas.width = 0;
      this.cutoutCompCanvas.height = 0;
      this.cutoutCompCanvas = null;
    }
    this.pendingImageEl = null;
    this.pendingStoredImage = null;
    this.lastCutoutSeg = null;
    this.pendingAlphaSample = null;
    void samSegmenter.disposeModel();
    this.modal.classList.add('hidden');
    if (wasOpen) {
      this.onVisibilityChanged?.();
    }
  }

  private clearPendingThumbTimers(): void {
    for (const id of this.pendingThumbTimers) {
      window.clearTimeout(id);
    }
    this.pendingThumbTimers = [];
  }

  private scheduleThumbTask(fn: () => void, delayMs: number): void {
    const id = window.setTimeout(() => {
      const idx = this.pendingThumbTimers.indexOf(id);
      if (idx >= 0) this.pendingThumbTimers.splice(idx, 1);
      fn();
    }, delayMs);
    this.pendingThumbTimers.push(id);
  }

  private revokeObjectUrls(): void {
    for (const url of this.activeObjectUrls) URL.revokeObjectURL(url);
    this.activeObjectUrls = [];
  }

  private initEvents(): void {
    for (const btn of this.tabButtons) {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as NewPuzzleStartTab;
        this.switchTab(tab);
      });
    }

    document.getElementById('btn-new-back')!.addEventListener('click', () => {
      this.showStep('source');
    });

    // Local file picker & dropzone
    const fileInput = document.getElementById('file-image') as HTMLInputElement;
    const dropzone = document.getElementById('new-dropzone')!;
    const pickFile = () => {
      fileInput.value = '';
      fileInput.click();
    };
    document.getElementById('btn-pick-local-image')!.addEventListener('click', pickFile);
    dropzone.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      pickFile();
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        void this.openWithBlob(file, file.name, { provider: 'local', title: file.name.replace(/\.[^.]+$/, '') });
      }
    });

    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      void this.openWithBlob(file, file.name, { provider: 'local', title: file.name.replace(/\.[^.]+$/, '') });
    });

    document.getElementById('btn-new-load-sample')!.addEventListener('click', () => {
      void this.loadBuiltInSample();
    });

    // Stock search triggers
    this.stockProviderSelect.addEventListener('change', () => {
      const key = this.stockProviderSelect.value as 'wikimedia' | 'smk' | 'nasa' | 'pexels' | 'pixabay';
      this.activeStockSource = this.stockSources[key] ?? this.stockSources.wikimedia;
      this.stockQueryInput.value = '';
      this.stockFeaturedCheck.checked = this.activeStockSource.topics[0]?.featuredOnly ?? true;
      this.stockSortMode = 'random';
      this.syncStockSourceUI();
      void this.runStockSearch(true);
    });
    const triggerTextSearch = () => {
      this.stockChipsContainer.querySelectorAll('.topic-chip').forEach((c) => c.classList.remove('active'));
      this.stockSortMode = this.stockQueryInput.value.trim() ? 'relevance' : 'random';
      void this.runStockSearch(true);
    };
    document.getElementById('btn-stock-search')!.addEventListener('click', triggerTextSearch);
    this.stockQueryInput.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        triggerTextSearch();
      }
    });
    this.stockShuffleBtn.addEventListener('click', () => {
      this.stockSortMode = 'random';
      void this.runStockSearch(true);
    });
    this.stockMinPiecesSelect.addEventListener('change', () => void this.runStockSearch(true));
    this.stockOrientationSelect.addEventListener('change', () => void this.runStockSearch(true));
    this.stockFeaturedCheck.addEventListener('change', () => void this.runStockSearch(true));
    this.stockMoreBtn.addEventListener('click', () => void this.runStockSearch(false));

    // Config controls
    this.piecesInput.addEventListener('input', () => this.updateConfigUI());
    const piecesField = this.piecesInput.closest('.field') ?? this.piecesInput;
    piecesField.addEventListener(
      'wheel',
      (e) => {
        const we = e as WheelEvent;
        if (we.deltaY === 0) return;
        we.preventDefault();
        const min = parseInt(this.piecesInput.min, 10) || 2;
        const max = parseInt(this.piecesInput.max, 10) || 50;
        const current = parseInt(this.piecesInput.value, 10) || min;
        const step = we.deltaY < 0 ? 1 : -1;
        const next = Math.max(min, Math.min(max, current + step));
        if (next !== current) {
          this.piecesInput.value = String(next);
          this.updateConfigUI();
        }
      },
      { passive: false }
    );

    const applySelectedStyle = () => {
      if (this.styleSelect.value === '__custom__') return;
      const styleIdx = parseInt(this.styleSelect.value, 10);
      const style = Number.isFinite(styleIdx) ? TilePathMethod.styles[styleIdx] : undefined;
      if (style) {
        TilePathMethod.current = style.method.clone();
        this.styleSelect.querySelector('option[value="__custom__"]')?.remove();
        this.syncWhimsyThemeUI();
        this.regeneratePreviewShapes();
        this.drawPiecesPreview();
        this.updateConfigUI();
      }
    };

    this.styleSelect.addEventListener('change', applySelectedStyle);
    this.styleSelect.addEventListener(
      'wheel',
      (e) => {
        if (e.deltaY === 0 || this.styleSelect.options.length === 0) return;
        e.preventDefault();
        const dir = e.deltaY > 0 ? 1 : -1;
        const nextIdx = Math.max(
          0,
          Math.min(this.styleSelect.options.length - 1, this.styleSelect.selectedIndex + dir)
        );
        if (nextIdx !== this.styleSelect.selectedIndex) {
          this.styleSelect.selectedIndex = nextIdx;
          applySelectedStyle();
        }
      },
      { passive: false }
    );

    const applyWhimsyTheme = () => {
      const m = TilePathMethod.current;
      if (m instanceof TilePathMethodWoodcut) {
        m._whimsyTheme = this.whimsyThemeSelect.value as WhimsyThemeId;
        this.regeneratePreviewShapes();
        this.drawPiecesPreview();
      }
    };

    this.whimsyThemeSelect.addEventListener('change', applyWhimsyTheme);
    this.whimsyThemeSelect.addEventListener(
      'wheel',
      (e) => {
        if (e.deltaY === 0 || this.whimsyThemeSelect.options.length === 0) return;
        e.preventDefault();
        const dir = e.deltaY > 0 ? 1 : -1;
        const nextIdx = Math.max(
          0,
          Math.min(this.whimsyThemeSelect.options.length - 1, this.whimsyThemeSelect.selectedIndex + dir)
        );
        if (nextIdx !== this.whimsyThemeSelect.selectedIndex) {
          this.whimsyThemeSelect.selectedIndex = nextIdx;
          applyWhimsyTheme();
        }
      },
      { passive: false }
    );

    const applySelectedShape = () => {
      this.selectedShapeId = this.shapeSelect.value as PuzzleShapeId;
      this.resetCrop();
    };
    this.shapeSelect.addEventListener('change', applySelectedShape);
    this.shapeSelect.addEventListener(
      'wheel',
      (e) => {
        if (e.deltaY === 0 || this.shapeSelect.options.length === 0) return;
        e.preventDefault();
        const dir = e.deltaY > 0 ? 1 : -1;
        const nextIdx = Math.max(
          0,
          Math.min(this.shapeSelect.options.length - 1, this.shapeSelect.selectedIndex + dir)
        );
        if (nextIdx !== this.shapeSelect.selectedIndex) {
          this.shapeSelect.selectedIndex = nextIdx;
          applySelectedShape();
        }
      },
      { passive: false }
    );

    this.shapeSvgBtn.addEventListener('click', () => {
      this.shapeSvgInput.value = '';
      this.shapeSvgInput.click();
    });
    this.shapeSvgInput.addEventListener('change', async () => {
      const file = this.shapeSvgInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseSvgOutline(text, file.name.replace(/\.[^.]+$/, ''));
        this.customSvgShape = parsed;
        this.selectedShapeId = 'custom-svg';
        this.populateShapes();
        this.resetCrop();
      } catch (err) {
        await appDialog.alert({
          title: t('new.svgErrorTitle'),
          message: t('new.svgErrorMsg', { msg: (err as Error).message }),
          tone: 'error',
        });
      }
    });

    this.shapeCutoutBtn.addEventListener('click', () => {
      if (!this.pendingAlphaSample) return;
      this.cutoutStrokes = [];
      this.customContourImgPts = null;
      this.lastCutoutSeg = null;
      this.cutoutUndoStack = [];
      this.cutoutRedoStack = [];
      this.activeCutoutStroke = null;
      this.activeStrokeBeforeSnap = null;
      this.contourDragIndex = -1;
      this.contourDragSnapshot = null;
      this.contourHoverVertex = -1;
      this.contourHoverEdge = null;
      this.cutoutViewZoom = 1;
      this.cutoutViewPanX = 0;
      this.cutoutViewPanY = 0;
      this.recomputeAutoCutoutShape();
      this.selectedShapeId = 'auto-cutout';
      this.populateShapes();
      this.updateConfigUI();
    });

    this.cutoutMethodSelect.addEventListener('change', () => {
      this.cutoutMethod = this.cutoutMethodSelect.value as CutoutMethod;
      this.lastCutoutSeg = null;
      this.customContourImgPts = null;
      if (this.cutoutMethod === 'sam' && this.cutoutStrokes.length === 0) {
        this.cutoutMode = 'fg';
      }
      this.recomputeAutoCutoutShape();
      this.syncShapeUI();
      this.updateConfigUI();
    });

    this.cropZoomInput.addEventListener('input', () => {
      this.cropZoom = Math.max(1, Math.min(4, parseFloat(this.cropZoomInput.value) || 1));
      this.cropZoomLabel.textContent = `${Math.round(this.cropZoom * 100)} %`;
      this.updateConfigUI();
    });
    this.cropResetBtn.addEventListener('click', () => this.resetCrop());

    this.alphaSmoothInput.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, parseInt(this.alphaSmoothInput.value, 10) || 0));
      this.alphaSmooth = pct / 100;
      this.alphaSmoothLabel.textContent = `${pct} %`;
      this.recomputeAutoAlphaShape();
      this.updateConfigUI();
    });
    this.alphaMarginInput.addEventListener('input', () => {
      const px = Math.max(0, Math.min(16, parseInt(this.alphaMarginInput.value, 10) || 0));
      this.alphaMarginPx = px;
      this.alphaMarginLabel.textContent = `${px} px`;
      this.recomputeAutoAlphaShape();
      this.updateConfigUI();
    });

    const resetCustomContourForSlider = () => {
      if (this.customContourImgPts) {
        this.pushCutoutUndo(this.captureCutoutSnapshot());
        this.customContourImgPts = null;
      }
    };

    this.cutoutToleranceInput.addEventListener('input', () => {
      const pct = Math.max(10, Math.min(90, parseInt(this.cutoutToleranceInput.value, 10) || 45));
      this.cutoutTolerance = pct / 100;
      this.cutoutToleranceLabel.textContent = `${pct} %`;
      resetCustomContourForSlider();
      if (this.cutoutMethod === 'sam') {
        if (this.pendingAlphaSample) {
          const s = this.pendingAlphaSample;
          const cachedSeg = samSegmenter.rethresholdCachedMask(
            this.samImageKey,
            s.rgba,
            s.width,
            s.height,
            this.cutoutTolerance,
            this.getAllCutoutSeeds()
          );
          if (cachedSeg) {
            if (this.samToleranceTimer !== null) {
              window.clearTimeout(this.samToleranceTimer);
              this.samToleranceTimer = null;
            }
            this.applyCutoutSegResult(cachedSeg);
            this.syncShapeUI();
            this.updateConfigUI();
            return;
          }
        }
        if (this.samToleranceTimer !== null) {
          window.clearTimeout(this.samToleranceTimer);
        }
        this.samToleranceTimer = window.setTimeout(() => {
          this.samToleranceTimer = null;
          this.recomputeAutoCutoutShape();
        }, 80);
      } else {
        this.recomputeAutoCutoutShape();
        this.syncShapeUI();
        this.updateConfigUI();
      }
    });
    this.cutoutSmoothInput.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, parseInt(this.cutoutSmoothInput.value, 10) || 0));
      this.cutoutSmooth = pct / 100;
      this.cutoutSmoothLabel.textContent = `${pct} %`;
      resetCustomContourForSlider();
      this.recomputeAutoCutoutShape({ maskOnly: true });
      this.syncShapeUI();
      this.updateConfigUI();
    });
    this.cutoutMarginInput.addEventListener('input', () => {
      const px = Math.max(0, Math.min(16, parseInt(this.cutoutMarginInput.value, 10) || 0));
      this.cutoutMarginPx = px;
      this.cutoutMarginLabel.textContent = `${px} px`;
      resetCustomContourForSlider();
      this.recomputeAutoCutoutShape({ maskOnly: true });
      this.syncShapeUI();
      this.updateConfigUI();
    });
    this.cutoutModeBgBtn.addEventListener('click', () => {
      this.cutoutMode = 'bg';
      this.contourHoverVertex = -1;
      this.contourHoverEdge = null;
      this.syncShapeUI();
      this.drawPreview(this.getGrid().nx, this.getGrid().ny);
    });
    this.cutoutModeFgBtn.addEventListener('click', () => {
      this.cutoutMode = 'fg';
      this.contourHoverVertex = -1;
      this.contourHoverEdge = null;
      this.syncShapeUI();
      this.drawPreview(this.getGrid().nx, this.getGrid().ny);
    });
    this.cutoutModeContourBtn.addEventListener('click', () => {
      this.cutoutMode = 'contour';
      this.contourHoverVertex = -1;
      this.contourHoverEdge = null;
      this.syncShapeUI();
      this.drawPreview(this.getGrid().nx, this.getGrid().ny);
    });
    this.cutoutUndoBtn.addEventListener('click', () => this.undoCutoutStroke());
    this.cutoutRedoBtn.addEventListener('click', () => this.redoCutoutStroke());
    this.cutoutResetBtn.addEventListener('click', () => {
      this.cutoutStrokes = [];
      this.customContourImgPts = null;
      this.cutoutUndoStack = [];
      this.cutoutRedoStack = [];
      this.activeCutoutStroke = null;
      this.activeStrokeBeforeSnap = null;
      this.contourDragIndex = -1;
      this.contourDragSnapshot = null;
      this.contourHoverVertex = -1;
      this.contourHoverEdge = null;
      this.cutoutTolerance = 0.45;
      this.cutoutSmooth = 0.30;
      this.cutoutMarginPx = 1;
      this.cutoutBgMode = 'original';
      this.cutoutViewZoom = 1;
      this.cutoutViewPanX = 0;
      this.cutoutViewPanY = 0;
      this.recomputeAutoCutoutShape();
      this.syncShapeUI();
      this.updateConfigUI();
    });
    this.cutoutBgModeSelect.addEventListener('change', () => {
      this.cutoutBgMode = this.cutoutBgModeSelect.value as CutoutBgMode;
      this.drawPreview(this.getGrid().nx, this.getGrid().ny);
    });
    this.cutoutZoomInput.addEventListener('input', () => {
      this.cutoutViewZoom = Math.max(1, Math.min(12, parseFloat(this.cutoutZoomInput.value) || 1));
      this.cutoutZoomLabel.textContent = `${Math.round(this.cutoutViewZoom * 100)} %`;
      this.drawPreview(this.getGrid().nx, this.getGrid().ny);
    });
    this.cutoutExpandBtn.addEventListener('click', () => {
      this.setCutoutPreviewExpanded(!this.cutoutPreviewExpanded);
    });

    const getCurrentContourImgPts = (): Point[] | null => {
      if (this.customContourImgPts && this.customContourImgPts.length >= 3) {
        return this.customContourImgPts;
      }
      if (this.autoCutoutShape && this.autoCutoutShape.points.length >= 3) {
        return outlineResultToImagePoints(this.autoCutoutShape);
      }
      return null;
    };

    const pointerToCanvasCoords = (e: PointerEvent | MouseEvent): { cx: number; cy: number } => {
      const rect = this.previewCanvas.getBoundingClientRect();
      return {
        cx: (e.clientX - rect.left) * (this.previewCanvas.width / (rect.width || this.previewCanvas.width)),
        cy: (e.clientY - rect.top) * (this.previewCanvas.height / (rect.height || this.previewCanvas.height)),
      };
    };

    const addCutoutSeedFromPointer = (e: PointerEvent, force: boolean): boolean => {
      if (!this.pendingImageEl || !this.activeCutoutStroke) return false;
      const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
      const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
      const { dw, dh, ox, oy } = this.getCutoutPreviewTransform(iw, ih);
      const { cx, cy } = pointerToCanvasCoords(e);
      const nx = (cx - ox) / (dw || 1);
      const ny = (cy - oy) / (dh || 1);
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return false;

      const seedKind = this.cutoutMode === 'fg' ? 'fg' : 'bg';
      const minStep = 0.025 / Math.max(1, this.cutoutViewZoom);
      if (!force && this.activeCutoutStroke.length > 0) {
        const last = this.activeCutoutStroke[this.activeCutoutStroke.length - 1];
        if (last.kind === seedKind && Math.hypot(nx - last.x, ny - last.y) < minStep) {
          return false;
        }
      }
      if (this.activeStrokeBeforeSnap) {
        this.pushCutoutUndo(this.activeStrokeBeforeSnap);
        this.activeStrokeBeforeSnap = null;
      }
      this.customContourImgPts = null;
      this.activeCutoutStroke.push({ x: nx, y: ny, kind: seedKind });
      this.recomputeAutoCutoutShape();
      this.syncShapeUI();
      this.updateConfigUI();
      return true;
    };

    this.previewCanvas.addEventListener('contextmenu', (e) => {
      if (TilePathMethod.current instanceof TilePathMethodWoodcut && this.selectedShapeId === 'auto-cutout') {
        e.preventDefault();
      }
    });

    this.previewCanvas.addEventListener('dblclick', (e) => {
      if (
        !this.pendingImageEl ||
        !(TilePathMethod.current instanceof TilePathMethodWoodcut) ||
        this.selectedShapeId !== 'auto-cutout' ||
        this.cutoutMode !== 'contour'
      ) {
        return;
      }
      const pts = getCurrentContourImgPts();
      if (!pts) return;
      const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
      const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
      const { scale, ox, oy } = this.getCutoutPreviewTransform(iw, ih);
      const { cx, cy } = pointerToCanvasCoords(e);
      const imgPt = { x: (cx - ox) / (scale || 1), y: (cy - oy) / (scale || 1) };
      const vIdx = findNearestContourVertex(pts, imgPt, 10 / (scale || 1));
      if (vIdx < 0) return;
      const next = deleteContourVertex(pts, vIdx);
      if (!next) return;
      this.pushCutoutUndo(this.captureCutoutSnapshot());
      this.customContourImgPts = next;
      this.autoCutoutShape = imagePointsToOutlineResult(next, iw, ih);
      this.contourHoverVertex = -1;
      this.contourHoverEdge = null;
      this.syncShapeUI();
      this.updateConfigUI();
    });

    this.previewCanvas.addEventListener('pointerdown', (e) => {
      if (!this.pendingImageEl) return;
      if (TilePathMethod.current instanceof TilePathMethodWoodcut && this.selectedShapeId === 'auto-cutout') {
        if (e.button === 2 || e.button === 1) {
          if (this.cutoutViewZoom > 1) {
            this.cutoutPanning = true;
            this.cutoutPanStartX = e.clientX;
            this.cutoutPanStartY = e.clientY;
            this.cutoutPanOrigX = this.cutoutViewPanX;
            this.cutoutPanOrigY = this.cutoutViewPanY;
            this.previewCanvas.classList.add('dragging');
            this.previewCanvas.setPointerCapture(e.pointerId);
          }
          return;
        }
        if (e.button !== 0) return;

        if (this.cutoutMode === 'contour') {
          const pts = getCurrentContourImgPts();
          if (!pts) return;
          const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
          const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
          const { scale, ox, oy } = this.getCutoutPreviewTransform(iw, ih);
          const { cx, cy } = pointerToCanvasCoords(e);
          const imgPt = { x: (cx - ox) / (scale || 1), y: (cy - oy) / (scale || 1) };
          const vIdx = findNearestContourVertex(pts, imgPt, 10 / (scale || 1));

          if (vIdx >= 0 && e.shiftKey) {
            const next = deleteContourVertex(pts, vIdx);
            if (next) {
              this.pushCutoutUndo(this.captureCutoutSnapshot());
              this.customContourImgPts = next;
              this.autoCutoutShape = imagePointsToOutlineResult(next, iw, ih);
              this.contourHoverVertex = -1;
              this.contourHoverEdge = null;
              this.syncShapeUI();
              this.updateConfigUI();
            }
            return;
          }

          if (vIdx >= 0) {
            this.contourDragSnapshot = this.captureCutoutSnapshot();
            this.contourDragIndex = vIdx;
            this.contourDragMoved = false;
            this.contourDragStartClientX = e.clientX;
            this.contourDragStartClientY = e.clientY;
            this.contourSelfIntersecting = false;
            this.previewCanvas.setPointerCapture(e.pointerId);
            return;
          }

          const edgeHit = findNearestContourEdge(pts, imgPt, 8 / (scale || 1));
          if (edgeHit) {
            this.contourDragSnapshot = this.captureCutoutSnapshot();
            const clampedPt = {
              x: Math.max(0, Math.min(iw, edgeHit.point.x)),
              y: Math.max(0, Math.min(ih, edgeHit.point.y)),
            };
            const next = insertContourVertex(pts, edgeHit.edgeIndex, clampedPt);
            this.customContourImgPts = next;
            this.autoCutoutShape = imagePointsToOutlineResult(next, iw, ih);
            this.contourDragIndex = edgeHit.edgeIndex + 1;
            this.contourDragMoved = true;
            this.contourDragStartClientX = e.clientX;
            this.contourDragStartClientY = e.clientY;
            this.contourSelfIntersecting = !isSimplePolygon(next);
            this.contourHoverEdge = null;
            this.contourHoverVertex = this.contourDragIndex;
            this.previewCanvas.setPointerCapture(e.pointerId);
            this.drawPreview(this.getGrid().nx, this.getGrid().ny);
          }
          return;
        }

        const beforeSnap = this.captureCutoutSnapshot();
        const stroke: SegmentationSeed[] = [];
        this.activeCutoutStroke = stroke;
        this.activeStrokeBeforeSnap = beforeSnap;
        this.cutoutStrokes.push(stroke);
        if (this.cutoutMethod !== 'sam') {
          this.cutoutPainting = true;
          this.previewCanvas.setPointerCapture(e.pointerId);
        }
        const added = addCutoutSeedFromPointer(e, true);
        if (this.cutoutMethod === 'sam') {
          this.activeCutoutStroke = null;
          this.activeStrokeBeforeSnap = null;
        }
        if (!added && stroke.length === 0) {
          this.cutoutStrokes.pop();
          this.activeCutoutStroke = null;
          this.activeStrokeBeforeSnap = null;
          this.cutoutPainting = false;
          this.syncShapeUI();
        }
        return;
      }
      const active = this.getActiveShapeSpec();
      if (!active.points || active.id === 'auto-alpha') return;
      this.cropDragging = true;
      this.cropDragStartX = e.clientX;
      this.cropDragStartY = e.clientY;
      this.cropDragStartPanX = this.cropPanX;
      this.cropDragStartPanY = this.cropPanY;
      this.previewCanvas.classList.add('dragging');
      this.previewCanvas.setPointerCapture(e.pointerId);
    });
    this.previewCanvas.addEventListener('pointermove', (e) => {
      if (this.cutoutPanning && this.pendingImageEl) {
        const rect = this.previewCanvas.getBoundingClientRect();
        const scaleX = this.previewCanvas.width / (rect.width || this.previewCanvas.width);
        const scaleY = this.previewCanvas.height / (rect.height || this.previewCanvas.height);
        this.cutoutViewPanX = this.cutoutPanOrigX + (e.clientX - this.cutoutPanStartX) * scaleX;
        this.cutoutViewPanY = this.cutoutPanOrigY + (e.clientY - this.cutoutPanStartY) * scaleY;
        this.drawPreview(this.getGrid().nx, this.getGrid().ny);
        return;
      }
      if (this.contourDragIndex >= 0 && this.pendingImageEl) {
        const pts = getCurrentContourImgPts();
        if (!pts) return;
        if (
          !this.contourDragMoved &&
          Math.hypot(e.clientX - this.contourDragStartClientX, e.clientY - this.contourDragStartClientY) > 2
        ) {
          this.contourDragMoved = true;
        }
        if (!this.contourDragMoved) return;
        const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
        const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
        const { scale, ox, oy } = this.getCutoutPreviewTransform(iw, ih);
        const { cx, cy } = pointerToCanvasCoords(e);
        const clamped = {
          x: Math.max(0, Math.min(iw, (cx - ox) / (scale || 1))),
          y: Math.max(0, Math.min(ih, (cy - oy) / (scale || 1))),
        };
        const next = moveContourVertex(pts, this.contourDragIndex, clamped);
        this.customContourImgPts = next;
        this.contourSelfIntersecting = !isSimplePolygon(next);
        this.autoCutoutShape = imagePointsToOutlineResult(next, iw, ih);
        this.drawPreview(this.getGrid().nx, this.getGrid().ny);
        return;
      }
      if (
        !this.cutoutPainting &&
        this.pendingImageEl &&
        TilePathMethod.current instanceof TilePathMethodWoodcut &&
        this.selectedShapeId === 'auto-cutout' &&
        this.cutoutMode === 'contour'
      ) {
        const pts = getCurrentContourImgPts();
        if (pts) {
          const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
          const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
          const { scale, ox, oy } = this.getCutoutPreviewTransform(iw, ih);
          const { cx, cy } = pointerToCanvasCoords(e);
          const imgPt = { x: (cx - ox) / (scale || 1), y: (cy - oy) / (scale || 1) };
          const vIdx = findNearestContourVertex(pts, imgPt, 10 / (scale || 1));
          const edgeHit = vIdx < 0 ? findNearestContourEdge(pts, imgPt, 8 / (scale || 1)) : null;
          const newEdge = edgeHit ? { edgeIndex: edgeHit.edgeIndex, point: edgeHit.point } : null;
          const changed =
            vIdx !== this.contourHoverVertex ||
            (newEdge === null) !== (this.contourHoverEdge === null) ||
            (newEdge && this.contourHoverEdge && newEdge.edgeIndex !== this.contourHoverEdge.edgeIndex);
          this.contourHoverVertex = vIdx;
          this.contourHoverEdge = newEdge;
          if (changed) {
            this.drawPreview(this.getGrid().nx, this.getGrid().ny);
          }
        }
        return;
      }
      if (this.cutoutPainting) {
        addCutoutSeedFromPointer(e, false);
        return;
      }
      if (!this.cropDragging || !this.pendingImageEl) return;
      const active = this.getActiveShapeSpec();
      if (!active.points) return;
      const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
      const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
      const crop = computeCropSourceRect(iw, ih, active.aspect, this.cropZoom, this.cropPanX, this.cropPanY);
      const pad = 12;
      const maxW = this.previewCanvas.width - pad * 2;
      const maxH = this.previewCanvas.height - pad * 2;
      const boxW = maxW / maxH >= active.aspect ? maxH * active.aspect : maxW;
      const scale = boxW / (crop.sw || 1);

      const dxScreen = e.clientX - this.cropDragStartX;
      const dyScreen = e.clientY - this.cropDragStartY;
      const rect = this.previewCanvas.getBoundingClientRect();
      const canvasScaleX = this.previewCanvas.width / (rect.width || this.previewCanvas.width);
      const canvasScaleY = this.previewCanvas.height / (rect.height || this.previewCanvas.height);

      const dxImg = (dxScreen * canvasScaleX) / (scale || 1);
      const dyImg = (dyScreen * canvasScaleY) / (scale || 1);
      this.cropPanX = crop.maxPanX > 0.5 ? Math.max(-1, Math.min(1, this.cropDragStartPanX - dxImg / crop.maxPanX)) : 0;
      this.cropPanY = crop.maxPanY > 0.5 ? Math.max(-1, Math.min(1, this.cropDragStartPanY - dyImg / crop.maxPanY)) : 0;
      this.drawPreview(this.getGrid().nx, this.getGrid().ny);
    });
    const endCropDrag = () => {
      if (this.contourDragIndex >= 0) {
        if (this.contourSelfIntersecting && this.contourDragSnapshot) {
          this.applyCutoutSnapshot(this.contourDragSnapshot);
        } else if (this.contourDragMoved && this.contourDragSnapshot) {
          this.pushCutoutUndo(this.contourDragSnapshot);
        }
        this.contourDragIndex = -1;
        this.contourDragSnapshot = null;
        this.contourDragMoved = false;
        this.contourSelfIntersecting = false;
        this.syncShapeUI();
        this.updateConfigUI();
      }
      this.cutoutPainting = false;
      this.activeCutoutStroke = null;
      this.activeStrokeBeforeSnap = null;
      this.cutoutPanning = false;
      this.previewCanvas.classList.remove('dragging');
      if (!this.cropDragging) return;
      this.cropDragging = false;
    };
    this.previewCanvas.addEventListener('pointerup', endCropDrag);
    this.previewCanvas.addEventListener('pointercancel', endCropDrag);
    this.previewCanvas.addEventListener(
      'wheel',
      (e) => {
        if (
          TilePathMethod.current instanceof TilePathMethodWoodcut &&
          this.selectedShapeId === 'auto-cutout' &&
          this.pendingImageEl &&
          e.deltaY !== 0
        ) {
          e.preventDefault();
          const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
          const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
          const rect = this.previewCanvas.getBoundingClientRect();
          const cx = (e.clientX - rect.left) * (this.previewCanvas.width / (rect.width || this.previewCanvas.width));
          const cy = (e.clientY - rect.top) * (this.previewCanvas.height / (rect.height || this.previewCanvas.height));

          const prev = this.getCutoutPreviewTransform(iw, ih);
          const imgX = (cx - prev.ox) / (prev.scale || 1);
          const imgY = (cy - prev.oy) / (prev.scale || 1);

          const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
          this.cutoutViewZoom = Math.max(1, Math.min(12, Number((this.cutoutViewZoom * factor).toFixed(2))));

          const baseScale = Math.min(this.previewCanvas.width / (iw || 1), this.previewCanvas.height / (ih || 1));
          const newScale = baseScale * this.cutoutViewZoom;
          const newDw = iw * newScale;
          const newDh = ih * newScale;
          this.cutoutViewPanX = cx - imgX * newScale - (this.previewCanvas.width - newDw) * 0.5;
          this.cutoutViewPanY = cy - imgY * newScale - (this.previewCanvas.height - newDh) * 0.5;

          this.cutoutZoomInput.value = String(this.cutoutViewZoom);
          this.cutoutZoomLabel.textContent = `${Math.round(this.cutoutViewZoom * 100)} %`;
          this.drawPreview(this.getGrid().nx, this.getGrid().ny);
          return;
        }
        const active = this.getActiveShapeSpec();
        if (!active.points || active.id === 'auto-alpha' || active.id === 'auto-cutout' || e.deltaY === 0) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        this.cropZoom = Math.max(1, Math.min(4, Number((this.cropZoom * factor).toFixed(2))));
        this.cropZoomInput.value = String(this.cropZoom);
        this.cropZoomLabel.textContent = `${Math.round(this.cropZoom * 100)} %`;
        this.updateConfigUI();
      },
      { passive: false }
    );
    this.gridInput.addEventListener('change', () => {
      Settings.instance.moveTilesToGrid = this.gridInput.checked;
      this.drawPiecesPreview();
    });
    this.rotInput.addEventListener('change', () => {
      Settings.instance.rotateTiles = this.rotInput.checked;
      this.drawPiecesPreview();
    });
    this.rerollBtn.addEventListener('click', () => {
      this.previewShapeSeed = Math.floor(Math.random() * 0x7fffffff);
      this.previewPositionSeed = Math.floor(Math.random() * 0x7fffffff);
      this.previewRotationSeed = Math.floor(Math.random() * 0x7fffffff);
      this.regeneratePreviewShapes();
      this.drawPiecesPreview();
    });
    this.styleEditBtn.addEventListener('click', () => {
      this.onOpenPathEditor?.();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (this.modal.classList.contains('hidden') || this.stepConfig.classList.contains('hidden')) return;
        const stackedModalOpen = ['#modal-app-dialog', '#modal-path', '#modal-help', '#modal-library', '#modal-colors'].some((sel) => {
          const el = document.querySelector(sel);
          return Boolean(el && !el.classList.contains('hidden'));
        });
        if (stackedModalOpen) return;
        if (!(TilePathMethod.current instanceof TilePathMethodWoodcut) || this.selectedShapeId !== 'auto-cutout') return;
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLTextAreaElement) return;
        if (target instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(target.type)) return;
        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          const key = e.key.toLowerCase();
          if (key === 'z' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            this.undoCutoutStroke();
          } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
            e.preventDefault();
            e.stopPropagation();
            this.redoCutoutStroke();
          }
        }
      },
      true
    );

    window.addEventListener('resize', () => {
      if (!this.modal.classList.contains('hidden') && !this.stepConfig.classList.contains('hidden')) {
        this.drawPiecesPreview();
      }
    });

    this.createBtn.addEventListener('click', async () => {
      if (!this.pendingStoredImage || !this.pendingImageEl) return;
      const { nx, ny } = this.getGrid();
      const moveToGrid = this.gridInput.checked;
      const rotate = this.rotInput.checked;
      Settings.instance.moveTilesToGrid = moveToGrid;
      Settings.instance.rotateTiles = rotate;

      if (this.styleSelect.value !== '__custom__') {
        const styleIdx = parseInt(this.styleSelect.value, 10);
        const style = Number.isFinite(styleIdx) ? TilePathMethod.styles[styleIdx] : undefined;
        if (style && TilePathMethod.findStyleIndex(TilePathMethod.current, true) !== styleIdx) {
          TilePathMethod.current = style.method.clone();
        }
      }

      const activeShape = this.getActiveShapeSpec();
      const isAutoAlpha = activeShape.id === 'auto-alpha' && Boolean(this.autoAlphaShape);
      const isAutoCutout = activeShape.id === 'auto-cutout' && Boolean(this.autoCutoutShape);
      const explicitCropRect = isAutoAlpha
        ? this.autoAlphaShape?.cropRect ?? null
        : isAutoCutout
          ? this.autoCutoutShape?.cropRect ?? null
          : null;
      const title = this.titleInput.value.trim() || this.pendingStoredImage.fileName.replace(/\.[^.]+$/, '');
      this.createBtn.disabled = true;
      try {
        const created = await this.onCreate({
          title,
          storedImage: this.pendingStoredImage,
          imgElement: this.pendingImageEl,
          nx,
          ny,
          moveToGrid,
          rotate,
          shapeId: activeShape.id,
          shapeOutlineNorm: activeShape.points,
          shapeAspect: activeShape.aspect,
          crop:
            activeShape.points && !isAutoAlpha && !isAutoCutout
              ? { zoom: this.cropZoom, panX: this.cropPanX, panY: this.cropPanY }
              : null,
          explicitCropRect,
          fillTransparentBackground: isAutoAlpha || (isAutoCutout && Boolean(this.autoAlphaShape)),
          cutoutBgMode: isAutoCutout ? this.cutoutBgMode : 'original',
          cutoutMaskCanvas: isAutoCutout ? this.autoCutoutMaskCanvas : null,
        });
        if (created !== false) {
          this.close();
        }
      } finally {
        this.createBtn.disabled = false;
      }
    });

    // Modal close buttons
    this.modal.querySelectorAll('[data-close="modal-new"]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });

    // Close on backdrop click only in step 1 (image selection), protecting step 2 config edits
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal && !this.stepSource.classList.contains('hidden')) {
        this.close();
      }
    });
  }

  private async fetchBuiltInSampleBlob(): Promise<Blob> {
    if (this.cachedSampleBlob) return this.cachedSampleBlob;

    if (window.location.protocol !== 'file:') {
      try {
        const res = await fetch('./sample.jpg');
        if (res.ok) {
          this.cachedSampleBlob = await res.blob();
          return this.cachedSampleBlob;
        }
      } catch {
        // Fall through to script-based loader
      }
    }

    const win = window as { __JIGSAW_SAMPLE_B64__?: string };
    if (!win.__JIGSAW_SAMPLE_B64__) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './sample-data.js';
        script.onload = () => {
          script.remove();
          resolve();
        };
        script.onerror = () => {
          script.remove();
          reject(new Error('sample-data.js nicht gefunden.'));
        };
        document.head.appendChild(script);
      });
    }

    const b64 = win.__JIGSAW_SAMPLE_B64__;
    delete win.__JIGSAW_SAMPLE_B64__;
    if (!b64) {
      throw new Error('Beispielbild-Daten nicht verfügbar.');
    }

    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    this.cachedSampleBlob = new Blob([bytes], { type: 'image/jpeg' });
    return this.cachedSampleBlob;
  }

  public async loadBuiltInSample(): Promise<void> {
    try {
      const blob = await this.fetchBuiltInSampleBlob();
      await this.openWithBlob(blob, 'Quebec-Autumn.jpg', {
        provider: 'sample',
        title: t('new.sample.title'),
        author: 'Wilfredo Rodríguez (Wilfredor)',
        license: 'CC0 1.0 (Public Domain)',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Autumnal_Retreat_in_Old_Quebec-_A_Canvas_of_Fading_Reds_and_Vibrant_Oranges.jpg',
      });
    } catch (err) {
      await appDialog.alert({
        title: t('new.sampleErrorTitle'),
        message: t('new.sampleErrorMsg', { msg: (err as Error).message }),
        tone: 'error',
      });
    }
  }

  private showStep(step: 'source' | 'config'): void {
    this.stepSource.classList.toggle('hidden', step !== 'source');
    this.stepConfig.classList.toggle('hidden', step !== 'config');
    this.footerConfig.classList.toggle('hidden', step !== 'config');
  }

  private switchTab(tab: NewPuzzleStartTab): void {
    for (const btn of this.tabButtons) {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    }
    for (const [key, panel] of Object.entries(this.tabPanels)) {
      panel.classList.toggle('hidden', key !== tab);
    }

    if (tab === 'stock' && !this.stockHasLoadedOnce) {
      void this.runStockSearch(true);
    } else if (tab === 'saved') {
      void this.renderSavedImages();
    }
  }

  private syncStockSourceUI(): void {
    this.stockQueryInput.placeholder = this.activeStockSource.searchPlaceholder;
    const toggleWrap = this.stockFeaturedCheck.closest('label');
    if (this.activeStockSource.featuredToggleLabel) {
      toggleWrap?.classList.remove('hidden');
      this.stockFeaturedLabel.textContent = this.activeStockSource.featuredToggleLabel;
    } else {
      toggleWrap?.classList.add('hidden');
    }
    this.renderTopicChips();
    this.renderApiKeyPanel(false);
  }

  private renderApiKeyPanel(editing: boolean): void {
    const source = this.activeStockSource;
    const help = source.apiKeyHelp;
    const notice = source.attributionNotice;

    if (!help && !notice) {
      this.stockApiKeyPanel.classList.add('hidden');
      this.stockApiKeyPanel.replaceChildren();
      return;
    }

    this.stockApiKeyPanel.classList.remove('hidden');
    this.stockApiKeyPanel.replaceChildren();

    if (help && (!hasApiKey(help.provider) || editing)) {
      const box = document.createElement('div');
      box.className = 'stock-apikey-setup';

      const title = document.createElement('div');
      title.className = 'stock-apikey-title';
      title.textContent = help.title;

      const list = document.createElement('ol');
      list.className = 'stock-apikey-steps';
      for (const stepText of help.steps) {
        const li = document.createElement('li');
        li.textContent = stepText;
        list.appendChild(li);
      }

      const linkRow = document.createElement('div');
      linkRow.className = 'stock-apikey-link-row';
      const signupLink = document.createElement('a');
      signupLink.href = help.signupUrl;
      signupLink.target = '_blank';
      signupLink.rel = 'noopener noreferrer';
      signupLink.textContent = help.signupLabel;
      linkRow.appendChild(signupLink);

      const inputRow = document.createElement('div');
      inputRow.className = 'stock-apikey-row';
      const input = document.createElement('input');
      input.type = 'password';
      input.className = 'text-input';
      input.placeholder = t('new.stock.apiKeyPlaceholder');
      input.value = editing ? getApiKey(help.provider) : '';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-primary btn-xs';
      saveBtn.textContent = t('new.stock.apiKeySave');

      const submitKey = () => {
        const val = input.value.trim();
        if (!val) {
          input.focus();
          return;
        }
        setApiKey(help.provider, val);
        this.renderApiKeyPanel(false);
        void this.runStockSearch(true);
      };

      saveBtn.addEventListener('click', submitKey);
      input.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          submitKey();
        }
      });

      inputRow.append(input, saveBtn);

      if (editing) {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-xs';
        cancelBtn.textContent = t('common.cancel');
        cancelBtn.addEventListener('click', () => this.renderApiKeyPanel(false));
        inputRow.appendChild(cancelBtn);
      }

      box.append(title, list, linkRow, inputRow);

      if (help.note) {
        const note = document.createElement('div');
        note.className = 'stock-apikey-note';
        note.textContent = help.note;
        box.appendChild(note);
      }

      this.stockApiKeyPanel.appendChild(box);
      return;
    }

    const bar = document.createElement('div');
    bar.className = 'stock-apikey-bar';

    if (notice) {
      const noticeEl = document.createElement('span');
      noticeEl.className = 'stock-attribution-notice';
      noticeEl.append(document.createTextNode(notice.prefix));
      const link = document.createElement('a');
      link.href = notice.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `${notice.linkLabel} ↗`;
      noticeEl.appendChild(link);
      bar.appendChild(noticeEl);
    }

    if (help) {
      const actions = document.createElement('div');
      actions.className = 'stock-apikey-bar-actions';

      const status = document.createElement('span');
      status.textContent = t('new.stock.apiKeySaved');

      const changeBtn = document.createElement('button');
      changeBtn.type = 'button';
      changeBtn.className = 'btn btn-xs';
      changeBtn.textContent = t('new.stock.apiKeyChange');
      changeBtn.addEventListener('click', () => this.renderApiKeyPanel(true));

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn btn-xs';
      clearBtn.textContent = t('new.stock.apiKeyRemove');
      clearBtn.addEventListener('click', () => {
        setApiKey(help.provider, '');
        this.renderApiKeyPanel(false);
        this.stockGrid.replaceChildren();
        this.stockMoreBtn.classList.add('hidden');
        this.stockStatus.classList.remove('error');
        this.stockStatus.textContent = t('new.stock.apiKeyMissing', { source: source.name });
      });

      actions.append(status, changeBtn, clearBtn);
      bar.appendChild(actions);
    }

    this.stockApiKeyPanel.appendChild(bar);
  }

  private renderTopicChips(): void {
    this.stockChipsContainer.replaceChildren();
    for (const topic of this.activeStockSource.topics) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = topic.query === '' ? 'topic-chip active' : 'topic-chip';
      chip.textContent = topic.label;
      chip.addEventListener('click', () => {
        this.stockQueryInput.value = topic.query;
        this.stockFeaturedCheck.checked = topic.featuredOnly;
        this.stockSortMode = 'random';
        this.stockChipsContainer.querySelectorAll('.topic-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        void this.runStockSearch(true);
      });
      this.stockChipsContainer.appendChild(chip);
    }
  }

  private async runStockSearch(reset: boolean): Promise<void> {
    if (this.stockLoading && !reset) return;
    this.searchAbort?.abort();
    const controller = new AbortController();
    this.searchAbort = controller;
    this.stockLoading = true;
    this.stockHasLoadedOnce = true;

    if (reset) {
      this.clearPendingThumbTimers();
      this.stockOffset = 0;
      this.seenStockIds.clear();
      this.stockGrid.replaceChildren();
      this.stockMoreBtn.classList.add('hidden');
    }

    const minPieces = parseInt(this.stockMinPiecesSelect.value, 10) || 0;
    const orientation = (this.stockOrientationSelect.value as ImageOrientation) || 'any';
    const featuredOnly = this.stockFeaturedCheck.checked;
    const query = this.stockQueryInput.value.trim();

    const source = this.activeStockSource;
    if (source.apiKeyHelp && !hasApiKey(source.apiKeyHelp.provider)) {
      this.stockGrid.replaceChildren();
      this.stockMoreBtn.classList.add('hidden');
      this.stockStatus.classList.remove('error');
      this.stockStatus.textContent = t('new.stock.apiKeyMissing', { source: source.name });
      this.renderApiKeyPanel(false);
      this.stockLoading = false;
      return;
    }

    this.stockStatus.textContent = t('new.stock.searching', { source: source.name });
    this.stockStatus.classList.remove('error');

    try {
      const result = await source.search(
        {
          query,
          minPieces,
          orientation,
          featuredOnly,
          sort: this.stockSortMode,
          offset: this.stockOffset,
          limit: 30,
        },
        controller.signal
      );

      this.stockOffset = result.nextOffset;
      this.stockMoreBtn.classList.toggle('hidden', !result.hasMore);

      const batchItems: RemoteImageCandidate[] = [];
      for (const item of result.items) {
        if (this.seenStockIds.has(item.id)) continue;
        this.seenStockIds.add(item.id);
        batchItems.push(item);
      }

      const gateColdPixabay =
        source.id === 'pixabay' && !this.pixabayThumbWarmed && batchItems.length > 1;
      let released = !gateColdPixabay;
      const deferredStarts: Array<() => void> = [];
      const releaseRest = () => {
        if (released) return;
        released = true;
        deferredStarts.forEach((start, idx) => {
          this.scheduleThumbTask(start, idx * 40);
        });
      };

      if (gateColdPixabay) {
        this.scheduleThumbTask(releaseRest, 500);
      }

      const baseIndex = this.stockGrid.children.length;
      batchItems.forEach((item, idx) => {
        const cardIndex = baseIndex + idx;
        if (gateColdPixabay && idx === 0) {
          this.stockGrid.appendChild(
            this.createStockCard(item, minPieces, cardIndex, undefined, releaseRest)
          );
        } else if (gateColdPixabay) {
          this.stockGrid.appendChild(
            this.createStockCard(item, minPieces, cardIndex, (start) => {
              if (released) {
                start();
              } else {
                deferredStarts.push(start);
              }
            })
          );
        } else {
          this.stockGrid.appendChild(this.createStockCard(item, minPieces, cardIndex));
        }
      });

      const appended = batchItems.length;
      if (reset && appended === 0) {
        this.stockStatus.textContent = t('new.stock.noneFound');
        return;
      }

      const shown = this.stockGrid.children.length;
      this.stockStatus.textContent = t('new.stock.found', {
        count: shown,
        source: source.name,
        maxTex: this.maxTextureSize,
      });
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return;
      this.stockStatus.textContent = t('new.stock.searchError', { msg: (err as Error).message });
      this.stockStatus.classList.add('error');
    } finally {
      this.stockLoading = false;
    }
  }

  private createStockCard(
    item: RemoteImageCandidate,
    targetPieces: number,
    cardIndex = 0,
    registerStart?: (start: () => void) => void,
    onFirstSettled?: () => void
  ): HTMLElement {
    const hasDimensions = item.width > 0 && item.height > 0;
    const suit = hasDimensions ? evaluateImageSuitability(item.width, item.height, targetPieces) : null;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'stock-card';

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'stock-thumb-wrap';
    const img = document.createElement('img');
    img.alt = item.title;
    img.loading = cardIndex === 0 && item.provider === 'pixabay' ? 'eager' : 'lazy';
    img.decoding = 'async';

    const urls = Array.from(new Set([item.thumbUrl, ...(item.thumbFallbackUrls ?? [])].filter(Boolean)));
    let urlIdx = 0;
    let retryCount = 0;
    let settledNotified = false;
    const notifySettled = () => {
      if (settledNotified) return;
      settledNotified = true;
      onFirstSettled?.();
    };

    img.onload = () => {
      if (item.provider === 'pixabay') {
        this.pixabayThumbWarmed = true;
      }
      notifySettled();
    };

    img.onerror = () => {
      notifySettled();
      if (!img.isConnected) return;

      const maxRetries = urlIdx === 0 ? 2 : 1;
      if (retryCount < maxRetries) {
        retryCount++;
        const delayMs =
          urlIdx === 0
            ? retryCount === 1
              ? 350 + Math.min(cardIndex, 12) * 90
              : 1100 + Math.min(cardIndex, 12) * 110
            : 450 + Math.min(cardIndex, 12) * 60;
        const targetUrl = urls[urlIdx];
        this.scheduleThumbTask(() => {
          if (!img.isConnected) return;
          img.removeAttribute('src');
          img.src = targetUrl;
        }, delayMs);
        return;
      }

      if (urlIdx + 1 < urls.length) {
        urlIdx++;
        retryCount = 0;
        const fallbackUrl = urls[urlIdx];
        this.scheduleThumbTask(() => {
          if (!img.isConnected) return;
          img.removeAttribute('src');
          img.src = fallbackUrl;
        }, 100);
      }
    };

    if (urls.length > 0) {
      if (registerStart) {
        registerStart(() => {
          if (!img.isConnected) return;
          img.src = urls[0];
        });
      } else {
        img.src = urls[0];
      }
    }

    const hasSmallerDownload = Boolean(
      item.downloadWidth &&
        item.downloadHeight &&
        (item.downloadWidth < item.width || item.downloadHeight < item.height)
    );

    const resBadge = document.createElement('span');
    resBadge.className = suit ? `res-badge res-${suit.level}` : 'res-badge res-good';
    resBadge.textContent = suit ? suit.label : t('new.stock.originalRes');
    if (hasSmallerDownload) {
      resBadge.title = t('new.stock.pixabayResTitle', {
        ow: item.width,
        oh: item.height,
        dw: item.downloadWidth ?? item.width,
        dh: item.downloadHeight ?? item.height,
      });
    }

    const progressOverlay = document.createElement('div');
    progressOverlay.className = 'stock-download-overlay hidden';
    progressOverlay.textContent = t('common.loading');

    thumbWrap.append(img, resBadge, progressOverlay);

    const body = document.createElement('div');
    body.className = 'stock-card-body';

    const titleEl = document.createElement('div');
    titleEl.className = 'stock-card-title';
    titleEl.textContent = item.title;
    titleEl.title = item.title;

    const metaEl = document.createElement('div');
    metaEl.className = 'stock-card-meta';
    metaEl.textContent = hasSmallerDownload
      ? `Original: ${item.width} × ${item.height} px · API: ${item.downloadWidth} × ${item.downloadHeight} px`
      : hasDimensions
        ? `${item.width} × ${item.height} px · ${item.attribution.license ?? 'CC0'}`
        : `${item.attribution.license ?? 'CC0 1.0'} · ${t('new.stock.originalRes')}`;

    const authorEl = document.createElement('div');
    authorEl.className = 'stock-card-author';
    authorEl.textContent = item.attribution.author
      ? `© ${item.attribution.author}`
      : this.activeStockSource.name;

    body.append(titleEl, metaEl, authorEl);
    card.append(thumbWrap, body);

    card.addEventListener('click', () => {
      void this.downloadAndSelectCandidate(item, card, progressOverlay);
    });

    return card;
  }

  private async downloadAndSelectCandidate(
    candidate: RemoteImageCandidate,
    card: HTMLButtonElement,
    overlay: HTMLElement
  ): Promise<void> {
    this.downloadAbort?.abort();
    const controller = new AbortController();
    this.downloadAbort = controller;

    card.disabled = true;
    overlay.classList.remove('hidden');
    overlay.textContent = t('new.stock.downloading');

    try {
      const source =
        this.stockSources[candidate.provider as 'wikimedia' | 'smk' | 'nasa' | 'pexels' | 'pixabay'] ??
        this.activeStockSource;
      const { blob, fileName, attribution } = await source.download(
        candidate,
        this.maxTextureSize,
        (fraction) => {
          overlay.textContent =
            fraction !== null ? t('new.stock.downloadingPct', { pct: Math.round(fraction * 100) }) : t('common.loading');
        },
        controller.signal
      );

      overlay.textContent = t('new.stock.saving');
      const prepared = await prepareImageForStorage(
        blob,
        sanitizeFileName(fileName, `${source.id}.jpg`),
        this.maxTextureSize,
        attribution
      );
      const stored = await this.repo.saveImage(prepared);
      await this.openWithStoredImage(stored);
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') {
        await appDialog.alert({
          title: t('common.error'),
          message: t('new.stock.downloadError', { msg: (err as Error).message }),
          tone: 'error',
        });
      }
    } finally {
      card.disabled = false;
      overlay.classList.add('hidden');
    }
  }

  private async renderSavedImages(): Promise<void> {
    this.revokeObjectUrls();
    this.savedGrid.replaceChildren();

    // Always offer built-in sample first
    const sampleCard = document.createElement('button');
    sampleCard.type = 'button';
    sampleCard.className = 'stock-card';
    sampleCard.innerHTML = `
      <div class="stock-thumb-wrap">
        <img src="./sample.jpg" alt="${t('new.sample.alt')}" loading="lazy" />
        <span class="res-badge res-good">${t('new.sample.badge')}</span>
      </div>
      <div class="stock-card-body">
        <div class="stock-card-title">${t('new.sample.title')}</div>
        <div class="stock-card-meta">${t('new.sample.meta')}</div>
      </div>
    `;
    sampleCard.addEventListener('click', () => void this.loadBuiltInSample());
    this.savedGrid.appendChild(sampleCard);

    try {
      const images = await this.repo.listImages();
      for (const imgSum of images) {
        const thumbUrl = URL.createObjectURL(imgSum.thumbnailBlob);
        this.activeObjectUrls.push(thumbUrl);
        const goodPieces = estimateRecommendedPieces(imgSum.width, imgSum.height);
        const suit = evaluateImageSuitability(imgSum.width, imgSum.height);

        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'stock-card';

        const thumbWrap = document.createElement('div');
        thumbWrap.className = 'stock-thumb-wrap';
        const imgEl = document.createElement('img');
        imgEl.src = thumbUrl;
        imgEl.alt = imgSum.fileName;
        const badge = document.createElement('span');
        badge.className = `res-badge res-${suit.level}`;
        badge.textContent = goodPieces >= 50 ? t('new.stock.savedBadge', { n: goodPieces }) : `${imgSum.width}×${imgSum.height}`;
        thumbWrap.append(imgEl, badge);

        const body = document.createElement('div');
        body.className = 'stock-card-body';
        const title = document.createElement('div');
        title.className = 'stock-card-title';
        title.textContent = imgSum.attribution?.title || imgSum.fileName.replace(/\.[^.]+$/, '');
        const meta = document.createElement('div');
        meta.className = 'stock-card-meta';
        meta.textContent = `${imgSum.width} × ${imgSum.height} px · ${formatBytes(imgSum.byteSize)}`;
        body.append(title, meta);

        card.append(thumbWrap, body);
        card.addEventListener('click', async () => {
          const full = await this.repo.getImage(imgSum.id);
          if (full) await this.openWithStoredImage(full);
        });
        this.savedGrid.appendChild(card);
      }
    } catch {
      // Ignore storage read errors
    }
  }

  private renderAttribution(stored: StoredImage): void {
    const attr = stored.attribution;
    if (!attr || attr.provider === 'local') {
      this.attributionInfo.classList.add('hidden');
      this.attributionInfo.replaceChildren();
      return;
    }

    this.attributionInfo.classList.remove('hidden');
    this.attributionInfo.replaceChildren();
    const parts: string[] = [];
    if (attr.author) parts.push(attr.author);
    if (attr.license) parts.push(attr.license);
    const text = document.createElement('span');
    text.textContent = parts.join(' · ') || t('new.stock.sourceFallback', { provider: attr.provider });
    this.attributionInfo.appendChild(text);

    const hasSafeSourceUrl = isSafeHttpUrl(attr.sourceUrl);
    const hasLargerOriginal = Boolean(
      attr.provider === 'pixabay' &&
        hasSafeSourceUrl &&
        attr.originalWidth &&
        attr.originalHeight &&
        (stored.width < attr.originalWidth || stored.height < attr.originalHeight)
    );

    if (hasSafeSourceUrl && attr.sourceUrl) {
      const link = document.createElement('a');
      link.href = attr.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = hasLargerOriginal ? t('new.stock.openOriginal') : t('new.stock.openSource');
      this.attributionInfo.appendChild(link);
    }

    if (hasLargerOriginal) {
      const hint = document.createElement('div');
      hint.className = 'attribution-hires-hint';
      hint.textContent = t('new.stock.pixabayOriginalHint', {
        w: attr.originalWidth ?? stored.width,
        h: attr.originalHeight ?? stored.height,
      });
      this.attributionInfo.appendChild(hint);
    }
  }

  private getPieceGridConfig(): PieceGridConfig {
    const active = this.getActiveShapeSpec();
    return {
      hasShapePoints: Boolean(active.points),
      shapeAspect: active.aspect,
      imageWidthGreaterOrEqualHeight: this.pendingWidthGreaterHeight,
      imageAspectNormalized: this.pendingAspect,
    };
  }

  private getEffectiveDimensions(): { effW: number; effH: number } {
    if (!this.pendingImageEl) return { effW: 1, effH: 1 };
    const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
    const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
    const active = this.getActiveShapeSpec();
    if (active.id === 'auto-alpha' && this.autoAlphaShape) {
      return {
        effW: Math.max(1, Math.round(this.autoAlphaShape.cropRect.sw)),
        effH: Math.max(1, Math.round(this.autoAlphaShape.cropRect.sh)),
      };
    }
    if (active.id === 'auto-cutout' && this.autoCutoutShape) {
      return {
        effW: Math.max(1, Math.round(this.autoCutoutShape.cropRect.sw)),
        effH: Math.max(1, Math.round(this.autoCutoutShape.cropRect.sh)),
      };
    }
    if (active.points) {
      const crop = computeCropSourceRect(iw, ih, active.aspect, this.cropZoom, this.cropPanX, this.cropPanY);
      return {
        effW: Math.max(1, Math.round(crop.sw)),
        effH: Math.max(1, Math.round(crop.sh)),
      };
    }
    return { effW: Math.max(1, iw), effH: Math.max(1, ih) };
  }

  private syncPiecesSliderRange(resetToDefault = false): number {
    const s = Settings.instance;
    const { effW, effH } = this.getEffectiveDimensions();
    const cfg = this.getPieceGridConfig();
    const max = computeMaxPieceSliderValue(effW, effH, s.minimumPieceResolution, cfg, s.maxPieces);

    this.piecesInput.min = '2';
    this.piecesInput.max = String(max);

    if (resetToDefault) {
      const n = Math.floor(Math.min(effW, effH) / s.defaultPieceResolution + 0.5);
      this.piecesInput.value = String(Math.max(2, Math.min(max, n)));
    } else {
      const current = parseInt(this.piecesInput.value, 10) || 2;
      const clamped = Math.max(2, Math.min(max, current));
      if (clamped !== current) {
        this.piecesInput.value = String(clamped);
      }
    }
    return max;
  }

  private getGrid(): { nx: number; ny: number } {
    return computePuzzleGrid(parseInt(this.piecesInput.value, 10) || 2, this.getPieceGridConfig());
  }

  private updateConfigUI(): void {
    if (!this.pendingImageEl) return;
    this.syncPiecesSliderRange(false);
    const { nx, ny } = this.getGrid();
    const total = nx * ny;
    const active = this.getActiveShapeSpec();
    const { effW, effH } = this.getEffectiveDimensions();
    const rx = Math.floor(effW / nx);
    const ry = Math.floor(effH / ny);
    const r = Math.min(rx, ry);

    this.countLabel.textContent = active.points
      ? t('count.piecesApprox', { n: total })
      : `${nx} × ${ny} = ${total}`;

    this.resInfo.classList.remove('res-good', 'res-medium', 'res-low');
    this.resInfo.replaceChildren();
    const bold = document.createElement('b');
    bold.textContent = `${rx} × ${ry} ${t('new.resInfoPxPerPiece')}`;
    this.resInfo.append(bold, document.createTextNode(` (${effW}×${effH} px)`), document.createElement('br'));
    if (r < Settings.instance.mediumPieceResolution) {
      this.resInfo.classList.add('res-low');
      this.resInfo.appendChild(document.createTextNode(t('new.resInfoLow')));
    } else if (r < Settings.instance.goodPieceResolution) {
      this.resInfo.classList.add('res-medium');
      this.resInfo.appendChild(document.createTextNode(t('new.resInfoMedium')));
    } else {
      this.resInfo.classList.add('res-good');
      this.resInfo.appendChild(document.createTextNode(t('new.resInfoGood')));
    }

    this.drawPreview(nx, ny);
  }

  private regeneratePreviewShapes(): void {
    this.previewShapes = generatePreviewShapes(
      TilePathMethod.current,
      PREVIEW_PIECE_COUNT,
      this.previewShapeSeed
    );
  }

  private drawPiecesPreview(): void {
    if (this.previewShapes.length === 0) {
      this.regeneratePreviewShapes();
    }
    renderPiecesPreview(
      this.piecesPreviewCanvas,
      this.previewShapes,
      this.gridInput.checked,
      this.rotInput.checked,
      this.previewPositionSeed,
      this.previewRotationSeed
    );
  }

  private drawPreview(nx: number, ny: number): void {
    const canvas = this.previewCanvas;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!this.pendingImageEl) return;

    const iw = this.pendingImageEl.naturalWidth || this.pendingImageEl.width;
    const ih = this.pendingImageEl.naturalHeight || this.pendingImageEl.height;
    const active = this.getActiveShapeSpec();

    if (TilePathMethod.current instanceof TilePathMethodWoodcut && this.selectedShapeId === 'auto-cutout') {
      if (this.autoAlphaShape || this.cutoutBgMode === 'transparent') {
        const cell = 12;
        for (let y = 0; y < canvas.height; y += cell) {
          for (let x = 0; x < canvas.width; x += cell) {
            ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? '#1b2029' : '#252b36';
            ctx.fillRect(x, y, cell, cell);
          }
        }
      }
      const { scale, dw, dh, ox, oy } = this.getCutoutPreviewTransform(iw, ih);

      if (this.autoCutoutShape && this.autoCutoutShape.points.length >= 3) {
        const cr = this.autoCutoutShape.cropRect;
        const bx = ox + cr.sx * scale;
        const by = oy + cr.sy * scale;
        const bw = cr.sw * scale;
        const bh = cr.sh * scale;

        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.drawImage(this.pendingImageEl, ox, oy, dw, dh);
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        this.autoCutoutShape.points.forEach((p, idx) => {
          const px = bx + p.x * bw;
          const py = by + p.y * bh;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.clip();

        if (this.cutoutBgMode !== 'original' && this.autoCutoutMaskCanvas) {
          if (this.cutoutBgMode === 'wood') {
            fillBirchWoodBackground(ctx, bx, by, bw, bh);
          } else {
            const cell = 12;
            for (let y = Math.floor(by / cell) * cell; y < by + bh; y += cell) {
              for (let x = Math.floor(bx / cell) * cell; x < bx + bw; x += cell) {
                ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? '#1b2029' : '#252b36';
                ctx.fillRect(x, y, cell, cell);
              }
            }
          }
          if (!this.cutoutCompCanvas) {
            this.cutoutCompCanvas = document.createElement('canvas');
          }
          this.cutoutCompCanvas.width = canvas.width;
          this.cutoutCompCanvas.height = canvas.height;
          const compCtx = this.cutoutCompCanvas.getContext('2d')!;
          compCtx.clearRect(0, 0, canvas.width, canvas.height);
          compCtx.globalCompositeOperation = 'source-over';
          compCtx.drawImage(this.pendingImageEl, ox, oy, dw, dh);
          compCtx.globalCompositeOperation = 'destination-in';
          compCtx.drawImage(this.autoCutoutMaskCanvas, ox, oy, dw, dh);
          compCtx.globalCompositeOperation = 'source-over';
          ctx.drawImage(this.cutoutCompCanvas, 0, 0);
        } else {
          if (this.autoAlphaShape) {
            ctx.fillStyle = '#f4efe6';
            ctx.fillRect(bx, by, bw, bh);
          }
          ctx.drawImage(this.pendingImageEl, ox, oy, dw, dh);
        }
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        this.autoCutoutShape.points.forEach((p, idx) => {
          const px = bx + p.x * bw;
          const py = by + p.y * bh;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.strokeStyle = this.contourSelfIntersecting
          ? 'rgba(235, 77, 75, 0.95)'
          : 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.drawImage(this.pendingImageEl, ox, oy, dw, dh);
      }

      const seedAlpha = this.cutoutMode === 'contour' ? 0.35 : 0.85;
      for (const seed of this.getAllCutoutSeeds()) {
        const sx = ox + seed.x * dw;
        const sy = oy + seed.y * dh;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, Math.PI * 2);
        ctx.fillStyle = seed.kind === 'bg' ? `rgba(235, 77, 75, ${seedAlpha})` : `rgba(46, 204, 113, ${seedAlpha})`;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = `rgba(255, 255, 255, ${seedAlpha})`;
        ctx.stroke();
        ctx.restore();
      }

      if (this.cutoutMode === 'contour' && this.autoCutoutShape && this.autoCutoutShape.points.length >= 3) {
        const cr = this.autoCutoutShape.cropRect;
        const bx = ox + cr.sx * scale;
        const by = oy + cr.sy * scale;
        const bw = cr.sw * scale;
        const bh = cr.sh * scale;

        if (this.contourHoverEdge && this.contourHoverVertex < 0) {
          const hx = ox + this.contourHoverEdge.point.x * scale;
          const hy = oy + this.contourHoverEdge.point.y * scale;
          ctx.save();
          ctx.beginPath();
          ctx.arc(hx, hy, 5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(76, 139, 245, 0.7)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
          ctx.restore();
        }

        this.autoCutoutShape.points.forEach((p, idx) => {
          const vx = bx + p.x * bw;
          const vy = by + p.y * bh;
          const active = idx === this.contourHoverVertex || idx === this.contourDragIndex;
          ctx.save();
          ctx.beginPath();
          ctx.arc(vx, vy, active ? 6 : 4.2, 0, Math.PI * 2);
          ctx.fillStyle = active ? '#4c8bf5' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#14171d';
          ctx.stroke();
          ctx.restore();
        });
      }
      return;
    }

    if (active.points && active.points.length >= 3) {
      const isAutoAlpha = active.id === 'auto-alpha' && Boolean(this.autoAlphaShape);
      if (isAutoAlpha) {
        const cell = 12;
        for (let y = 0; y < canvas.height; y += cell) {
          for (let x = 0; x < canvas.width; x += cell) {
            ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? '#1b2029' : '#252b36';
            ctx.fillRect(x, y, cell, cell);
          }
        }
      }

      const pad = 12;
      const maxW = canvas.width - pad * 2;
      const maxH = canvas.height - pad * 2;
      let boxW: number;
      let boxH: number;
      if (maxW / maxH >= active.aspect) {
        boxH = maxH;
        boxW = maxH * active.aspect;
      } else {
        boxW = maxW;
        boxH = maxW / active.aspect;
      }
      const boxX = (canvas.width - boxW) * 0.5;
      const boxY = (canvas.height - boxH) * 0.5;

      const crop =
        isAutoAlpha && this.autoAlphaShape
          ? this.autoAlphaShape.cropRect
          : computeCropSourceRect(iw, ih, active.aspect, this.cropZoom, this.cropPanX, this.cropPanY);
      const scale = boxW / (crop.sw || 1);
      const imgX = boxX - crop.sx * scale;
      const imgY = boxY - crop.sy * scale;
      const imgW = iw * scale;
      const imgH = ih * scale;

      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.drawImage(this.pendingImageEl, imgX, imgY, imgW, imgH);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      active.points.forEach((p, idx) => {
        const px = boxX + p.x * boxW;
        const py = boxY + p.y * boxH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.clip();
      if (isAutoAlpha) {
        ctx.fillStyle = '#f4efe6';
        ctx.fillRect(boxX, boxY, boxW, boxH);
      }
      ctx.drawImage(this.pendingImageEl, imgX, imgY, imgW, imgH);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      active.points.forEach((p, idx) => {
        const px = boxX + p.x * boxW;
        const py = boxY + p.y * boxH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      return;
    }

    const scale = Math.min(canvas.width / iw, canvas.height / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const ox = (canvas.width - dw) / 2;
    const oy = (canvas.height - dh) / 2;

    ctx.drawImage(this.pendingImageEl, ox, oy, dw, dh);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    for (let x = 1; x < nx; x++) {
      const px = ox + (dw * x) / nx;
      ctx.beginPath();
      ctx.moveTo(px, oy);
      ctx.lineTo(px, oy + dh);
      ctx.stroke();
    }
    for (let y = 1; y < ny; y++) {
      const py = oy + (dh * y) / ny;
      ctx.beginPath();
      ctx.moveTo(ox, py);
      ctx.lineTo(ox + dw, py);
      ctx.stroke();
    }
  }
}
