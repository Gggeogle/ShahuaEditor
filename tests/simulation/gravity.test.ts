import { describe, expect, it } from 'vitest';
import { EMPTY_CELL } from '../../src/shared/constants/gameplay';
import {
  buildGravityModel,
  gravityXOrder,
  injectHiddenSandAtTop,
  simulateGravity
} from '../../src/core/simulation/gravity-engine';

function gravityGrid(rows: number, cols: number, cells: Array<[number, number, number]>): { grid: Int16Array; width: number; height: number } {
  const grid = new Int16Array(rows * cols);
  grid.fill(EMPTY_CELL);
  for (const [row, col, value] of cells) grid[row * cols + col] = value;
  return { grid, width: cols, height: rows };
}

describe('重力引擎', () => {
  it('正下方为空时垂直下落一格', () => {
    const { grid, width, height } = gravityGrid(3, 3, [[0, 1, 5]]);
    const result = simulateGravity({ width, height, grid, hiddenQueues: [[], [], []], hiddenOffsets: new Uint16Array(3) }, { enabled: true, subSteps: 1 });
    expect(result.moved).toBe(1);
    expect(grid[1 * width + 1]).toBe(5);
    expect(grid[0 * width + 1]).toBe(EMPTY_CELL);
  });

  it('左半区受阻时优先向左下斜滑', () => {
    // (0,1)=5 正下方被 (1,1)=4 阻挡，(1,1) 又被支撑链 (2,1)→(3,1) 固定；
    // 同一子步内所有颗粒依次向左下斜滑，最上方颗粒应落在 (1,0)。
    const { grid, width, height } = gravityGrid(4, 5, [[0, 1, 5], [1, 1, 4], [2, 1, 9], [3, 1, 8]]);
    const result = simulateGravity({ width, height, grid, hiddenQueues: [[], [], [], [], []], hiddenOffsets: new Uint16Array(5) }, { enabled: true, subSteps: 1 });
    // 左半区 col=1 < center=2 → 优先向左下
    expect(result.moved).toBe(3);
    expect(grid[1 * width + 0]).toBe(5);
  });

  it('右半区受阻时优先向右下斜滑', () => {
    const { grid, width, height } = gravityGrid(4, 5, [[0, 3, 5], [1, 3, 4], [2, 3, 9], [3, 3, 8]]);
    const result = simulateGravity({ width, height, grid, hiddenQueues: [[], [], [], [], []], hiddenOffsets: new Uint16Array(5) }, { enabled: true, subSteps: 1 });
    expect(result.moved).toBe(3);
    expect(grid[1 * width + 4]).toBe(5);
  });

  it('同一子步两个颗粒不能占据同一目标格（预占防重叠）', () => {
    const { grid, width, height } = gravityGrid(3, 2, [[0, 0, 1], [0, 1, 2], [1, 0, 3], [1, 1, 4]]);
    const result = simulateGravity({ width, height, grid, hiddenQueues: [[], []], hiddenOffsets: new Uint16Array(2) }, { enabled: true, subSteps: 1 });
    let occupied = 0;
    for (let i = 0; i < grid.length; i += 1) if (grid[i] !== EMPTY_CELL) occupied += 1;
    expect(occupied).toBe(4);
    expect(result.moved).toBe(2);
  });

  it('隐藏人物按列从靠近主图案的一行开始补入', () => {
    const grids = {
      size: 3,
      upperRows: 2,
      sandGrid: new Uint8Array(9).fill(EMPTY_CELL === -1 ? 0 : 0).map((_, i) => i % 2),
      upperGrid: new Uint8Array(6)
    };
    grids.upperGrid[1 * 3 + 0] = 9; // 靠近主图案的行（row 1）
    grids.upperGrid[0 * 3 + 0] = 8;
    const state = buildGravityModel({ size: 3, upperRows: 2, sandGrid: new Uint8Array(9).fill(0), upperGrid: grids.upperGrid });
    expect(state.hiddenQueues[0]).toEqual([9, 8]);
    state.grid.fill(EMPTY_CELL);
    const injected = injectHiddenSandAtTop(state);
    expect(injected).toBe(3);
    expect(state.grid[0]).toBe(9);
    expect(state.hiddenOffsets[0]).toBe(1);
  });

  it('相同输入两次模拟结果完全一致（确定性）', () => {
    const build = () => {
      const sand = new Uint8Array(1600);
      for (let i = 0; i < sand.length; i += 1) sand[i] = i % 7;
      const state = buildGravityModel({ size: 40, upperRows: 5, sandGrid: sand, upperGrid: new Uint8Array(200).fill(1) });
      return state;
    };
    const a = build();
    const b = build();
    const ra = simulateGravity(a, { enabled: true, subSteps: 12 });
    const rb = simulateGravity(b, { enabled: true, subSteps: 12 });
    expect(ra).toEqual(rb);
    expect(Array.from(a.grid)).toEqual(Array.from(b.grid));
  });

  it('xOrder 左右半区交替扫描', () => {
    expect(gravityXOrder(5, 0)).toEqual([0, 1, 2, 4, 3]);
    expect(gravityXOrder(5, 1)).toEqual([4, 3, 0, 1, 2]);
  });
});
