import { Color, rgba } from './types';

export type BackgroundPresetId =
  | 'felt-slate'
  | 'felt-green'
  | 'felt-petrol'
  | 'linen-warm'
  | 'wood-oak'
  | 'wood-walnut'
  | 'solid';

export type BackgroundKind = 'felt' | 'linen' | 'wood' | 'solid';
export type BackgroundTone = 'dark' | 'medium' | 'light' | 'custom';

export interface BackgroundPreset {
  id: BackgroundPresetId;
  label: string;
  description: string;
  kind: BackgroundKind;
  tone: BackgroundTone;
  baseColor: Color;
  /** CSS preview background for UI swatches */
  swatchCss: string;
  /** World-space size (px) of one repeating tile */
  tileWorldSize: number;
}

export const DEFAULT_BACKGROUND_PRESET: BackgroundPresetId = 'felt-slate';

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  {
    id: 'felt-slate',
    label: 'Schiefer-Filz',
    description: 'Dunkle, ruhige Filzmatte – ideal für helle und bunte Motive',
    kind: 'felt',
    tone: 'dark',
    baseColor: rgba(58, 65, 76, 255),
    swatchCss: 'radial-gradient(circle at 35% 30%, #485160, #2f3540)',
    tileWorldSize: 320,
  },
  {
    id: 'felt-green',
    label: 'Filz Grün',
    description: 'Klassische Spieltisch-Unterlage in Tannengrün',
    kind: 'felt',
    tone: 'dark',
    baseColor: rgba(45, 76, 64, 255),
    swatchCss: 'radial-gradient(circle at 35% 30%, #396050, #233d33)',
    tileWorldSize: 320,
  },
  {
    id: 'felt-petrol',
    label: 'Filz Petrol',
    description: 'Tiefes, gedämpftes Petrol – angenehm für warme Motive',
    kind: 'felt',
    tone: 'dark',
    baseColor: rgba(44, 70, 84, 255),
    swatchCss: 'radial-gradient(circle at 35% 30%, #375769, #223844)',
    tileWorldSize: 320,
  },
  {
    id: 'linen-warm',
    label: 'Leinen Sand',
    description: 'Helles, farbneutrales Leinen – starker Kontrast für dunkle Motive',
    kind: 'linen',
    tone: 'light',
    baseColor: rgba(206, 199, 187, 255),
    swatchCss: 'radial-gradient(circle at 35% 30%, #dbd4c8, #bcb4a6)',
    tileWorldSize: 260,
  },
  {
    id: 'wood-oak',
    label: 'Eiche Hell',
    description: 'Warmer Holztisch mit dezenter, ruhiger Maserung',
    kind: 'wood',
    tone: 'medium',
    baseColor: rgba(186, 159, 126, 255),
    swatchCss: 'linear-gradient(180deg, #c7ac8a 0%, #b59773 50%, #c1a37e 100%)',
    tileWorldSize: 520,
  },
  {
    id: 'wood-walnut',
    label: 'Nussbaum',
    description: 'Dunkler, wohnlicher Holztisch mit weicher Maserung',
    kind: 'wood',
    tone: 'dark',
    baseColor: rgba(88, 69, 55, 255),
    swatchCss: 'linear-gradient(180deg, #655041 0%, #524033 50%, #5d493a 100%)',
    tileWorldSize: 520,
  },
  {
    id: 'solid',
    label: 'Einfarbig',
    description: 'Frei wählbare Hintergrundfarbe ohne Struktur',
    kind: 'solid',
    tone: 'custom',
    baseColor: rgba(164, 164, 169, 255),
    swatchCss: 'linear-gradient(135deg, #a4a4a9, #8d8d94)',
    tileWorldSize: 256,
  },
];

const PRESET_BY_ID = new Map<BackgroundPresetId, BackgroundPreset>(
  BACKGROUND_PRESETS.map((p) => [p.id, p])
);

export function isValidBackgroundPresetId(value: unknown): value is BackgroundPresetId {
  return typeof value === 'string' && PRESET_BY_ID.has(value as BackgroundPresetId);
}

export function getBackgroundPreset(id: BackgroundPresetId): BackgroundPreset {
  return PRESET_BY_ID.get(id) ?? PRESET_BY_ID.get(DEFAULT_BACKGROUND_PRESET)!;
}

export interface ImageColorStats {
  /** Average perceived luminance in [0, 1] */
  meanLuminance: number;
  /** Average red, green, blue channels in [0, 1] */
  meanR: number;
  meanG: number;
  meanB: number;
  /** Fraction of dark pixels (luma < 0.25) in [0, 1] */
  darkRatio: number;
  /** Fraction of bright pixels (luma > 0.75) in [0, 1] */
  brightRatio: number;
}

/**
 * Computes luminance & color statistics from RGBA pixel data (Uint8ClampedArray / Uint8Array).
 */
export function computeImageColorStats(rgbaData: Uint8ClampedArray | Uint8Array): ImageColorStats {
  const pixelCount = Math.floor(rgbaData.length / 4);
  if (pixelCount <= 0) {
    return {
      meanLuminance: 0.5,
      meanR: 0.5,
      meanG: 0.5,
      meanB: 0.5,
      darkRatio: 0,
      brightRatio: 0,
    };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLuma = 0;
  let darkCount = 0;
  let brightCount = 0;
  let validCount = 0;

  for (let i = 0; i < rgbaData.length; i += 4) {
    const a = rgbaData[i + 3];
    if (a < 16) continue;
    const r = rgbaData[i] / 255;
    const g = rgbaData[i + 1] / 255;
    const b = rgbaData[i + 2] / 255;
    // Rec. 709 perceived luminance
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumR += r;
    sumG += g;
    sumB += b;
    sumLuma += luma;
    if (luma < 0.25) darkCount++;
    else if (luma > 0.75) brightCount++;
    validCount++;
  }

  if (validCount === 0) {
    return {
      meanLuminance: 0.5,
      meanR: 0.5,
      meanG: 0.5,
      meanB: 0.5,
      darkRatio: 0,
      brightRatio: 0,
    };
  }

  return {
    meanLuminance: sumLuma / validCount,
    meanR: sumR / validCount,
    meanG: sumG / validCount,
    meanB: sumB / validCount,
    darkRatio: darkCount / validCount,
    brightRatio: brightCount / validCount,
  };
}

/**
 * Recommends a contrasting background surface preset for a puzzle image based on its color stats.
 */
export function recommendBackgroundPreset(stats: ImageColorStats): BackgroundPresetId {
  const { meanLuminance, meanR, meanG, meanB, darkRatio, brightRatio } = stats;

  // Very dark motif (e.g., night sky, dark forest, chiaroscuro painting) -> light warm linen
  if (meanLuminance < 0.36 || (meanLuminance < 0.43 && darkRatio > 0.45)) {
    return 'linen-warm';
  }

  // Bright motif (e.g., snow, bright sky, pastel illustration) -> dark slate or petrol felt
  if (meanLuminance > 0.62 || (meanLuminance > 0.56 && brightRatio > 0.42)) {
    // Warm bright images look great on deep petrol; cool/neutral bright images on slate
    const warmth = meanR - meanB;
    return warmth > 0.09 ? 'felt-petrol' : 'felt-slate';
  }

  // Medium-dark motif -> warm light oak for gentle contrast
  if (meanLuminance < 0.48) {
    // If image itself is very warm/brownish, use neutral light linen instead of oak
    const isWarmBrown = meanR > meanG + 0.05 && meanG > meanB + 0.05;
    return isWarmBrown ? 'linen-warm' : 'wood-oak';
  }

  // Balanced medium motif -> choose a complementary dark felt
  const greenDominance = meanG - Math.max(meanR, meanB);
  if (greenDominance > 0.04) {
    // Green landscapes/forests pop better against slate than green felt
    return 'felt-slate';
  }
  const warmth = meanR - meanB;
  if (warmth > 0.08) {
    // Warm sunsets/terracotta pop nicely against classic green or petrol felt
    return 'felt-petrol';
  }
  return 'felt-green';
}

/**
 * Samples an HTMLImageElement or HTMLCanvasElement on a small offscreen canvas
 * and recommends the best contrasting background preset.
 */
export function recommendBackgroundPresetForImage(
  source: HTMLImageElement | HTMLCanvasElement
): { presetId: BackgroundPresetId; stats: ImageColorStats } {
  const sampleSize = 64;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      presetId: DEFAULT_BACKGROUND_PRESET,
      stats: {
        meanLuminance: 0.5,
        meanR: 0.5,
        meanG: 0.5,
        meanB: 0.5,
        darkRatio: 0,
        brightRatio: 0,
      },
    };
  }
  ctx.drawImage(source, 0, 0, sampleSize, sampleSize);
  const imgData = ctx.getImageData(0, 0, sampleSize, sampleSize);
  const stats = computeImageColorStats(imgData.data);
  return {
    presetId: recommendBackgroundPreset(stats),
    stats,
  };
}
