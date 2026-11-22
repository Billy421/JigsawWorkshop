import { Point } from './types';

function lin(t: number, p0: Point, p1: Point): Point {
  return {
    x: p0.x + t * (p1.x - p0.x),
    y: p0.y + t * (p1.y - p0.y),
  };
}

export class Bezier {
  public static cubic(t: number, p0: Point, p1: Point, p2: Point, p3: Point): Point {
    const q0 = lin(t, p0, p1);
    const q1 = lin(t, p1, p2);
    const q2 = lin(t, p2, p3);

    const r0 = lin(t, q0, q1);
    const r1 = lin(t, q1, q2);

    return lin(t, r0, r1);
  }

  public static end(l: number, p0: Point, p1: Point): Point {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    return { x: p0.x + dx * l, y: p0.y + dy * l };
  }

  public static mid(l: number, p0: Point, p1: Point, p2: Point): [Point, Point] {
    const dx01 = p1.x - p0.x;
    const dy01 = p1.y - p0.y;

    const dx12 = p2.x - p1.x;
    const dy12 = p2.y - p1.y;

    const q0: Point = { x: p1.x - (dx01 + dx12) * l, y: p1.y - (dy01 + dy12) * l };
    const q1: Point = { x: p1.x + (dx01 + dx12) * l, y: p1.y + (dy01 + dy12) * l };
    return [q0, q1];
  }
}
