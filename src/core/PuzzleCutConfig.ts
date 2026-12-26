import { getPuzzleShapeById, PuzzleShapeId } from './PuzzleShapes';
import {
  StyleOption,
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodOnePoint,
  TilePathMethodWoodcut,
} from './TilePathMethod';
import { WHIMSY_THEMES } from './WhimsyShapes';

export interface PuzzleCutConfig {
  presetName?: string;
  methodName: string;
  pathXml: string;
  shapeId?: PuzzleShapeId;
}

const VALID_SHAPE_IDS: ReadonlySet<PuzzleShapeId> = new Set<PuzzleShapeId>([
  'rectangle',
  'circle',
  'oval',
  'rounded-rect',
  'hexagon',
  'octagon',
  'diamond',
  'heart',
  'star',
  'owl',
  'bear',
  'butterfly',
  'tree',
  'moon',
  'auto-alpha',
  'auto-cutout',
  'custom-svg',
]);

export function isValidPuzzleShapeId(value: unknown): value is PuzzleShapeId {
  return typeof value === 'string' && VALID_SHAPE_IDS.has(value as PuzzleShapeId);
}

export function formatPuzzleShapeLabel(shapeId: PuzzleShapeId): string {
  if (shapeId === 'auto-alpha') return 'Aus Bildtransparenz (Alpha)';
  if (shapeId === 'auto-cutout') return 'Freigestellt';
  if (shapeId === 'custom-svg') return 'Eigene SVG-Kontur';
  if (shapeId === 'rectangle') return 'Rechteck';
  return getPuzzleShapeById(shapeId)?.name ?? shapeId;
}

function findPresetNameInStyles(
  method: TilePathMethod,
  styles: readonly StyleOption[]
): string | undefined {
  const exact = styles.find((s) => s.method.equals(method));
  if (exact) return exact.name;
  if (method instanceof TilePathMethodWoodcut && method._whimsies && method._whimsyTheme !== 'mix') {
    const normalized = method.clone();
    normalized._whimsyTheme = 'mix';
    const match = styles.find((s) => s.method.equals(normalized));
    if (match) return match.name;
  }
  return undefined;
}

export function capturePuzzleCutConfig(
  method: TilePathMethod,
  shapeId?: PuzzleShapeId,
  stylesOverride?: readonly StyleOption[]
): PuzzleCutConfig {
  const pathXml = method.serializeXml();
  const presetName = stylesOverride
    ? findPresetNameInStyles(method, stylesOverride)
    : TilePathMethod.findStyleName(method, true);

  const config: PuzzleCutConfig = {
    methodName: method.name,
    pathXml,
  };
  if (presetName) {
    config.presetName = presetName;
  }
  if (shapeId && shapeId !== 'rectangle') {
    config.shapeId = shapeId;
  }
  return config;
}

export function parsePuzzleCutConfigMethod(config: PuzzleCutConfig | undefined): TilePathMethod | null {
  if (!config?.pathXml) return null;
  return TilePathMethod.deserializeXml(config.pathXml);
}

export function sanitizePuzzleCutConfig(raw: unknown): PuzzleCutConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  if (typeof src.pathXml !== 'string' || src.pathXml.length === 0 || src.pathXml.length > 4096) {
    return undefined;
  }
  const parsed = TilePathMethod.deserializeXml(src.pathXml);
  if (!parsed) return undefined;

  const clean: PuzzleCutConfig = {
    methodName: parsed.name,
    pathXml: parsed.serializeXml(),
  };
  if (typeof src.presetName === 'string' && src.presetName.trim().length > 0) {
    clean.presetName = src.presetName.trim().slice(0, 80);
  }
  if (isValidPuzzleShapeId(src.shapeId) && src.shapeId !== 'rectangle') {
    clean.shapeId = src.shapeId;
  }
  return clean;
}

function getWhimsyThemeName(themeId: string): string {
  return WHIMSY_THEMES.find((t) => t.id === themeId)?.name ?? themeId;
}

export function formatCutConfigSummary(config: PuzzleCutConfig): string {
  const parsed = parsePuzzleCutConfigMethod(config);
  let summary = config.presetName ? config.presetName : `Benutzerdefiniert (${config.methodName})`;

  if (parsed instanceof TilePathMethodWoodcut && parsed._whimsies) {
    const themeName = getWhimsyThemeName(parsed._whimsyTheme);
    if (!config.presetName) {
      summary += parsed._whimsyTheme !== 'mix' ? ` · Whimsies: ${themeName}` : ' · Whimsies';
    } else if (parsed._whimsyTheme !== 'mix') {
      summary += ` · ${themeName}`;
    }
  }

  if (config.shapeId && config.shapeId !== 'rectangle') {
    summary += ` · ${formatPuzzleShapeLabel(config.shapeId)}`;
  }

  return summary;
}

function pct(v: number): string {
  return `${Math.round(v * 100)} %`;
}

function rangePct(min: number, max: number): string {
  const a = Math.round(min * 100);
  const b = Math.round(max * 100);
  return a === b ? `${a} %` : `${a} – ${b} %`;
}

export function describeCutConfigParameters(config: PuzzleCutConfig): { label: string; value: string }[] {
  const parsed = parsePuzzleCutConfigMethod(config);
  const rows: { label: string; value: string }[] = [
    { label: 'Vorlage', value: config.presetName ?? 'Benutzerdefiniert' },
    { label: 'Algorithmus', value: parsed?.name ?? config.methodName },
  ];

  if (config.shapeId && config.shapeId !== 'rectangle') {
    rows.push({ label: 'Außenform', value: formatPuzzleShapeLabel(config.shapeId) });
  }

  if (parsed) {
    if (
      parsed instanceof TilePathMethodClassic ||
      parsed instanceof TilePathMethodWoodcut ||
      parsed instanceof TilePathMethodOnePoint
    ) {
      rows.push({ label: 'Nasengröße', value: pct(parsed._excess) });
      rows.push({ label: 'Unregelmäßigkeit', value: pct(parsed._variance) });
      rows.push({ label: 'Nasen-Versatz', value: pct(parsed._middle) });
      rows.push({ label: 'Nasenhöhe', value: rangePct(parsed._heightMin, parsed._heightMax) });
    }

    if (parsed instanceof TilePathMethodClassic) {
      rows.push({ label: 'Kopfbreite', value: rangePct(parsed._breadthMin, parsed._breadthMax) });
      rows.push({ label: 'Kopfhöhe', value: rangePct(parsed._breadthHeightMin, parsed._breadthHeightMax) });
      rows.push({ label: 'Einschnürung', value: rangePct(parsed._waistMin, parsed._waistMax) });
      rows.push({ label: 'Taillenhöhe', value: rangePct(parsed._waistHeightMin, parsed._waistHeightMax) });
      rows.push({ label: 'Fußbreite', value: rangePct(parsed._baseMin, parsed._baseMax) });
      rows.push({ label: 'Kantenwelle (Pos.)', value: rangePct(parsed._wingMin, parsed._wingMax) });
      rows.push({ label: 'Kantenwelle (Ausl.)', value: rangePct(parsed._flapMin, parsed._flapMax) });
    } else if (parsed instanceof TilePathMethodWoodcut) {
      rows.push({ label: 'Kopfbreite', value: rangePct(parsed._breadthMin, parsed._breadthMax) });
      rows.push({ label: 'Einschnürung', value: rangePct(parsed._waistMin, parsed._waistMax) });
      rows.push({ label: 'Haken-Schwung', value: pct(parsed._curl) });
      rows.push({ label: 'Doppel-Öhrchen', value: pct(parsed._doubleChance) });
      rows.push({ label: 'Ohne Öhrchen', value: pct(parsed._flatChance) });
      rows.push({ label: 'Kanten-Schwung', value: pct(parsed._wave) });
      rows.push({
        label: 'Figurenteile (Whimsies)',
        value: parsed._whimsies ? `Ja (${getWhimsyThemeName(parsed._whimsyTheme)})` : 'Nein',
      });
    }

    if (
      parsed instanceof TilePathMethodClassic ||
      parsed instanceof TilePathMethodWoodcut ||
      parsed instanceof TilePathMethodOnePoint
    ) {
      rows.push({
        label: 'Kanten-Abrundung',
        value: parsed._interpolations === 0 ? '0 (Eckig)' : String(parsed._interpolations),
      });
    }
  }

  return rows;
}
