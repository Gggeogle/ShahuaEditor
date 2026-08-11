import { COLOR_LIMIT } from '../../shared/constants/gameplay';
import { clampInt } from '../../shared/utils/clamp';

export type EditorTarget = 'combined' | 'main' | 'upper';

export interface EditorGrids {
  size: number;
  upperRows: number;
  sandGrid: Uint8Array;
  upperGrid: Uint8Array;
}

export interface GridSnapshot {
  sandGrid: Uint8Array;
  upperGrid: Uint8Array;
}

export interface CellRef {
  grid: Uint8Array;
  index: number;
  region: '主图案画' | '上方补充颜色';
  localY: number;
}

export function getEditorDimensions(target: EditorTarget, grids: EditorGrids): { cols: number; rows: number } {
  if (target === 'upper') return { cols: grids.size, rows: grids.upperRows };
  if (target === 'main') return { cols: grids.size, rows: grids.size };
  return { cols: grids.size, rows: grids.upperRows + grids.size };
}

export function getCellRef(grids: EditorGrids, target: EditorTarget, x: number, y: number): CellRef | null {
  if (x < 0 || x >= grids.size) return null;
  if (target === 'main') {
    if (y < 0 || y >= grids.size) return null;
    return { grid: grids.sandGrid, index: y * grids.size + x, region: '主图案画', localY: y };
  }
  if (target === 'upper') {
    if (y < 0 || y >= grids.upperRows) return null;
    return { grid: grids.upperGrid, index: y * grids.size + x, region: '上方补充颜色', localY: y };
  }
  if (y < 0 || y >= grids.upperRows + grids.size) return null;
  if (y < grids.upperRows) {
    return { grid: grids.upperGrid, index: y * grids.size + x, region: '上方补充颜色', localY: y };
  }
  const localY = y - grids.upperRows;
  return { grid: grids.sandGrid, index: localY * grids.size + x, region: '主图案画', localY };
}

export function getCellColor(grids: EditorGrids, target: EditorTarget, x: number, y: number): number {
  const ref = getCellRef(grids, target, x, y);
  return ref ? ref.grid[ref.index] : 0;
}

export function setCellColor(grids: EditorGrids, target: EditorTarget, x: number, y: number, colorId: number): boolean {
  const ref = getCellRef(grids, target, x, y);
  if (!ref || ref.grid[ref.index] === colorId) return false;
  ref.grid[ref.index] = colorId;
  return true;
}

export function createGridSnapshot(grids: EditorGrids): GridSnapshot {
  return { sandGrid: grids.sandGrid.slice(), upperGrid: grids.upperGrid.slice() };
}

export function restoreGridSnapshot(grids: EditorGrids, snapshot: GridSnapshot): void {
  grids.sandGrid = snapshot.sandGrid.slice();
  grids.upperGrid = snapshot.upperGrid.slice();
}

export function paintCellAt(
  grids: EditorGrids,
  target: EditorTarget,
  cell: { x: number; y: number },
  colorId: number,
  brushSize: number
): boolean {
  const dimensions = getEditorDimensions(target, grids);
  const brush = clampInt(brushSize, 1, 9, 1);
  const offset = brush % 2 === 0 ? 0 : Math.floor(brush / 2);
  const startX = brush % 2 === 0 ? cell.x : cell.x - offset;
  const startY = brush % 2 === 0 ? cell.y : cell.y - offset;
  let changed = false;
  for (let dy = 0; dy < brush; dy += 1) {
    for (let dx = 0; dx < brush; dx += 1) {
      const x = startX + dx;
      const y = startY + dy;
      if (x < 0 || y < 0 || x >= dimensions.cols || y >= dimensions.rows) continue;
      changed = setCellColor(grids, target, x, y, colorId) || changed;
    }
  }
  return changed;
}

export function interpolatePaint(
  grids: EditorGrids,
  target: EditorTarget,
  from: { x: number; y: number },
  to: { x: number; y: number },
  colorId: number,
  brushSize: number
): boolean {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  const sx = from.x < to.x ? 1 : -1;
  const sy = from.y < to.y ? 1 : -1;
  let err = dx - dy;
  let x = from.x;
  let y = from.y;
  let changed = false;
  while (true) {
    changed = paintCellAt(grids, target, { x, y }, colorId, brushSize) || changed;
    if (x === to.x && y === to.y) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
  return changed;
}

/** 油漆桶：支持连通区域或全图同色替换。返回是否发生修改。 */
export function floodFillAt(
  grids: EditorGrids,
  target: EditorTarget,
  cell: { x: number; y: number },
  colorId: number,
  replaceAllSame: boolean
): boolean {
  const dimensions = getEditorDimensions(target, grids);
  if (dimensions.rows <= 0) return false;
  const targetColor = getCellColor(grids, target, cell.x, cell.y);
  const replacement = clampInt(colorId, 0, COLOR_LIMIT - 1, 0);
  if (targetColor === replacement) return false;

  if (replaceAllSame) {
    let changed = false;
    for (let y = 0; y < dimensions.rows; y += 1) {
      for (let x = 0; x < dimensions.cols; x += 1) {
        if (getCellColor(grids, target, x, y) === targetColor) {
          changed = setCellColor(grids, target, x, y, replacement) || changed;
        }
      }
    }
    return changed;
  }

  const cellCount = dimensions.cols * dimensions.rows;
  const queue = new Int32Array(cellCount);
  let head = 0;
  let tail = 0;
  const startIndex = cell.y * dimensions.cols + cell.x;
  queue[tail++] = startIndex;
  setCellColor(grids, target, cell.x, cell.y, replacement);
  while (head < tail) {
    const flat = queue[head++];
    const x = flat % dimensions.cols;
    const y = Math.floor(flat / dimensions.cols);
    const tryFill = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= dimensions.cols || ny >= dimensions.rows) return;
      if (getCellColor(grids, target, nx, ny) !== targetColor) return;
      setCellColor(grids, target, nx, ny, replacement);
      queue[tail++] = ny * dimensions.cols + nx;
    };
    tryFill(x - 1, y);
    tryFill(x + 1, y);
    tryFill(x, y - 1);
    tryFill(x, y + 1);
  }
  return true;
}

/** 统计某个网格内的颜色数量。 */
export function countGridColors(grid: ArrayLike<number>, colorCount: number = COLOR_LIMIT): number[] {
  const counts = new Array(colorCount).fill(0);
  for (let i = 0; i < grid.length; i += 1) counts[grid[i]] += 1;
  return counts;
}
