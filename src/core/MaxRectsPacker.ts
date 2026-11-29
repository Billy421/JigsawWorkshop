import { Bounds } from './Bounds';
import { Point } from './types';

export interface TileOffset {
  dx: number;
  dy: number;
  width: number;
  height: number;
}

interface CandidateScore {
  fitsInside: boolean;
  maxSide: number;
  area: number;
  bssf: number;
  blsf: number;
  y: number;
  x: number;
}

function compareScore(a: CandidateScore, b: CandidateScore): number {
  if (a.fitsInside !== b.fitsInside) return a.fitsInside ? -1 : 1;

  if (a.fitsInside) {
    if (Math.abs(a.bssf - b.bssf) > 0.001) return a.bssf - b.bssf;
    if (Math.abs(a.blsf - b.blsf) > 0.001) return a.blsf - b.blsf;
  } else {
    if (Math.abs(a.maxSide - b.maxSide) > 0.001) return a.maxSide - b.maxSide;
    if (Math.abs(a.area - b.area) > 0.001) return a.area - b.area;
  }

  if (Math.abs(a.y - b.y) > 0.001) return a.y - b.y;
  return a.x - b.x;
}

export class MaxRectsPacker {
  public static computeFreeRectangles(
    existingBounds: Bounds[],
    margin: number,
    targetWidth: number,
    targetHeight: number,
    minTileWidth: number = targetWidth,
    minTileHeight: number = targetHeight,
    contentBounds: Bounds | null = null
  ): Bounds[] {
    const existingList = existingBounds.filter((b) => b != null);
    if (existingList.length === 0) return [];

    const boxBounds = Bounds.fromBoundsList(existingList);

    let originX = contentBounds ? contentBounds.xMin : boxBounds.xMin;
    let originY = contentBounds ? contentBounds.yMin : boxBounds.yMin;
    if (!contentBounds) {
      if (originX < 0 && Math.abs(originX + margin) < 1.0) originX = 0;
      if (originY < 0 && Math.abs(originY + margin) < 1.0) originY = 0;
    }

    const contentXMax = contentBounds ? contentBounds.xMax : boxBounds.xMax;
    const contentYMax = contentBounds ? contentBounds.yMax : boxBounds.yMax;

    const xMin = originX;
    const yMin = originY;
    const xMax = Math.max(boxBounds.xMax, contentXMax + margin) + targetWidth + margin;
    const yMax = Math.max(boxBounds.yMax, contentYMax + margin) + targetHeight + margin;

    let freeRectangles: Bounds[] = [new Bounds(xMin, yMin, xMax, yMax)];

    for (const obstacle of existingList) {
      const nextFree: Bounds[] = [];
      for (const free of freeRectangles) {
        if (!free.intersectsWith(obstacle)) {
          nextFree.push(free);
          continue;
        }

        if (obstacle.yMin > free.yMin && obstacle.yMin < free.yMax) {
          const r = new Bounds(free.xMin, free.yMin, free.xMax, obstacle.yMin);
          if (r.width >= minTileWidth - 0.5 && r.height >= minTileHeight - 0.5) nextFree.push(r);
        }
        if (obstacle.yMax < free.yMax && obstacle.yMax > free.yMin) {
          const r = new Bounds(free.xMin, obstacle.yMax, free.xMax, free.yMax);
          if (r.width >= minTileWidth - 0.5 && r.height >= minTileHeight - 0.5) nextFree.push(r);
        }
        if (obstacle.xMin > free.xMin && obstacle.xMin < free.xMax) {
          const r = new Bounds(free.xMin, free.yMin, obstacle.xMin, free.yMax);
          if (r.width >= minTileWidth - 0.5 && r.height >= minTileHeight - 0.5) nextFree.push(r);
        }
        if (obstacle.xMax < free.xMax && obstacle.xMax > free.xMin) {
          const r = new Bounds(obstacle.xMax, free.yMin, free.xMax, free.yMax);
          if (r.width >= minTileWidth - 0.5 && r.height >= minTileHeight - 0.5) nextFree.push(r);
        }
      }

      MaxRectsPacker.pruneFreeRectangles(nextFree);
      freeRectangles = nextFree;
    }

    return freeRectangles;
  }

  public static findPosition(
    targetBounds: Bounds,
    existingBounds: Bounds[],
    margin: number,
    targetTileBounds: Bounds[] | null = null,
    debugRectangles: Bounds[] | null = null,
    contentBounds: Bounds | null = null
  ): Point {
    const existingList = existingBounds.filter((b) => b != null);
    if (existingList.length === 0) return targetBounds.min;

    const boxBounds = Bounds.fromBoundsList(existingList);
    const targetWidth = targetBounds.width;
    const targetHeight = targetBounds.height;

    const targetTiles: TileOffset[] = [];
    if (targetTileBounds) {
      for (const tb of targetTileBounds) {
        if (tb) {
          targetTiles.push({
            dx: tb.xMin - targetBounds.xMin,
            dy: tb.yMin - targetBounds.yMin,
            width: tb.width,
            height: tb.height,
          });
        }
      }
    }
    if (targetTiles.length === 0) {
      targetTiles.push({ dx: 0, dy: 0, width: targetWidth, height: targetHeight });
    }

    let minTileWidth = Infinity;
    let minTileHeight = Infinity;
    for (const t of targetTiles) {
      if (t.width < minTileWidth) minTileWidth = t.width;
      if (t.height < minTileHeight) minTileHeight = t.height;
    }

    let originX = contentBounds ? contentBounds.xMin : boxBounds.xMin;
    let originY = contentBounds ? contentBounds.yMin : boxBounds.yMin;
    if (!contentBounds) {
      if (originX < 0 && Math.abs(originX + margin) < 1.0) originX = 0;
      if (originY < 0 && Math.abs(originY + margin) < 1.0) originY = 0;
    }

    const contentXMax = contentBounds ? contentBounds.xMax : boxBounds.xMax;
    const contentYMax = contentBounds ? contentBounds.yMax : boxBounds.yMax;

    const freeRectangles = MaxRectsPacker.computeFreeRectangles(
      existingList,
      margin,
      targetWidth,
      targetHeight,
      minTileWidth,
      minTileHeight,
      contentBounds
    );

    if (debugRectangles) {
      debugRectangles.push(...freeRectangles);
    }

    const candidateMap = new Map<string, Point>();
    const addCandidate = (x: number, y: number) => {
      const key = `${Math.round(x * 100)},${Math.round(y * 100)}`;
      if (!candidateMap.has(key)) candidateMap.set(key, { x, y });
    };

    for (const f of freeRectangles) {
      addCandidate(f.xMin, f.yMin);
      if (f.width > targetWidth) addCandidate(f.xMax - targetWidth, f.yMin);
      if (f.height > targetHeight) addCandidate(f.xMin, f.yMax - targetHeight);
      if (f.width > targetWidth && f.height > targetHeight) {
        addCandidate(f.xMax - targetWidth, f.yMax - targetHeight);
      }

      for (const tile of targetTiles) {
        let posX = f.xMin - tile.dx;
        let posY = f.yMin - tile.dy;
        if (posX >= originX - 0.001 && posY >= originY - 0.001) {
          addCandidate(Math.max(originX, posX), Math.max(originY, posY));
        }
        if (f.width > tile.width) {
          posX = f.xMax - tile.width - tile.dx;
          posY = f.yMin - tile.dy;
          if (posX >= originX - 0.001 && posY >= originY - 0.001) {
            addCandidate(Math.max(originX, posX), Math.max(originY, posY));
          }
        }
        if (f.height > tile.height) {
          posX = f.xMin - tile.dx;
          posY = f.yMax - tile.height - tile.dy;
          if (posX >= originX - 0.001 && posY >= originY - 0.001) {
            addCandidate(Math.max(originX, posX), Math.max(originY, posY));
          }
        }
        if (f.width > tile.width && f.height > tile.height) {
          posX = f.xMax - tile.width - tile.dx;
          posY = f.yMax - tile.height - tile.dy;
          if (posX >= originX - 0.001 && posY >= originY - 0.001) {
            addCandidate(Math.max(originX, posX), Math.max(originY, posY));
          }
        }
      }
    }

    addCandidate(contentXMax + margin, originY);
    addCandidate(originX, contentYMax + margin);

    let bestPos: Point = { x: contentXMax + margin, y: originY };
    let bestScore: CandidateScore = {
      fitsInside: false,
      maxSide: Infinity,
      area: Infinity,
      bssf: Infinity,
      blsf: Infinity,
      y: Infinity,
      x: Infinity,
    };

    for (const pos of candidateMap.values()) {
      if (pos.x < originX - 0.5 || pos.y < originY - 0.5) continue;
      if (!MaxRectsPacker.groupPositionIsFree(pos, targetTiles, existingList)) continue;

      const newXMax = Math.max(contentXMax, pos.x + targetWidth);
      const newYMax = Math.max(contentYMax, pos.y + targetHeight);
      const fitsInside = newXMax <= contentXMax + 0.5 && newYMax <= contentYMax + 0.5;

      const newWidth = newXMax - originX;
      const newHeight = newYMax - originY;
      const maxSide = Math.max(newWidth, newHeight);
      const area = newWidth * newHeight;

      let bssf = Infinity;
      let blsf = Infinity;
      for (const f of freeRectangles) {
        if (
          pos.x >= f.xMin - 0.5 &&
          pos.x + targetWidth <= f.xMax + 0.5 &&
          pos.y >= f.yMin - 0.5 &&
          pos.y + targetHeight <= f.yMax + 0.5
        ) {
          const s = Math.min(f.width - targetWidth, f.height - targetHeight);
          const l = Math.max(f.width - targetWidth, f.height - targetHeight);
          if (s < bssf || (Math.abs(s - bssf) < 0.001 && l < blsf)) {
            bssf = s;
            blsf = l;
          }
        }
      }

      if (bssf === Infinity && fitsInside) {
        let sumShort = 0;
        let sumLong = 0;
        for (const tile of targetTiles) {
          const tileX = pos.x + tile.dx;
          const tileY = pos.y + tile.dy;
          let tileBestShort = Infinity;
          let tileBestLong = Infinity;
          for (const f of freeRectangles) {
            if (
              tileX >= f.xMin - 0.5 &&
              tileX + tile.width <= f.xMax + 0.5 &&
              tileY >= f.yMin - 0.5 &&
              tileY + tile.height <= f.yMax + 0.5
            ) {
              const s = Math.min(f.width - tile.width, f.height - tile.height);
              const l = Math.max(f.width - tile.width, f.height - tile.height);
              if (s < tileBestShort) {
                tileBestShort = s;
                tileBestLong = l;
              }
            }
          }
          sumShort += tileBestShort === Infinity ? 0 : tileBestShort;
          sumLong += tileBestLong === Infinity ? 0 : tileBestLong;
        }
        bssf = sumShort;
        blsf = sumLong;
      }

      const score: CandidateScore = {
        fitsInside,
        maxSide,
        area,
        bssf,
        blsf,
        y: pos.y,
        x: pos.x,
      };

      if (compareScore(score, bestScore) < 0) {
        bestScore = score;
        bestPos = pos;
      }
    }

    return bestPos;
  }

  public static groupPositionIsFree(
    groupPos: Point,
    targetTiles: TileOffset[],
    existingBounds: Bounds[]
  ): boolean {
    for (let i = 0; i < targetTiles.length; i++) {
      const tile = targetTiles[i];
      if (!MaxRectsPacker.positionIsFree({ x: groupPos.x + tile.dx, y: groupPos.y + tile.dy }, tile.width, tile.height, existingBounds)) {
        return false;
      }
    }
    return true;
  }

  public static positionIsFree(
    pos: Point,
    width: number,
    height: number,
    existingBounds: Bounds[]
  ): boolean {
    const xMin = pos.x;
    const yMin = pos.y;
    const xMax = pos.x + width;
    const yMax = pos.y + height;
    const tolerance = 0.5;

    for (const b of existingBounds) {
      if (!b) continue;
      if (
        xMin < b.xMax - tolerance &&
        xMax > b.xMin + tolerance &&
        yMin < b.yMax - tolerance &&
        yMax > b.yMin + tolerance
      ) {
        return false;
      }
    }
    return true;
  }

  private static pruneFreeRectangles(freeRectangles: Bounds[]): void {
    for (let i = 0; i < freeRectangles.length; i++) {
      for (let j = i + 1; j < freeRectangles.length; j++) {
        if (freeRectangles[j].containsBounds(freeRectangles[i])) {
          freeRectangles.splice(i, 1);
          i--;
          break;
        }
        if (freeRectangles[i].containsBounds(freeRectangles[j])) {
          freeRectangles.splice(j, 1);
          j--;
        }
      }
    }
  }
}
