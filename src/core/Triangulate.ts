import earcut from 'earcut';
import { Point } from './types';

export type IndexArray = Uint16Array | Uint32Array;

export interface IndexedTriangulation {
  vertices: Float32Array;
  indices: IndexArray;
}

export function triangulateVertices(vertices: Float32Array, holeIndices?: ArrayLike<number>): IndexArray {
  const vertCount = vertices.length >>> 1;
  if (vertCount < 3) return new Uint16Array(0);

  const raw = earcut(vertices, holeIndices, 2);
  const indices: IndexArray = vertCount > 65535
    ? new Uint32Array(raw.length)
    : new Uint16Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    indices[i] = raw[i];
  }
  return indices;
}

export function triangulatePolygonIndexed(
  points: readonly Point[],
  holeIndices?: ArrayLike<number>
): IndexedTriangulation {
  const vertices = new Float32Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    vertices[i * 2] = points[i].x;
    vertices[i * 2 + 1] = points[i].y;
  }
  return {
    vertices,
    indices: triangulateVertices(vertices, holeIndices),
  };
}

export function buildTriangleWireframeIndices(
  triIndices: IndexArray,
  useUint32 = triIndices instanceof Uint32Array
): IndexArray {
  const triCount = Math.floor(triIndices.length / 3);
  const lineIndices: IndexArray = useUint32
    ? new Uint32Array(triCount * 6)
    : new Uint16Array(triCount * 6);
  for (let t = 0; t < triCount; t++) {
    const src = t * 3;
    const dst = t * 6;
    const a = triIndices[src];
    const b = triIndices[src + 1];
    const c = triIndices[src + 2];
    lineIndices[dst] = a;
    lineIndices[dst + 1] = b;
    lineIndices[dst + 2] = b;
    lineIndices[dst + 3] = c;
    lineIndices[dst + 4] = c;
    lineIndices[dst + 5] = a;
  }
  return lineIndices;
}
