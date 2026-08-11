import { describe, expect, it } from 'vitest';
import { resampleGridColumns, resampleSquareColorGrid, resizeUpperRows } from '../../src/core/grid/grid-resampler';
import { cleanupIsolatedPixels } from '../../src/core/grid/image-quantizer';

describe('网格重采样与清理', () => {
  it('正方形网格重采样保持 40×40', () => {
    const input = new Array(20 * 20).fill(3);
    const result = resampleSquareColorGrid(input, 20, 40);
    expect(result.length).toBe(1600);
    expect(result.every(value => value === 3)).toBe(true);
  });

  it('列重采样保持行数与目标列数', () => {
    const rows = 8;
    const result = resampleGridColumns(new Array(rows * 20).fill(2), rows, 20, 40);
    expect(result.length).toBe(rows * 40);
  });

  it('增加行数从顶部新增，减少行数保留底部内容', () => {
    const cols = 40;
    const source = new Uint8Array(5 * cols);
    for (let i = 0; i < source.length; i += 1) source[i] = 7;
    const grown = resizeUpperRows(source, 5, 8, cols);
    expect(grown.length).toBe(8 * cols);
    // 原 5 行内容应保留在底部
    for (let y = 0; y < 5; y += 1) expect(grown[(y + 3) * cols]).toBe(7);
    expect(grown[0]).toBe(0);
    const shrunk = resizeUpperRows(source, 5, 2, cols);
    expect(shrunk.length).toBe(2 * cols);
    for (let y = 0; y < 2; y += 1) expect(shrunk[y * cols]).toBe(7);
  });

  it('孤点清理：孤立像素被替换为相邻高频颜色', () => {
    const grid = new Uint8Array(9).fill(1);
    grid[4] = 5; // 中央孤立点
    const cleaned = cleanupIsolatedPixels(grid, 3);
    expect(cleaned[4]).toBe(1);
  });
});
