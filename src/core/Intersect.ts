import { Point } from './types';

function onSegment(p: Point, q: Point, r: Point): boolean {
  return (
    q.x <= Math.max(p.x, r.x) &&
    q.x >= Math.min(p.x, r.x) &&
    q.y <= Math.max(p.y, r.y) &&
    q.y >= Math.min(p.y, r.y)
  );
}

function orientation(p: Point, q: Point, r: Point): number {
  const val = (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
  if (Math.abs(val) < 1e-12) return 0;
  return val > 0 ? 1 : 2;
}

function doIntersect(p1: Point, q1: Point, p2: Point, q2: Point): boolean {
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, q2, q1)) return true;
  if (o3 === 0 && onSegment(p2, p1, q2)) return true;
  if (o4 === 0 && onSegment(p2, q1, q2)) return true;
  return false;
}

export class Intersect {
  public static segmentsIntersect(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
    if (Math.min(a1.x, a2.x) > Math.max(b1.x, b2.x)) return false;
    if (Math.min(b1.x, b2.x) > Math.max(a1.x, a2.x)) return false;
    if (Math.min(a1.y, a2.y) > Math.max(b1.y, b2.y)) return false;
    if (Math.min(b1.y, b2.y) > Math.max(a1.y, a2.y)) return false;

    return doIntersect(a1, a2, b1, b2);
  }

  public static pathsIntersect(p1: Point[], p2: Point[]): boolean {
    const length1 = p1.length;
    const length2 = p2.length;

    for (let i1 = 1; i1 < length1 - 2; i1++) {
      for (let i2 = 1; i2 < length2 - 2; i2++) {
        if (Intersect.segmentsIntersect(p1[i1], p1[i1 + 1], p2[i2], p2[i2 + 1])) {
          return true;
        }
      }
    }
    return false;
  }
}
