import { clampInt, clampNumber } from '../../shared/utils/clamp';
import { COLOR_LIMIT, UPPER_ROWS_MAX } from '../../shared/constants/gameplay';

/** 将正方形颜色网格重采样为新的正方形网格。 */
export function resampleSquareColorGrid(
  values: ArrayLike<number>,
  sourceSize: number,
  targetSize: number
): Uint8Array {
  const result = new Uint8Array(targetSize * targetSize);
  for (let y = 0; y < targetSize; y += 1) {
    const sourceY = Math.min(sourceSize - 1, Math.floor(y * sourceSize / targetSize));
    for (let x = 0; x < targetSize; x += 1) {
      const sourceX = Math.min(sourceSize - 1, Math.floor(x * sourceSize / targetSize));
      result[y * targetSize + x] = clampInt(values[sourceY * sourceSize + sourceX], 0, COLOR_LIMIT - 1, 0);
    }
  }
  return result;
}

/** 按列重采样网格（用于上方补充网格列数跟随主图案）。 */
export function resampleGridColumns(
  values: ArrayLike<number>,
  rows: number,
  sourceCols: number,
  targetCols: number
): Uint8Array {
  const result = new Uint8Array(rows * targetCols);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < targetCols; x += 1) {
      const sourceX = Math.min(sourceCols - 1, Math.floor(x * sourceCols / targetCols));
      result[y * targetCols + x] = clampInt(values[y * sourceCols + sourceX], 0, COLOR_LIMIT - 1, 0);
    }
  }
  return result;
}

/** 调整上方补充网格列数（行数不变）。 */
export function resizeUpperColumns(
  rows: number,
  oldSize: number,
  newSize: number,
  source: ArrayLike<number>
): Uint8Array {
  const next = new Uint8Array(rows * newSize);
  if (rows === 0 || oldSize <= 0) return next;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < newSize; x += 1) {
      const sourceX = Math.min(oldSize - 1, Math.floor(x * oldSize / newSize));
      next[y * newSize + x] = clampInt(source[y * oldSize + sourceX], 0, COLOR_LIMIT - 1, 0);
    }
  }
  return next;
}

/** 调整上方补充行数：增加行从顶部新增，减少行优先删除最上方内容。 */
export function resizeUpperRows(
  source: ArrayLike<number>,
  oldRows: number,
  newRows: number,
  cols: number
): Uint8Array {
  const rows = clampInt(newRows, 0, UPPER_ROWS_MAX, oldRows);
  const next = new Uint8Array(rows * cols);
  const keepRows = Math.min(oldRows, rows);
  const oldStart = oldRows - keepRows;
  const newStart = rows - keepRows;
  for (let y = 0; y < keepRows; y += 1) {
    const sourceOffset = (oldStart + y) * cols;
    const targetOffset = (newStart + y) * cols;
    for (let x = 0; x < cols; x += 1) {
      next[targetOffset + x] = clampInt(source[sourceOffset + x], 0, COLOR_LIMIT - 1, 0);
    }
  }
  return next;
}

/** 将浮点参数归一化到合理范围并统一精度。 */
export function normalizeSpacing(value: unknown): number {
  return Number(clampNumber(value, -999, 999, 0.08).toFixed(4));
}
