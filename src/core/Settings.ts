import { Color, rgba } from './types';

const STORAGE_KEY = 'JigsawWeb.Settings.v1';

interface PersistedSettings {
  backColor: Color;
  showCutLines: boolean;
  boxColors: Color[];
  moveTilesToGrid: boolean;
  rotateTiles: boolean;
  drawBoundings: boolean;
  adjacentPiecesColor: Color;
}

export class Settings {
  private static _instance = new Settings();
  public static get instance(): Settings {
    return Settings._instance;
  }

  private _backColor: Color = rgba(164, 164, 169, 100);
  private _showCutLines = true;
  private _boxColors: Color[] = [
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
  private _moveTilesToGrid = true;
  private _rotateTiles = true;
  private _drawBoundings = false;
  private _adjacentPiecesColor: Color = rgba(255, 0, 255, 31);

  public readonly minimumPieceResolution = 50;
  public readonly mediumPieceResolution = 100;
  public readonly goodPieceResolution = 150;
  public readonly defaultPieceResolution = 180;
  public readonly maxPieces = 5000;

  private constructor() {
    this.load();
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw) as Partial<PersistedSettings>;
      if (data.backColor) this._backColor = data.backColor;
      if (typeof data.showCutLines === 'boolean') this._showCutLines = data.showCutLines;
      if (Array.isArray(data.boxColors) && data.boxColors.length === 9) {
        this._boxColors = data.boxColors;
      }
      if (typeof data.moveTilesToGrid === 'boolean') this._moveTilesToGrid = data.moveTilesToGrid;
      if (typeof data.rotateTiles === 'boolean') this._rotateTiles = data.rotateTiles;
      if (typeof data.drawBoundings === 'boolean') this._drawBoundings = data.drawBoundings;
      if (data.adjacentPiecesColor) this._adjacentPiecesColor = data.adjacentPiecesColor;
    } catch {
      // ignore invalid storage
    }
  }

  private save(): void {
    try {
      const data: PersistedSettings = {
        backColor: this._backColor,
        showCutLines: this._showCutLines,
        boxColors: this._boxColors,
        moveTilesToGrid: this._moveTilesToGrid,
        rotateTiles: this._rotateTiles,
        drawBoundings: this._drawBoundings,
        adjacentPiecesColor: this._adjacentPiecesColor,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage quota errors
    }
  }

  public get backColor(): Color { return this._backColor; }
  public set backColor(v: Color) { this._backColor = v; this.save(); }

  public get showCutLines(): boolean { return this._showCutLines; }
  public set showCutLines(v: boolean) { this._showCutLines = v; this.save(); }

  public getBoxColor(boxIndex: number): Color {
    return this._boxColors[boxIndex - 1] ?? rgba(128, 128, 128, 31);
  }

  public setBoxColor(boxIndex: number, color: Color): void {
    if (boxIndex >= 1 && boxIndex <= 9) {
      this._boxColors[boxIndex - 1] = color;
      this.save();
    }
  }

  public get moveTilesToGrid(): boolean { return this._moveTilesToGrid; }
  public set moveTilesToGrid(v: boolean) { this._moveTilesToGrid = v; this.save(); }

  public get rotateTiles(): boolean { return this._rotateTiles; }
  public set rotateTiles(v: boolean) { this._rotateTiles = v; this.save(); }

  public get drawBoundings(): boolean { return this._drawBoundings; }
  public set drawBoundings(v: boolean) { this._drawBoundings = v; this.save(); }

  public get adjacentPiecesColor(): Color { return this._adjacentPiecesColor; }
  public set adjacentPiecesColor(v: Color) { this._adjacentPiecesColor = v; this.save(); }
}
