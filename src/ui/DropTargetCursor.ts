import { getBoxLabel, MAX_BOX_COUNT } from '../core/Box';
import { Color, isLightColor } from '../core/types';

function clampChannel(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Builds the raw 32x32 SVG markup for the drop-target cursor:
 * a crisp pointer arrow at (2, 2) with a thin black outline paired with a
 * colored circular badge showing the target box number (0-9) and yellow ring.
 */
export function buildDropTargetCursorSvg(boxId: number, color: Color): string {
  const r = clampChannel(color.r);
  const g = clampChannel(color.g);
  const b = clampChannel(color.b);
  const textColor = isLightColor({ r, g, b, a: 255 }) ? '#181c24' : '#ffffff';
  const label = getBoxLabel(Math.max(0, Math.min(MAX_BOX_COUNT, Math.trunc(boxId))));

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<path d="M2 2 L2 18 L6.2 14.3 L9.2 20.5 L11.7 19.3 L8.7 13.1 L14 13.1 Z" ` +
    `fill="#ffffff" stroke="#000000" stroke-width="0.9" stroke-linejoin="round"/>` +
    `<circle cx="21.5" cy="21.5" r="9.7" fill="#141820" fill-opacity="0.78"/>` +
    `<circle cx="21.5" cy="21.5" r="8.1" fill="rgb(${r},${g},${b})" stroke="#ffd54f" stroke-width="1.8"/>` +
    `<text x="21.5" y="25.5" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" ` +
    `font-size="11" font-weight="700" fill="${textColor}">${label}</text>` +
    `</svg>`
  );
}

/**
 * Builds a CSS `cursor` value using a data-URI SVG with hotspot at the pointer tip (2, 2).
 */
export function buildDropTargetCursorCss(boxId: number, color: Color): string {
  const svg = buildDropTargetCursorSvg(boxId, color);
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 2 2, default`;
}
