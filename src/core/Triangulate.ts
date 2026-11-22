import earcut from 'earcut';
import { Point, Triangle } from './types';

export function triangulatePolygon(points: Point[]): Triangle[] {
  const flat: number[] = new Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    flat[i * 2] = points[i].x;
    flat[i * 2 + 1] = points[i].y;
  }

  const indices = earcut(flat);
  const triangles: Triangle[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const p0 = points[indices[i]];
    const p1 = points[indices[i + 1]];
    const p2 = points[indices[i + 2]];
    triangles.push({ points: [p0, p1, p2] });
  }
  return triangles;
}
