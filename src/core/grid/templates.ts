import { MAIN_GRID_SIZE, PHYSICAL_ROWS_PER_LOGICAL_ROW } from '../../shared/constants/gameplay';
import type { EditorGrids } from './grid-editor';

export const UPPER_AUTO_COLORS = [3, 2, 6, 9, 12, 7, 10, 8] as const;

/** 按整行生成上方补充颜色：每行一个颜色，行号循环取色。 */
export function autoUpperRowColors(rows: number, activeIds: number[] = []): number[] {
  const used = activeIds.filter(id => Number.isInteger(id) && id >= 0 && id < 19);
  const palette: number[] = [...UPPER_AUTO_COLORS];
  if (used.length) palette.unshift(...new Set(used));
  return Array.from({ length: rows }, (_, y) => palette[y % palette.length] ?? 0);
}

/** 新建关卡使用的演示图案模板（确定性生成）。
 *  upperRows 按 sz_left 逻辑行计：1 逻辑行 = 5 条物理行（400 粒 @80 列）。 */
export function createDemoGrids(upperRows = 10, size = MAIN_GRID_SIZE): EditorGrids {
  const sandGrid = new Uint8Array(size * size);
  const centerX = size * 0.52;
  const centerY = size * 0.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let id = 0;
      const nx = x / size;
      const ny = y / size;
      if (ny < 0.18) id = 3;
      else if (ny < 0.55) id = (Math.sin((x + y) * 0.18) > 0.35 ? 2 : 6);
      else if (ny < 0.72) id = 9;
      else id = 12;
      const dx = x - centerX;
      const dy = y - centerY;
      if ((dx * dx) / (size * size * .08) + (dy * dy) / (size * size * .13) < 1) id = 0;
      if (ny > .65 && Math.sin(x * .42) + Math.cos(y * .31) > 1.15) id = 7;
      sandGrid[y * size + x] = id;
    }
  }

  const logicalRows = Math.max(0, Math.floor(Number(upperRows)) || 0);
  const physicalRows = logicalRows * PHYSICAL_ROWS_PER_LOGICAL_ROW;
  const upperGrid = new Uint8Array(physicalRows * size);
  for (let l = 0; l < logicalRows; l += 1) {
    const colorId = UPPER_AUTO_COLORS[l % UPPER_AUTO_COLORS.length];
    for (let sub = 0; sub < PHYSICAL_ROWS_PER_LOGICAL_ROW; sub += 1) {
      const y = l * PHYSICAL_ROWS_PER_LOGICAL_ROW + sub;
      for (let x = 0; x < size; x += 1) upperGrid[y * size + x] = colorId;
    }
  }
  return { size, upperRows: physicalRows, sandGrid, upperGrid };
}
