import { Circle, Point } from './types';

export class BoundingCircle {
  /**
   * Easy bounding circle (exact) by Jon Rokne from "Graphics Gems II"
   */
  public static compute(vertices: Point[]): Circle {
    const k = vertices.length;
    if (k === 0) return { m: { x: 0, y: 0 }, r: 0 };
    if (k === 1) return { m: { x: vertices[0].x, y: vertices[0].y }, r: 0 };

    let p1 = vertices[0];
    let p2 = vertices[0];
    let p3 = vertices[0];
    let pi = 0;
    let qi = 0;

    let ymin = -Infinity;
    for (let i = 0; i < k; i++) {
      const v = vertices[i];
      if (v.y > ymin) {
        ymin = v.y;
        pi = i;
        p1 = v;
      }
    }

    let px = p1.x;
    let py = p1.y;

    let dotMax = -Infinity;
    for (let i = 0; i < k; i++) {
      if (i === pi) continue;
      const v = vertices[i];
      const dx0 = v.x - px;
      const dy0 = v.y - py;
      const len = Math.sqrt(dx0 * dx0 + dy0 * dy0);
      if (len < 1e-12) continue;
      const dot = Math.abs(dx0) / len;
      if (dot > dotMax) {
        dotMax = dot;
        p2 = v;
        qi = i;
      }
    }

    let qx = p2.x;
    let qy = p2.y;
    let rx = 0;
    let ry = 0;

    for (let i = 0; i < k; i++) {
      dotMax = -Infinity;
      for (let j = 0; j < k; j++) {
        if (j === pi || j === qi) continue;
        const v = vertices[j];
        const dx0 = px - v.x;
        const dy0 = py - v.y;
        const dx1 = qx - v.x;
        const dy1 = qy - v.y;
        const denom = Math.sqrt(dx0 * dx0 + dy0 * dy0) * Math.sqrt(dx1 * dx1 + dy1 * dy1);
        if (denom < 1e-12) continue;
        const dot = (dx0 * dx1 + dy0 * dy1) / denom;
        if (dot > dotMax) {
          dotMax = dot;
          p3 = v;
        }
      }

      rx = p3.x;
      ry = p3.y;

      if (dotMax < 0) {
        const dx0 = px - qx;
        const dy0 = py - qy;
        const cx = (px + qx) / 2;
        const cy = (py + qy) / 2;
        const radius = Math.sqrt((dx0 * dx0) / 4 + (dy0 * dy0) / 4);
        return { m: { x: cx, y: cy }, r: radius };
      }

      {
        const dx0 = rx - px;
        const dy0 = ry - py;
        const dx1 = qx - px;
        const dy1 = qy - py;
        const denom = Math.sqrt(dx0 * dx0 + dy0 * dy0) * Math.sqrt(dx1 * dx1 + dy1 * dy1);
        const dot = denom > 1e-12 ? (dx0 * dx1 + dy0 * dy1) / denom : 0;
        if (dot < 0) {
          p1 = p3;
          px = rx;
          py = ry;
          continue;
        }
      }

      {
        const dx0 = px - qx;
        const dy0 = py - qy;
        const dx1 = rx - qx;
        const dy1 = ry - qy;
        const denom = Math.sqrt(dx0 * dx0 + dy0 * dy0) * Math.sqrt(dx1 * dx1 + dy1 * dy1);
        const dot = denom > 1e-12 ? (dx0 * dx1 + dy0 * dy1) / denom : 0;
        if (dot < 0) {
          p2 = p3;
          qx = rx;
          qy = ry;
          continue;
        }
      }

      break;
    }

    const mPQx = (px + qx) / 2;
    const mPQy = (py + qy) / 2;
    const mQRx = (qx + rx) / 2;
    const mQRy = (qy + ry) / 2;

    const numer = -(-mPQy * ry + mPQy * qy + mQRy * ry - mQRy * qy - mPQx * rx + mPQx * qx + mQRx * rx - mQRx * qx);
    const denom = -qx * ry + px * ry - px * qy + qy * rx - py * rx + py * qx;

    if (Math.abs(denom) < 1e-12) {
      const dx0 = px - qx;
      const dy0 = py - qy;
      return { m: { x: (px + qx) / 2, y: (py + qy) / 2 }, r: Math.sqrt(dx0 * dx0 + dy0 * dy0) / 2 };
    }

    const t = numer / denom;
    const cx = -t * (qy - py) + mPQx;
    const cy = t * (qx - px) + mPQy;
    const dx0 = cx - px;
    const dy0 = cy - py;
    const radius = Math.sqrt(dx0 * dx0 + dy0 * dy0);

    return { m: { x: cx, y: cy }, r: radius };
  }
}
