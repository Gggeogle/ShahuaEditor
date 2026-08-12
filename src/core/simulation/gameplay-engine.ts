import { ABSORPTION_ROWS, EMPTY_CELL, ROAD_CAPACITY } from '../../shared/constants/gameplay';
import type { BucketConfig } from '../../shared/models/bucket';
import type { GameplaySession, GravityConfig, RoadBucket, SimulationStepResult } from '../../shared/models/simulation';
import { buildGravityModel, simulationHiddenCount, simulateGravity, type GridInput } from './gravity-engine';

export function buildSimulationQueues(
  buckets: BucketConfig[],
  rows: number,
  cols: number
): RoadBucket[][] {
  const queues: RoadBucket[][] = Array.from({ length: cols }, () => []);
  for (let col = 0; col < cols; col += 1) {
    for (let row = 0; row < rows; row += 1) {
      const source = buckets[row * cols + col];
      if (!source) continue;
      queues[col].push({
        id: `bucket-${row}-${col}`,
        sourceRow: row,
        sourceCol: col,
        colorId: source.colorId,
        capacity: source.num,
        filled: 0,
        position: 0,
        lastPosition: 0,
        justWrapped: false,
        mystery: Boolean(source.mystery),
        phase: ['safe', 'blocker', 'recovery', 'manual'].includes(source.phase) ? source.phase : 'manual',
        order: Number.isFinite(Number(source.order)) ? Number(source.order) : row * cols + col + 1,
        note: typeof source.note === 'string' ? source.note : ''
      });
    }
  }
  return queues;
}

export function createGameplaySession(
  grids: GridInput,
  buckets: BucketConfig[],
  rows: number,
  cols: number,
  roadCapacity = ROAD_CAPACITY,
  absorptionRows = ABSORPTION_ROWS
): GameplaySession {
  const gravityModel = buildGravityModel(grids);
  const queues = buildSimulationQueues(buckets, rows, cols);
  const session: GameplaySession = {
    gridSize: grids.size,
    roadCapacity,
    absorptionRows,
    grid: gravityModel.grid,
    hiddenQueues: gravityModel.hiddenQueues,
    hiddenOffsets: gravityModel.hiddenOffsets,
    queues,
    road: [],
    completed: 0,
    stepCount: 0,
    initialPeople: 0,
    gravityStable: true,
    initialized: true,
    message: '模拟已重置。点击黄色描边的队首盒子上阵。'
  };
  session.initialPeople = gameplayPeopleCount(session);
  return session;
}

export function resetGameplaySession(
  session: GameplaySession,
  grids: GridInput,
  buckets: BucketConfig[],
  rows: number,
  cols: number,
  roadCapacity = session.roadCapacity || ROAD_CAPACITY,
  absorptionRows = session.absorptionRows || ABSORPTION_ROWS
): GameplaySession {
  const next = createGameplaySession(grids, buckets, rows, cols, roadCapacity, absorptionRows);
  session.gridSize = next.gridSize;
  session.roadCapacity = next.roadCapacity;
  session.absorptionRows = next.absorptionRows;
  session.grid = next.grid;
  session.hiddenQueues = next.hiddenQueues;
  session.hiddenOffsets = next.hiddenOffsets;
  session.queues = next.queues;
  session.road = [];
  session.completed = 0;
  session.stepCount = 0;
  session.initialPeople = next.initialPeople;
  session.gravityStable = true;
  session.initialized = true;
  session.message = '模拟已重置。点击黄色描边的队首盒子上阵。';
  return session;
}

export function gameplayPeopleCount(session: GameplaySession): number {
  let visibleCount = 0;
  for (const colorId of session.grid) if (colorId !== EMPTY_CELL) visibleCount += 1;
  return visibleCount + simulationHiddenCount(session);
}

export function gameplayQueueCount(session: GameplaySession): number {
  return session.queues.reduce((sum, queue) => sum + queue.length, 0);
}

export function simulationProgressInfo(session: GameplaySession): { total: number; remaining: number; removed: number; ratio: number; percent: number } {
  const total = Math.max(0, Number(session.initialPeople) || 0);
  const remaining = Math.max(0, gameplayPeopleCount(session));
  const removed = Math.max(0, total - remaining);
  const ratio = total > 0 ? Math.min(1, removed / total) : 0;
  return { total, remaining, removed, ratio, percent: ratio * 100 };
}

export function findSimulationCandidate(
  session: GameplaySession,
  colorId: number
): { col: number; row: number; index: number; depth: number } | null {
  const size = session.gridSize;
  for (let depth = 0; depth < session.absorptionRows; depth += 1) {
    const row = size - 1 - depth;
    if (row < 0) continue;
    for (let col = 0; col < size; col += 1) {
      const index = row * size + col;
      if (session.grid[index] === colorId) return { col, row, index, depth };
    }
  }
  return null;
}

export function collectVisibleSimulationCandidates(
  session: GameplaySession
): Array<{ col: number; row: number; index: number; depth: number; colorId: number; used: boolean }> {
  const candidates: Array<{ col: number; row: number; index: number; depth: number; colorId: number; used: boolean }> = [];
  const size = session.gridSize;
  for (let depth = 0; depth < session.absorptionRows; depth += 1) {
    const row = size - 1 - depth;
    if (row < 0) continue;
    for (let col = 0; col < size; col += 1) {
      const index = row * size + col;
      const colorId = session.grid[index];
      if (colorId !== EMPTY_CELL) candidates.push({ col, row, index, depth, colorId, used: false });
    }
  }
  return candidates;
}

export function absorbVisiblePeopleForStep(session: GameplaySession): { absorbed: number; completed: number } {
  const candidates = collectVisibleSimulationCandidates(session);
  let absorbed = 0;
  const movingOrder = [...session.road].sort((a, b) => a.position - b.position);

  for (const bucket of movingOrder) {
    let remaining = Math.max(0, bucket.capacity - bucket.filled);
    if (remaining <= 0) continue;
    for (const candidate of candidates) {
      if (remaining <= 0) break;
      if (candidate.used || candidate.colorId !== bucket.colorId) continue;
      candidate.used = true;
      session.grid[candidate.index] = EMPTY_CELL;
      bucket.filled += 1;
      remaining -= 1;
      absorbed += 1;
    }
  }

  const completedNow = session.road.filter(bucket => bucket.filled >= bucket.capacity);
  if (completedNow.length) {
    const completedIds = new Set(completedNow.map(bucket => bucket.id));
    session.road = session.road.filter(bucket => !completedIds.has(bucket.id));
    session.completed += completedNow.length;
  }
  return { absorbed, completed: completedNow.length };
}

export function evaluateSimulationState(
  session: GameplaySession,
  absorbed: number,
  completed: number,
  gravityResult: { moved: number; injected: number; stable: boolean }
): SimulationStepResult {
  const people = gameplayPeopleCount(session);
  const roadFull = session.road.length >= session.roadCapacity;
  const canAnyRoadAbsorb = session.road.some(bucket => Boolean(findSimulationCandidate(session, bucket.colorId)));
  const gravityActive = Boolean(gravityResult && (gravityResult.moved > 0 || gravityResult.injected > 0 || !gravityResult.stable));
  const gravityText = gravityResult && (gravityResult.moved > 0 || gravityResult.injected > 0)
    ? `，重力移动 ${gravityResult.moved} 格、顶部补入 ${gravityResult.injected} 格`
    : '';

  let status: SimulationStepResult['status'] = 'running';
  let message: string;
  if (people === 0) {
    status = 'win';
    message = '胜利：图案中的全部人物均已被盒子吸收。';
  } else if (roadFull && !canAnyRoadAbsorb && !gravityActive) {
    status = 'deadlock';
    message = `失败：传送带已放满 ${session.roadCapacity} 个盒子，人物完成全画布垂直下落与左右双向斜滑后，下方 ${session.absorptionRows} 排仍不存在可吸收的同色人物。`;
  } else if (absorbed > 0) {
    const leaveText = completed > 0 ? `，其中 ${completed} 个盒子满容量离场` : '';
    const continueText = session.road.length > 0 ? '未满盒子继续向右循环。' : '当前上阵盒子均已离场。';
    message = `传送带第 ${session.stepCount} 步：吸收 ${absorbed} 个人物${leaveText}${gravityText}。${continueText}`;
  } else if (gravityActive) {
    message = `传送带第 ${session.stepCount} 步未吸收到人物，但人物仍在垂直下落或全画布左右双向斜滑${gravityText}，暂不判定死局。`;
  } else if (session.road.length === 0) {
    status = 'empty';
    message = '传送带上暂无盒子，可继续选择队首盒子上阵。';
  } else {
    message = roadFull
      ? `传送带第 ${session.stepCount} 步未吸收到人物，重力已稳定，当前 ${session.roadCapacity} 个盒子无法继续推进。`
      : `传送带第 ${session.stepCount} 步未吸收到人物，可继续上阵其他颜色盒子。`;
  }
  session.message = message;
  return { absorbed, completed, gravity: gravityResult, message, status };
}

export function advanceSimulationStep(session: GameplaySession, config: GravityConfig): SimulationStepResult {
  if (!session.initialized) {
    session.message = '模拟尚未初始化。';
    return { absorbed: 0, completed: 0, gravity: { moved: 0, injected: 0, stable: true }, message: session.message, status: 'empty' };
  }
  if (!session.road.length) {
    session.message = '传送带上暂无盒子，请先选择队首盒子上阵。';
    return { absorbed: 0, completed: 0, gravity: { moved: 0, injected: 0, stable: true }, message: session.message, status: 'empty' };
  }

  session.stepCount += 1;
  const capacity = session.roadCapacity;
  for (const bucket of session.road) {
    bucket.lastPosition = bucket.position;
    bucket.position = (bucket.position + 1) % capacity;
    bucket.justWrapped = bucket.lastPosition === capacity - 1 && bucket.position === 0;
  }
  const result = absorbVisiblePeopleForStep(session);
  const gravityResult = simulateGravity({
    width: session.gridSize,
    height: session.gridSize,
    grid: session.grid,
    hiddenQueues: session.hiddenQueues,
    hiddenOffsets: session.hiddenOffsets
  }, config);
  session.gravityStable = gravityResult.stable;
  return evaluateSimulationState(session, result.absorbed, result.completed, gravityResult);
}

export function makeSimulationEntrySlotFree(session: GameplaySession): void {
  const occupied = new Map(session.road.map(bucket => [bucket.position, bucket]));
  if (!occupied.has(0)) return;
  const capacity = session.roadCapacity;
  let freePosition = 1;
  while (freePosition < capacity && occupied.has(freePosition)) freePosition += 1;
  if (freePosition >= capacity) return;
  for (let position = freePosition; position > 0; position -= 1) {
    const bucket = occupied.get(position - 1);
    if (!bucket) continue;
    bucket.lastPosition = bucket.position;
    bucket.position = position;
    bucket.justWrapped = false;
  }
}

export function deploySimulationBucket(session: GameplaySession, col: number): { ok: boolean; message: string } {
  if (session.road.length >= session.roadCapacity) {
    session.message = `传送带已达到 ${session.roadCapacity} 个盒子的上限，无法继续上阵。`;
    return { ok: false, message: session.message };
  }
  const queue = session.queues[col];
  if (!queue || !queue.length) {
    session.message = '该列队列已空。';
    return { ok: false, message: session.message };
  }
  makeSimulationEntrySlotFree(session);
  const bucket = queue.shift()!;
  bucket.position = 0;
  bucket.lastPosition = 0;
  bucket.justWrapped = false;
  session.road.push(bucket);
  session.message = `第 ${col + 1} 列队首盒子已从传送带左端上阵，将持续向右移动并循环吸收。`;
  return { ok: true, message: session.message };
}

/**
 * 玩法模拟的合成机制：传送带上同一颜色 ≥3 个桶时，合并为一个大桶，
 * 容量 = 三者容量之和，已吸收 = 三者已吸收之和，保留最早桶的位置，释放其余槽位。
 * 合成后的大桶仍可与后续上阵的同色小桶继续合并。
 */
export function mergeSameColorRoadBuckets(session: GameplaySession): { merged: number; freedSlots: number } {
  const byColor = new Map<number, RoadBucket[]>();
  for (const bucket of session.road) {
    const list = byColor.get(bucket.colorId) ?? [];
    list.push(bucket);
    byColor.set(bucket.colorId, list);
  }
  let merged = 0;
  let freedSlots = 0;
  for (const list of byColor.values()) {
    if (list.length < 3) continue;
    const capacity = list.reduce((sum, bucket) => sum + bucket.capacity, 0);
    const filled = list.reduce((sum, bucket) => sum + bucket.filled, 0);
    const keep = list[0];
    keep.capacity = capacity;
    keep.filled = Math.min(capacity, filled);
    const removeIds = new Set(list.slice(1).map(bucket => bucket.id));
    session.road = session.road.filter(bucket => !removeIds.has(bucket.id));
    merged += 1;
    freedSlots += list.length - 1;
  }
  return { merged, freedSlots };
}
