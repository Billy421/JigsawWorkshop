import {
  BackgroundPresetId,
  DEFAULT_BACKGROUND_PRESET,
  getBackgroundPreset,
  isValidBackgroundPresetId,
} from './Background';
import { DEFAULT_BOX_COUNT, MAX_BOX_COUNT } from './Box';
import { Color, rgba } from './types';

const STORAGE_KEY = 'JigsawWorkshop.Settings.v1';

const LEGACY_DEFAULT_BOX_COLORS: readonly Color[] = [
  rgba(0, 0, 127, 31),
  rgba(134, 0, 0, 31),
  rgba(0, 100, 0, 31),
  rgba(235, 235, 0, 31),
  rgba(127, 7, 127, 31),
  rgba(199, 89, 0, 31),
  rgba(8, 139, 134, 31),
  rgba(0, 0, 0, 31),
  rgba(232, 232, 232, 31),
];

export const DEFAULT_BOX_COLORS: readonly Color[] = [
  rgba(59, 130, 246, 36),  // 1: Cobalt Blue
  rgba(225, 82, 92, 36),   // 2: Coral Red
  rgba(46, 160, 105, 36),  // 3: Emerald Green
  rgba(234, 179, 8, 36),   // 4: Amber Gold
  rgba(155, 107, 230, 36), // 5: Amethyst Violet
  rgba(240, 132, 52, 36),  // 6: Tangerine Orange
  rgba(24, 174, 178, 36),  // 7: Teal
  rgba(71, 85, 105, 36),   // 8: Slate Charcoal
  rgba(226, 232, 240, 36), // 9: Pearl Gray
  rgba(236, 72, 153, 36),  // 10 (A): Rose Pink
  rgba(132, 204, 22, 36),  // 11 (B): Lime Green
  rgba(14, 165, 233, 36),  // 12 (C): Sky Blue
  rgba(180, 118, 66, 36),  // 13 (D): Warm Bronze
  rgba(192, 132, 252, 36), // 14 (E): Soft Lavender
  rgba(244, 63, 94, 36),   // 15 (F): Crimson Rose
  rgba(16, 185, 129, 36),  // 16 (G): Mint Jade
  rgba(250, 204, 21, 36),  // 17 (H): Sun Yellow
  rgba(99, 102, 241, 36),  // 18 (I): Indigo
  rgba(251, 146, 60, 36),  // 19 (J): Peach Orange
  rgba(45, 212, 191, 36),  // 20 (K): Turquoise
  rgba(148, 163, 184, 36), // 21 (L): Cool Silver
];

function hslToRgba(h: number, s: number, l: number, a: number): Color {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp < 1) { r1 = c; g1 = x; }
  else if (hp < 2) { r1 = x; g1 = c; }
  else if (hp < 3) { g1 = c; b1 = x; }
  else if (hp < 4) { g1 = x; b1 = c; }
  else if (hp < 5) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  const m = l - c / 2;
  return rgba(
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
    a
  );
}

export function getDefaultBoxColor(boxIndex: number): Color {
  const preset = DEFAULT_BOX_COLORS[boxIndex - 1];
  if (preset) return { ...preset };
  const idx = Math.max(0, boxIndex - 1);
  const hue = (idx * 137.508) % 360;
  const lightness = idx % 2 === 0 ? 0.54 : 0.64;
  return hslToRgba(hue, 0.68, lightness, 36);
}

function cloneDefaultBoxColors(): Color[] {
  return DEFAULT_BOX_COLORS.map((c) => ({ ...c }));
}

function matchesPalette(colors: Color[], palette: readonly Color[]): boolean {
  if (colors.length !== palette.length) return false;
  for (let i = 0; i < colors.length; i++) {
    const a = colors[i];
    const b = palette[i];
    if (!a || a.r !== b.r || a.g !== b.g || a.b !== b.b || a.a !== b.a) return false;
  }
  return true;
}

interface PersistedSettings {
  language?: 'de' | 'en' | null;
  backColor: Color;
  backgroundPreset: BackgroundPresetId;
  backgroundVignette: boolean;
  contactShadows: boolean;
  liftedShadows: boolean;
  liftAnimation: boolean;
  cutEdgeThickness: boolean;
  autoContrastBackground: boolean;
  showCutLines: boolean;
  showBoxBackground: boolean;
  showBoxNames: boolean;
  autoSaveEnabled: boolean;
  clickVolume: number;
  clickMuted: boolean;
  boxColors: Color[];
  moveTilesToGrid: boolean;
  rotateTiles: boolean;
  adjacentPiecesColor: Color;
}

export class Settings {
  private static _instance = new Settings();
  public static get instance(): Settings {
    return Settings._instance;
  }

  private _language: 'de' | 'en' | null = null;
  private _backColor: Color = rgba(164, 164, 169, 100);
  private _backgroundPreset: BackgroundPresetId = DEFAULT_BACKGROUND_PRESET;
  private _backgroundVignette = true;
  private _contactShadows = true;
  private _liftedShadows = true;
  private _liftAnimation = true;
  private _cutEdgeThickness = true;
  private _autoContrastBackground = true;
  private _showCutLines = true;
  private _showBoxBackground = true;
  private _showBoxNames = true;
  private _autoSaveEnabled = true;
  private _clickVolume = 1;
  private _clickMuted = false;
  private _boxColors: Color[] = cloneDefaultBoxColors();
  private _moveTilesToGrid = true;
  private _rotateTiles = true;
  private _debugBoundingCircle = false;
  private _debugPolygonBounds = false;
  private _debugClipBounds = false;
  private _debugGridBounds = false;
  private _debugBoxFreeRectangles = false;
  private _debugHeldFreeRectangles = false;
  private _debugWireframe = false;
  private _debugDieCutWireframe = false;
  private _debugCutEdgeWireframe = false;
  private _adjacentPiecesColor: Color = rgba(255, 0, 255, 31);

  public readonly minimumPieceResolution = 50;
  public readonly mediumPieceResolution = 100;
  public readonly goodPieceResolution = 150;
  public readonly defaultPieceResolution = 180;
  public readonly maxPieces = 10000;

  private constructor() {
    this.load();
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw) as Partial<PersistedSettings>;
      if (data.language === 'de' || data.language === 'en' || data.language === null) {
        this._language = data.language;
      }
      if (data.backColor) this._backColor = data.backColor;
      if (isValidBackgroundPresetId(data.backgroundPreset)) {
        this._backgroundPreset = data.backgroundPreset;
      }
      if (typeof data.backgroundVignette === 'boolean') {
        this._backgroundVignette = data.backgroundVignette;
      }
      if (typeof data.contactShadows === 'boolean') {
        this._contactShadows = data.contactShadows;
      }
      if (typeof data.liftedShadows === 'boolean') {
        this._liftedShadows = data.liftedShadows;
      }
      if (typeof data.liftAnimation === 'boolean') {
        this._liftAnimation = data.liftAnimation;
      }
      if (typeof data.cutEdgeThickness === 'boolean') {
        this._cutEdgeThickness = data.cutEdgeThickness;
      }
      if (typeof data.autoContrastBackground === 'boolean') {
        this._autoContrastBackground = data.autoContrastBackground;
      }
      if (typeof data.showCutLines === 'boolean') this._showCutLines = data.showCutLines;
      if (typeof data.showBoxBackground === 'boolean') this._showBoxBackground = data.showBoxBackground;
      if (typeof data.showBoxNames === 'boolean') this._showBoxNames = data.showBoxNames;
      if (typeof data.autoSaveEnabled === 'boolean') this._autoSaveEnabled = data.autoSaveEnabled;
      if (typeof data.clickVolume === 'number' && Number.isFinite(data.clickVolume)) {
        this._clickVolume = Math.max(0, Math.min(1, data.clickVolume));
      }
      if (typeof data.clickMuted === 'boolean') this._clickMuted = data.clickMuted;
      if (Array.isArray(data.boxColors) && data.boxColors.length >= DEFAULT_BOX_COUNT) {
        if (
          data.boxColors.length === DEFAULT_BOX_COUNT &&
          matchesPalette(data.boxColors, LEGACY_DEFAULT_BOX_COLORS)
        ) {
          this._boxColors = cloneDefaultBoxColors();
        } else {
          const loaded = data.boxColors.slice(0, MAX_BOX_COUNT).map((c) => ({ ...c }));
          while (loaded.length < DEFAULT_BOX_COLORS.length) {
            loaded.push(getDefaultBoxColor(loaded.length + 1));
          }
          this._boxColors = loaded;
        }
      }
      if (typeof data.moveTilesToGrid === 'boolean') this._moveTilesToGrid = data.moveTilesToGrid;
      if (typeof data.rotateTiles === 'boolean') this._rotateTiles = data.rotateTiles;
      if (data.adjacentPiecesColor) this._adjacentPiecesColor = data.adjacentPiecesColor;
    } catch {
      // ignore invalid storage
    }
  }

  private save(): void {
    try {
      const data: PersistedSettings = {
        language: this._language,
        backColor: this._backColor,
        backgroundPreset: this._backgroundPreset,
        backgroundVignette: this._backgroundVignette,
        contactShadows: this._contactShadows,
        liftedShadows: this._liftedShadows,
        liftAnimation: this._liftAnimation,
        cutEdgeThickness: this._cutEdgeThickness,
        autoContrastBackground: this._autoContrastBackground,
        showCutLines: this._showCutLines,
        showBoxBackground: this._showBoxBackground,
        showBoxNames: this._showBoxNames,
        autoSaveEnabled: this._autoSaveEnabled,
        clickVolume: this._clickVolume,
        clickMuted: this._clickMuted,
        boxColors: this._boxColors,
        moveTilesToGrid: this._moveTilesToGrid,
        rotateTiles: this._rotateTiles,
        adjacentPiecesColor: this._adjacentPiecesColor,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage quota errors
    }
  }

  public get language(): 'de' | 'en' | null { return this._language; }
  public set language(v: 'de' | 'en' | null) { this._language = v; this.save(); }

  public get backColor(): Color { return this._backColor; }
  public set backColor(v: Color) { this._backColor = v; this.save(); }

  public get backgroundPreset(): BackgroundPresetId { return this._backgroundPreset; }
  public set backgroundPreset(v: BackgroundPresetId) { this._backgroundPreset = v; this.save(); }

  public get backgroundVignette(): boolean { return this._backgroundVignette; }
  public set backgroundVignette(v: boolean) { this._backgroundVignette = v; this.save(); }

  public get contactShadows(): boolean { return this._contactShadows; }
  public set contactShadows(v: boolean) { this._contactShadows = v; this.save(); }

  public get liftedShadows(): boolean { return this._liftedShadows; }
  public set liftedShadows(v: boolean) { this._liftedShadows = v; this.save(); }

  public get liftAnimation(): boolean { return this._liftAnimation; }
  public set liftAnimation(v: boolean) { this._liftAnimation = v; this.save(); }

  public get cutEdgeThickness(): boolean { return this._cutEdgeThickness; }
  public set cutEdgeThickness(v: boolean) { this._cutEdgeThickness = v; this.save(); }

  public get autoContrastBackground(): boolean { return this._autoContrastBackground; }
  public set autoContrastBackground(v: boolean) { this._autoContrastBackground = v; this.save(); }

  /** Representative RGB color of the active background (preset or custom solid color), keeping backColor.a for image opacity. */
  public getEffectiveBackColor(): Color {
    if (this._backgroundPreset === 'solid') {
      return this._backColor;
    }
    const preset = getBackgroundPreset(this._backgroundPreset);
    return rgba(preset.baseColor.r, preset.baseColor.g, preset.baseColor.b, this._backColor.a);
  }

  public get showCutLines(): boolean { return this._showCutLines; }
  public set showCutLines(v: boolean) { this._showCutLines = v; this.save(); }

  public get showBoxBackground(): boolean { return this._showBoxBackground; }
  public set showBoxBackground(v: boolean) { this._showBoxBackground = v; this.save(); }

  public get showBoxNames(): boolean { return this._showBoxNames; }
  public set showBoxNames(v: boolean) { this._showBoxNames = v; this.save(); }

  public get autoSaveEnabled(): boolean { return this._autoSaveEnabled; }
  public set autoSaveEnabled(v: boolean) { this._autoSaveEnabled = v; this.save(); }

  public get clickVolume(): number { return this._clickVolume; }
  public set clickVolume(v: number) {
    this._clickVolume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
    this.save();
  }

  public get clickMuted(): boolean { return this._clickMuted; }
  public set clickMuted(v: boolean) { this._clickMuted = v; this.save(); }

  public get effectiveClickVolume(): number {
    return this._clickMuted || this._clickVolume <= 0 ? 0 : this._clickVolume;
  }

  public getBoxColor(boxIndex: number): Color {
    return this._boxColors[boxIndex - 1] ?? getDefaultBoxColor(boxIndex);
  }

  public setBoxColor(boxIndex: number, color: Color): void {
    if (boxIndex >= 1 && boxIndex <= MAX_BOX_COUNT) {
      while (this._boxColors.length < boxIndex) {
        this._boxColors.push(getDefaultBoxColor(this._boxColors.length + 1));
      }
      this._boxColors[boxIndex - 1] = color;
      this.save();
    }
  }

  public resetBoxColors(): void {
    this._boxColors = cloneDefaultBoxColors();
    this.save();
  }

  public get moveTilesToGrid(): boolean { return this._moveTilesToGrid; }
  public set moveTilesToGrid(v: boolean) { this._moveTilesToGrid = v; this.save(); }

  public get rotateTiles(): boolean { return this._rotateTiles; }
  public set rotateTiles(v: boolean) { this._rotateTiles = v; this.save(); }

  public get debugBoundingCircle(): boolean { return this._debugBoundingCircle; }
  public set debugBoundingCircle(v: boolean) { this._debugBoundingCircle = v; }

  public get debugPolygonBounds(): boolean { return this._debugPolygonBounds; }
  public set debugPolygonBounds(v: boolean) { this._debugPolygonBounds = v; }

  public get debugClipBounds(): boolean { return this._debugClipBounds; }
  public set debugClipBounds(v: boolean) { this._debugClipBounds = v; }

  public get debugGridBounds(): boolean { return this._debugGridBounds; }
  public set debugGridBounds(v: boolean) { this._debugGridBounds = v; }

  public get debugBoxFreeRectangles(): boolean { return this._debugBoxFreeRectangles; }
  public set debugBoxFreeRectangles(v: boolean) { this._debugBoxFreeRectangles = v; }

  public get debugHeldFreeRectangles(): boolean { return this._debugHeldFreeRectangles; }
  public set debugHeldFreeRectangles(v: boolean) { this._debugHeldFreeRectangles = v; }

  public get debugWireframe(): boolean { return this._debugWireframe; }
  public set debugWireframe(v: boolean) { this._debugWireframe = v; }

  public get debugDieCutWireframe(): boolean { return this._debugDieCutWireframe; }
  public set debugDieCutWireframe(v: boolean) { this._debugDieCutWireframe = v; }

  public get debugCutEdgeWireframe(): boolean { return this._debugCutEdgeWireframe; }
  public set debugCutEdgeWireframe(v: boolean) { this._debugCutEdgeWireframe = v; }

  public get hasTileDebugOverlay(): boolean {
    return (
      this._debugBoundingCircle ||
      this._debugPolygonBounds ||
      this._debugClipBounds ||
      this._debugGridBounds
    );
  }

  public get hasBoxDebugOverlay(): boolean {
    return this._debugBoxFreeRectangles || this._debugHeldFreeRectangles;
  }

  public get debugRenderKey(): number {
    return (
      (this._debugBoundingCircle ? 1 : 0) |
      (this._debugPolygonBounds ? 2 : 0) |
      (this._debugClipBounds ? 4 : 0) |
      (this._debugGridBounds ? 8 : 0) |
      (this._debugBoxFreeRectangles ? 16 : 0) |
      (this._debugHeldFreeRectangles ? 32 : 0) |
      (this._debugWireframe ? 64 : 0) |
      (this._debugDieCutWireframe ? 128 : 0) |
      (this._debugCutEdgeWireframe ? 256 : 0)
    );
  }

  public resetDebugOptions(enabled = true): void {
    this._debugBoundingCircle = enabled;
    this._debugPolygonBounds = enabled;
    this._debugClipBounds = enabled;
    this._debugGridBounds = enabled;
    this._debugBoxFreeRectangles = enabled;
    this._debugHeldFreeRectangles = enabled;
    this._debugWireframe = false;
    this._debugDieCutWireframe = false;
    this._debugCutEdgeWireframe = false;
  }

  public disableAllDebugOptions(): void {
    this._debugBoundingCircle = false;
    this._debugPolygonBounds = false;
    this._debugClipBounds = false;
    this._debugGridBounds = false;
    this._debugBoxFreeRectangles = false;
    this._debugHeldFreeRectangles = false;
    this._debugWireframe = false;
    this._debugDieCutWireframe = false;
    this._debugCutEdgeWireframe = false;
  }

  public get drawBoundings(): boolean {
    return this.hasTileDebugOverlay || this.hasBoxDebugOverlay;
  }
  public set drawBoundings(v: boolean) {
    this._debugBoundingCircle = v;
    this._debugPolygonBounds = v;
    this._debugClipBounds = v;
    this._debugGridBounds = v;
    this._debugBoxFreeRectangles = v;
    this._debugHeldFreeRectangles = v;
  }

  public get adjacentPiecesColor(): Color { return this._adjacentPiecesColor; }
  public set adjacentPiecesColor(v: Color) { this._adjacentPiecesColor = v; this.save(); }
}
