import { hexToRgb, PALETTE } from '../../shared/constants/palette';
import { COLOR_LIMIT } from '../../shared/constants/gameplay';
import { clampInt } from '../../shared/utils/clamp';
import type { FitMode } from '../../shared/models/level';

export interface QuantizeOptions {
  colorLimit: number;
  transparentColorId: number;
  alphaThreshold: number;
  cleanIsolatedPixels: boolean;
  fitMode: FitMode;
}

export interface QuantizeResult {
  grid: Uint8Array;
  counts: number[];
}

export function colorDistance(r: number, g: number, b: number, colorId: number): number {
  const target = hexToRgb(PALETTE[colorId]?.hex ?? PALETTE[0].hex);
  const dr = r - target.r;
  const dg = g - target.g;
  const db = b - target.b;
  return dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
}

export function nearestPaletteId(r: number, g: number, b: number, allowedIds: number[]): number {
  let bestId = allowedIds[0] ?? 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const id of allowedIds) {
    const distance = colorDistance(r, g, b, id);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = id;
    }
  }
  return bestId;
}

/** 计算图片绘制矩形（与浏览器 drawImage 参数一致）。 */
export function getImageDrawRect(
  image: { width: number; height: number },
  size: number,
  fitMode: FitMode
): { sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number } {
  if (fitMode === 'stretch') return { sx: 0, sy: 0, sw: image.width, sh: image.height, dx: 0, dy: 0, dw: size, dh: size };
  const sourceRatio = image.width / image.height;
  const targetRatio = 1;
  if (fitMode === 'cover') {
    if (sourceRatio > targetRatio) {
      const sw = image.height * targetRatio;
      return { sx: (image.width - sw) / 2, sy: 0, sw, sh: image.height, dx: 0, dy: 0, dw: size, dh: size };
    }
    const sh = image.width / targetRatio;
    return { sx: 0, sy: (image.height - sh) / 2, sw: image.width, sh, dx: 0, dy: 0, dw: size, dh: size };
  }
  if (sourceRatio > targetRatio) {
    const dh = size / sourceRatio;
    return { sx: 0, sy: 0, sw: image.width, sh: image.height, dx: 0, dy: (size - dh) / 2, dw: size, dh };
  }
  const dw = size * sourceRatio;
  return { sx: 0, sy: 0, sw: image.width, sh: image.height, dx: (size - dw) / 2, dy: 0, dw, dh: size };
}

/** 清理边缘孤点：被 4 邻域完全孤立且颜色不同的像素替换为相邻高频颜色。 */
export function cleanupIsolatedPixels(grid: Uint8Array, size: number): Uint8Array {
  const source = grid.slice();
  const result = grid.slice();
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const current = source[index];
      const neighbors: number[] = [];
      if (x > 0) neighbors.push(source[index - 1]);
      if (x < size - 1) neighbors.push(source[index + 1]);
      if (y > 0) neighbors.push(source[index - size]);
      if (y < size - 1) neighbors.push(source[index + size]);
      if (neighbors.includes(current)) continue;
      const frequency = new Map<number, number>();
      neighbors.forEach(id => frequency.set(id, (frequency.get(id) || 0) + 1));
      let replacement = current;
      let bestCount = 1;
      frequency.forEach((count, id) => {
        if (count > bestCount) { bestCount = count; replacement = id; }
      });
      if (replacement !== current) result[index] = replacement;
    }
  }
  return result;
}

/**
 * 将 RGBA 像素数据量化为固定色板网格（纯函数，不依赖 DOM）。
 * pixelData 长度必须为 size*size*4。
 */
export function quantizePixels(
  pixelData: Uint8ClampedArray | Uint8Array,
  size: number,
  options: QuantizeOptions
): QuantizeResult {
  const limit = clampInt(options.colorLimit, 2, COLOR_LIMIT, COLOR_LIMIT);
  const transparentId = clampInt(options.transparentColorId, 0, COLOR_LIMIT - 1, 11);
  const alphaThreshold = clampInt(options.alphaThreshold, 0, 254, 16);
  const allIds = PALETTE.map(color => color.id);
  const mapped = new Uint8Array(size * size);
  const preliminaryCounts = new Array(COLOR_LIMIT).fill(0);

  for (let i = 0; i < mapped.length; i += 1) {
    const p = i * 4;
    const id = pixelData[p + 3] <= alphaThreshold
      ? transparentId
      : nearestPaletteId(pixelData[p], pixelData[p + 1], pixelData[p + 2], allIds);
    mapped[i] = id;
    preliminaryCounts[id] += 1;
  }

  if (limit < COLOR_LIMIT) {
    const allowed = preliminaryCounts
      .map((count, id) => ({ count, id }))
      .sort((a, b) => b.count - a.count || a.id - b.id)
      .slice(0, limit)
      .map(item => item.id);
    for (let i = 0; i < mapped.length; i += 1) {
      if (!allowed.includes(mapped[i])) {
        const color = PALETTE[mapped[i]];
        mapped[i] = nearestPaletteId(
          parseInt(color.hex.slice(1, 3), 16),
          parseInt(color.hex.slice(3, 5), 16),
          parseInt(color.hex.slice(5, 7), 16),
          allowed
        );
      }
    }
  }

  let finalGrid: Uint8Array = mapped;
  if (options.cleanIsolatedPixels) finalGrid = cleanupIsolatedPixels(mapped, size);
  const counts = new Array(COLOR_LIMIT).fill(0);
  for (const id of finalGrid) counts[id] += 1;
  return { grid: finalGrid, counts };
}
