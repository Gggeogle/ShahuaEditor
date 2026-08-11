import { EMPTY_CELL } from '../../shared/constants/gameplay';
import { clampInt } from '../../shared/utils/clamp';
import type { GravityConfig, GravityResult, GravityState } from '../../shared/models/simulation';

/** 供模拟算法使用的网格输入（可来自 LevelSource 或编辑器内存状态）。 */
export interface GridInput {
  size: number;
  upperRows: number;
  sandGrid: ArrayLike<number>;
  upperGrid: ArrayLike<number>;
}

/** 按列构建“上方补充 + 主图案”的压缩列（批量/规划模型使用）。 */
export function buildSimulationColumns(grids: GridInput): number[][] {
  const columns: number[][] = Array.from({ length: grids.size }, () => []);
  for (let col = 0; col < grids.size; col += 1) {
    for (let row = 0; row < grids.upperRows; row += 1) {
      columns[col].push(grids.upperGrid[row * grids.size + col]);
    }
    for (let row = 0; row < grids.size; row += 1) {
      columns[col].push(grids.sandGrid[row * grids.size + col]);
    }
  }
  return columns;
}

/**
 * 构建精确重力模型：主图案为画布网格；上方补充网格按列排队，
 * 越靠近主图案的行越早补入。
 */
export function buildGravityModel(grids: GridInput): GravityState {
  const size = grids.size;
  const grid = new Int16Array(size * size);
  for (let index = 0; index < grids.sandGrid.length; index += 1) grid[index] = grids.sandGrid[index];

  const hiddenQueues: number[][] = Array.from({ length: size }, () => []);
  for (let col = 0; col < size; col += 1) {
    for (let row = grids.upperRows - 1; row >= 0; row -= 1) {
      hiddenQueues[col].push(grids.upperGrid[row * size + col]);
    }
  }
  return {
    width: size,
    height: size,
    grid,
    hiddenQueues,
    hiddenOffsets: new Uint16Array(size)
  };
}

export function simulationHiddenCount(state: Pick<GravityState, 'hiddenQueues' | 'hiddenOffsets'>): number {
  let count = 0;
  for (let col = 0; col < state.hiddenQueues.length; col += 1) {
    count += Math.max(0, state.hiddenQueues[col].length - (state.hiddenOffsets[col] || 0));
  }
  return count;
}

export function injectHiddenSandAtTop(state: GravityState): number {
  let injected = 0;
  for (let col = 0; col < state.width; col += 1) {
    if (state.grid[col] !== EMPTY_CELL) continue;
    const queue = state.hiddenQueues[col] || [];
    const offset = state.hiddenOffsets[col] || 0;
    if (offset >= queue.length) continue;
    state.grid[col] = queue[offset];
    state.hiddenOffsets[col] = offset + 1;
    injected += 1;
  }
  return injected;
}

/** 左右半区交替扫描顺序，避免固定扫描顺序让某一侧长期抢占目标格。 */
export function gravityXOrder(width: number, step: number): number[] {
  const result: number[] = [];
  const leftEnd = Math.floor((width - 1) / 2);
  const rightStart = Math.ceil(width / 2);
  const appendLeft = () => { for (let x = 0; x <= leftEnd; x += 1) result.push(x); };
  const appendRight = () => { for (let x = width - 1; x >= rightStart; x -= 1) result.push(x); };
  if (step % 2 === 0) { appendLeft(); appendRight(); }
  else { appendRight(); appendLeft(); }
  return result;
}

/**
 * 全画布向外优先重力模拟（纯函数，确定性可复现）。
 * 规则：垂直下落优先；正下方受阻时同时检查左下/右下；
 * 左半区优先左下、右半区优先右下，中心位置左右交替；
 * 外侧被堵时允许改走另一侧；同一子步每个颗粒最多移动一格，
 * 使用快照 + 目标预占避免穿透与重叠。
 */
export function simulateGravity(state: GravityState, config: GravityConfig): GravityResult {
  if (!config.enabled || state.grid.length === 0) {
    return { moved: 0, injected: 0, stable: true };
  }

  const width = state.width;
  const height = state.height;
  const cells = state.grid;
  const steps = clampInt(config.subSteps, 1, 64, 12);
  const center = (width - 1) / 2;
  let movedTotal = 0;
  let injectedTotal = 0;
  let stable = false;

  for (let step = 0; step < steps; step += 1) {
    const injected = injectHiddenSandAtTop(state);
    injectedTotal += injected;

    const snapshot = cells.slice();
    const reserved = new Uint8Array(cells.length);
    const movedSources = new Uint8Array(cells.length);
    const moves: Array<{ sourceIndex: number; targetIndex: number; colorId: number }> = [];
    const xOrder = gravityXOrder(width, step);

    const reserveMove = (sourceIndex: number, targetIndex: number, colorId: number) => {
      if (movedSources[sourceIndex] !== 0 || reserved[targetIndex] !== 0) return false;
      movedSources[sourceIndex] = 1;
      reserved[targetIndex] = 1;
      moves.push({ sourceIndex, targetIndex, colorId });
      return true;
    };

    for (let y = height - 2; y >= 0; y -= 1) {
      for (const x of xOrder) {
        const sourceIndex = y * width + x;
        const colorId = snapshot[sourceIndex];
        if (colorId === EMPTY_CELL) continue;

        const downY = y + 1;
        const downIndex = downY * width + x;
        if (snapshot[downIndex] === EMPTY_CELL && reserveMove(sourceIndex, downIndex, colorId)) {
          continue;
        }

        const canFallLeft = x > 0 && snapshot[downIndex - 1] === EMPTY_CELL;
        const canFallRight = x < width - 1 && snapshot[downIndex + 1] === EMPTY_CELL;
        if (!canFallLeft && !canFallRight) continue;

        let preferredDir: number;
        if (x < center) preferredDir = -1;
        else if (x > center) preferredDir = 1;
        else preferredDir = ((step + y) & 1) === 0 ? -1 : 1;

        const candidateDirs: number[] = [];
        if (canFallLeft && canFallRight) {
          candidateDirs.push(preferredDir, -preferredDir);
        } else if (canFallLeft) {
          candidateDirs.push(-1);
        } else {
          candidateDirs.push(1);
        }

        for (const dir of candidateDirs) {
          const targetX = x + dir;
          if (targetX < 0 || targetX >= width) continue;
          const targetIndex = downY * width + targetX;
          if (snapshot[targetIndex] !== EMPTY_CELL) continue;
          if (reserveMove(sourceIndex, targetIndex, colorId)) break;
        }
      }
    }

    for (const move of moves) {
      cells[move.sourceIndex] = EMPTY_CELL;
      cells[move.targetIndex] = move.colorId;
    }
    movedTotal += moves.length;

    if (moves.length === 0 && injected === 0) {
      stable = true;
      break;
    }
  }

  return { moved: movedTotal, injected: injectedTotal, stable };
}
