import { createTaskYielder, ProgressCallback } from './AsyncTask';
import { Box, DEFAULT_BOX_COUNT } from './Box';
import { Intersect } from './Intersect';
import type { JigsawInitData, PuzzleImageSource } from './Jigsaw';
import { Tile } from './Tile';
import { TileGroup } from './TileGroup';
import { TilePathMethod, TilePathMethodWoodcut } from './TilePathMethod';
import { buildWhimsyJigsawData, buildWhimsyJigsawDataAsync } from './WhimsyFactory';
import { Matrix2D, Point, Rect } from './types';

function fisherYatesShuffle<T>(arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

export function buildNewJigsawData(
  name: string,
  image: PuzzleImageSource,
  nx: number,
  ny: number,
  moveToGrid = true,
  rotate = true,
  shuffle = true,
  outline?: Point[] | null
): JigsawInitData {
  const method = TilePathMethod.current;
  if ((method instanceof TilePathMethodWoodcut && method._whimsies) || (outline && outline.length >= 3)) {
    return buildWhimsyJigsawData(name, image, nx, ny, method, moveToGrid, rotate, shuffle, outline);
  }
  const imgW = ('naturalWidth' in image && image.naturalWidth) || image.width;
  const imgH = ('naturalHeight' in image && image.naturalHeight) || image.height;
  const actualNy = ny <= 0 ? Math.max(1, Math.trunc((nx * imgH) / imgW)) : ny;
  const w = Math.trunc(imgW / nx);
  const h = Math.trunc(imgH / actualNy);
  const dw = Math.trunc((w / 2) * method.excess);
  const dh = Math.trunc((h / 2) * method.excess);

  const tiles: Tile[] = [];
  const tileGroups: TileGroup[] = [];

  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const tile = new Tile();
      const group = new TileGroup();
      group.addTile(tile);
      tiles.push(tile);
      tileGroups.push(group);
    }
  }

  const order: [number, number][] = [];
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      order.push([x, y]);
    }
  }

  if (shuffle) {
    fisherYatesShuffle(order);
  }

  // Rotate
  for (let i = 0; i < tiles.length; i++) {
    if (rotate) {
      const angle = (Math.floor(Math.random() * 32) * 360) / 32;
      tiles[i].tileGroup.rotate(dw + w / 2, dh + h / 2, angle);
    }
  }

  // Position
  if (moveToGrid) {
    const dx = w + 2 * dw + Math.trunc(w / 4);
    const dy = h + 2 * dh + Math.trunc(h / 4);
    for (let i = 0; i < tiles.length; i++) {
      const [gx, gy] = order[i];
      tiles[i].tileGroup.move(dw + dw + gx * dx, dh + dh + gy * dy);
    }
  } else {
    const tilesOrder = [...tiles];
    if (shuffle) {
      fisherYatesShuffle(tilesOrder);
    }
    for (const tile of tilesOrder) {
      tile.tileGroup.move(
        Math.floor(Math.random() * (imgW / 2)),
        Math.floor(Math.random() * (imgH / 2))
      );
    }
  }

  // Neighborhood
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      const tile = tiles[i];
      if (x > 0) tile.left = tiles[i - 1];
      if (y > 0) tile.top = tiles[i - nx];
      if (x < nx - 1) tile.right = tiles[i + 1];
      if (y < actualNy - 1) tile.bottom = tiles[i + nx];
    }
  }

  // Vertices
  const sPoints: Point[][] = [];
  for (let sy = 0; sy <= actualNy; sy++) {
    const row: Point[] = [];
    for (let sx = 0; sx <= nx; sx++) {
      const vx = sx === 0 || sx === nx ? 0 : Math.trunc((Math.random() * method.variance * 2 - method.variance) * dw);
      const vy = sy === 0 || sy === actualNy ? 0 : Math.trunc((Math.random() * method.variance * 2 - method.variance) * dh);
      row.push({ x: vx, y: vy });
    }
    sPoints.push(row);
  }

  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const tile = tiles[y * nx + x];
      const tl = sPoints[y][x];
      const bl = sPoints[y + 1][x];
      const tr = sPoints[y][x + 1];
      const br = sPoints[y + 1][x + 1];

      tile.topLeft = { x: dw + tl.x, y: dh + tl.y };
      tile.bottomLeft = { x: dw + bl.x, y: dh + bl.y + h };
      tile.bottomRight = { x: dw + br.x + w, y: dh + br.y + h };
      tile.topRight = { x: dw + tr.x + w, y: dh + tr.y };
    }
  }

  // Vertical paths
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      const tile = tiles[i];

      if (x === nx - 1) {
        tile.rightPath = [tile.topRight, tile.bottomRight];
      } else {
        tile.rightPath = method.getPath(tile.topRight, tile.bottomRight, w, h, dw, dh, true);
      }

      if (x === 0) {
        tile.leftPath = [tile.bottomLeft, tile.topLeft];
      } else {
        const rp = tiles[i - 1].rightPath;
        tile.leftPath = new Array(rp.length);
        for (let t = 0; t < rp.length; t++) {
          const p = rp[rp.length - t - 1];
          tile.leftPath[t] = { x: p.x - w, y: p.y };
        }
      }
    }
  }

  // Horizontal paths
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      const tile = tiles[i];

      if (y === actualNy - 1) {
        tile.bottomPath = [tile.bottomRight, tile.bottomLeft];
      } else {
        let bottomPath: Point[];
        let intersects = false;
        let guard = 0;
        do {
          guard++;
          bottomPath = method.getPath(tile.bottomRight, tile.bottomLeft, w, h, dw, dh, false);
          intersects = Intersect.pathsIntersect(bottomPath, tile.leftPath);
          if (!intersects) intersects = Intersect.pathsIntersect(bottomPath, tile.rightPath);
          if (!intersects) {
            const topPath: Point[] = new Array(bottomPath.length);
            for (let t = 0; t < bottomPath.length; t++) {
              const p = bottomPath[bottomPath.length - t - 1];
              topPath[t] = { x: p.x, y: p.y - h };
            }
            const bottomTile = tiles[i + nx];
            intersects = Intersect.pathsIntersect(topPath, bottomTile.leftPath);
            if (!intersects) intersects = Intersect.pathsIntersect(topPath, bottomTile.rightPath);
          }
        } while (intersects && guard < 50);
        tile.bottomPath = bottomPath;
      }

      if (y === 0) {
        tile.topPath = [tile.topLeft, tile.topRight];
      } else {
        const bp = tiles[i - nx].bottomPath;
        tile.topPath = new Array(bp.length);
        for (let t = 0; t < bp.length; t++) {
          const p = bp[bp.length - t - 1];
          tile.topPath[t] = { x: p.x, y: p.y - h };
        }
      }
    }
  }

  // Dimensions
  const isWoodFinish = method instanceof TilePathMethodWoodcut;
  const tileW = w + 2 * dw;
  const tileH = h + 2 * dh;
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const tile = tiles[y * nx + x];
      const portion: Rect = { x: x * w, y: y * h, width: w, height: h };
      if (x > 0) { portion.x -= dw; portion.width += dw; }
      if (y > 0) { portion.y -= dh; portion.height += dh; }
      if (x < nx - 1) portion.width += dw;
      if (y < actualNy - 1) portion.height += dh;

      const destination: Rect = {
        x: x > 0 ? 0 : dw,
        y: y > 0 ? 0 : dh,
        width: portion.width,
        height: portion.height,
      };
      tile.isWoodFinish = isWoodFinish;
      tile.setDimensions(tileW, tileH, portion, destination);
      tile.triangulate();
    }
  }

  const boxes: Box[] = [];
  const d = (w + h) / 2;
  for (let i = 1; i <= DEFAULT_BOX_COUNT; i++) {
    boxes.push(new Box(i, d));
  }

  const baseName = name.replace(/\.[^.]+$/, '') + '.jgw';
  return {
    filename: baseName,
    pictureName: name,
    nx,
    ny: actualNy,
    width: w,
    height: h,
    matrix: new Matrix2D(),
    tileGroups,
    boxes,
    image,
  };
}

export async function buildNewJigsawDataAsync(
  name: string,
  image: PuzzleImageSource,
  nx: number,
  ny: number,
  moveToGrid = true,
  rotate = true,
  shuffle = true,
  outline?: Point[] | null,
  onProgress?: ProgressCallback
): Promise<JigsawInitData> {
  const method = TilePathMethod.current;
  if ((method instanceof TilePathMethodWoodcut && method._whimsies) || (outline && outline.length >= 3)) {
    return buildWhimsyJigsawDataAsync(name, image, nx, ny, method, moveToGrid, rotate, shuffle, outline, onProgress);
  }
  const imgW = ('naturalWidth' in image && image.naturalWidth) || image.width;
  const imgH = ('naturalHeight' in image && image.naturalHeight) || image.height;
  const actualNy = ny <= 0 ? Math.max(1, Math.trunc((nx * imgH) / imgW)) : ny;
  const total = nx * actualNy;
  onProgress?.(0, total);

  const w = Math.trunc(imgW / nx);
  const h = Math.trunc(imgH / actualNy);
  const dw = Math.trunc((w / 2) * method.excess);
  const dh = Math.trunc((h / 2) * method.excess);

  const yielder = createTaskYielder(40);
  const tiles: Tile[] = [];
  const tileGroups: TileGroup[] = [];

  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const tile = new Tile();
      const group = new TileGroup();
      group.addTile(tile);
      tiles.push(tile);
      tileGroups.push(group);
    }
  }

  const order: [number, number][] = [];
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      order.push([x, y]);
    }
  }

  if (shuffle) {
    fisherYatesShuffle(order);
  }

  for (let i = 0; i < tiles.length; i++) {
    if (rotate) {
      const angle = (Math.floor(Math.random() * 32) * 360) / 32;
      tiles[i].tileGroup.rotate(dw + w / 2, dh + h / 2, angle);
    }
  }

  if (moveToGrid) {
    const dx = w + 2 * dw + Math.trunc(w / 4);
    const dy = h + 2 * dh + Math.trunc(h / 4);
    for (let i = 0; i < tiles.length; i++) {
      const [gx, gy] = order[i];
      tiles[i].tileGroup.move(dw + dw + gx * dx, dh + dh + gy * dy);
    }
  } else {
    const tilesOrder = [...tiles];
    if (shuffle) {
      fisherYatesShuffle(tilesOrder);
    }
    for (const tile of tilesOrder) {
      tile.tileGroup.move(
        Math.floor(Math.random() * (imgW / 2)),
        Math.floor(Math.random() * (imgH / 2))
      );
    }
  }

  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      const tile = tiles[i];
      if (x > 0) tile.left = tiles[i - 1];
      if (y > 0) tile.top = tiles[i - nx];
      if (x < nx - 1) tile.right = tiles[i + 1];
      if (y < actualNy - 1) tile.bottom = tiles[i + nx];
    }
  }

  const sPoints: Point[][] = [];
  for (let sy = 0; sy <= actualNy; sy++) {
    const row: Point[] = [];
    for (let sx = 0; sx <= nx; sx++) {
      const vx = sx === 0 || sx === nx ? 0 : Math.trunc((Math.random() * method.variance * 2 - method.variance) * dw);
      const vy = sy === 0 || sy === actualNy ? 0 : Math.trunc((Math.random() * method.variance * 2 - method.variance) * dh);
      row.push({ x: vx, y: vy });
    }
    sPoints.push(row);
  }

  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const tile = tiles[y * nx + x];
      const tl = sPoints[y][x];
      const bl = sPoints[y + 1][x];
      const tr = sPoints[y][x + 1];
      const br = sPoints[y + 1][x + 1];

      tile.topLeft = { x: dw + tl.x, y: dh + tl.y };
      tile.bottomLeft = { x: dw + bl.x, y: dh + bl.y + h };
      tile.bottomRight = { x: dw + br.x + w, y: dh + br.y + h };
      tile.topRight = { x: dw + tr.x + w, y: dh + tr.y };
    }
  }

  // Vertical paths (0% -> 20%)
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      const tile = tiles[i];

      if (x === nx - 1) {
        tile.rightPath = [tile.topRight, tile.bottomRight];
      } else {
        tile.rightPath = method.getPath(tile.topRight, tile.bottomRight, w, h, dw, dh, true);
      }

      if (x === 0) {
        tile.leftPath = [tile.bottomLeft, tile.topLeft];
      } else {
        const rp = tiles[i - 1].rightPath;
        tile.leftPath = new Array(rp.length);
        for (let t = 0; t < rp.length; t++) {
          const p = rp[rp.length - t - 1];
          tile.leftPath[t] = { x: p.x - w, y: p.y };
        }
      }
      if ((i & 31) === 31 && (await yielder.maybeYield())) {
        onProgress?.(Math.floor((i + 1) * 0.2), total);
      }
    }
  }

  // Horizontal paths (20% -> 50%)
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      const tile = tiles[i];

      if (y === actualNy - 1) {
        tile.bottomPath = [tile.bottomRight, tile.bottomLeft];
      } else {
        let bottomPath: Point[];
        let intersects = false;
        let guard = 0;
        do {
          guard++;
          bottomPath = method.getPath(tile.bottomRight, tile.bottomLeft, w, h, dw, dh, false);
          intersects = Intersect.pathsIntersect(bottomPath, tile.leftPath);
          if (!intersects) intersects = Intersect.pathsIntersect(bottomPath, tile.rightPath);
          if (!intersects) {
            const topPath: Point[] = new Array(bottomPath.length);
            for (let t = 0; t < bottomPath.length; t++) {
              const p = bottomPath[bottomPath.length - t - 1];
              topPath[t] = { x: p.x, y: p.y - h };
            }
            const bottomTile = tiles[i + nx];
            intersects = Intersect.pathsIntersect(topPath, bottomTile.leftPath);
            if (!intersects) intersects = Intersect.pathsIntersect(topPath, bottomTile.rightPath);
          }
        } while (intersects && guard < 50);
        tile.bottomPath = bottomPath;
      }

      if (y === 0) {
        tile.topPath = [tile.topLeft, tile.topRight];
      } else {
        const bp = tiles[i - nx].bottomPath;
        tile.topPath = new Array(bp.length);
        for (let t = 0; t < bp.length; t++) {
          const p = bp[bp.length - t - 1];
          tile.topPath[t] = { x: p.x, y: p.y - h };
        }
      }
      if ((i & 31) === 31 && (await yielder.maybeYield())) {
        onProgress?.(Math.floor(total * 0.2 + (i + 1) * 0.3), total);
      }
    }
  }

  // Dimensions & triangulation (50% -> 100%)
  const isWoodFinish = method instanceof TilePathMethodWoodcut;
  const tileW = w + 2 * dw;
  const tileH = h + 2 * dh;
  for (let y = 0; y < actualNy; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      const tile = tiles[i];
      const portion: Rect = { x: x * w, y: y * h, width: w, height: h };
      if (x > 0) { portion.x -= dw; portion.width += dw; }
      if (y > 0) { portion.y -= dh; portion.height += dh; }
      if (x < nx - 1) portion.width += dw;
      if (y < actualNy - 1) portion.height += dh;

      const destination: Rect = {
        x: x > 0 ? 0 : dw,
        y: y > 0 ? 0 : dh,
        width: portion.width,
        height: portion.height,
      };
      tile.isWoodFinish = isWoodFinish;
      tile.setDimensions(tileW, tileH, portion, destination);
      tile.triangulate();
      if ((i & 15) === 15 && (await yielder.maybeYield())) {
        onProgress?.(Math.floor(total * 0.5 + (i + 1) * 0.5), total);
      }
    }
  }

  const boxes: Box[] = [];
  const d = (w + h) / 2;
  for (let i = 1; i <= DEFAULT_BOX_COUNT; i++) {
    boxes.push(new Box(i, d));
  }

  const baseName = name.replace(/\.[^.]+$/, '') + '.jgw';
  onProgress?.(total, total);
  return {
    filename: baseName,
    pictureName: name,
    nx,
    ny: actualNy,
    width: w,
    height: h,
    matrix: new Matrix2D(),
    tileGroups,
    boxes,
    image,
  };
}

export function resizeImageIfTooBig(img: HTMLImageElement, maxTextureSize: number): PuzzleImageSource {
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (w <= maxTextureSize && h <= maxTextureSize) {
    return img;
  }
  const f = Math.min(maxTextureSize / w, maxTextureSize / h);
  w = Math.max(1, Math.floor(w * f));
  h = Math.max(1, Math.floor(h * f));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}
