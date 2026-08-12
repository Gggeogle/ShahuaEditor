import { ABSORPTION_ROWS, COLOR_LIMIT, EMPTY_CELL, ROAD_CAPACITY } from '../../shared/constants/gameplay';
import type { BucketConfig } from '../../shared/models/bucket';
import type { BatchAnalysisSettings, BatchRunResult, BatchRunState } from '../../shared/models/simulation';
import { buildSimulationColumns, type GridInput } from './gravity-engine';
import { plannerPeopleCount, plannerTotalCounts, plannerVisibleCounts } from '../buckets/bucket-generator';
import { seededRandom } from '../buckets/bucket-generator';

export function batchCreateRunState(
  grids: GridInput,
  buckets: BucketConfig[],
  rows: number,
  cols: number,
  roadCapacity = ROAD_CAPACITY,
  absorptionRows = ABSORPTION_ROWS
): BatchRunState {
  const columns = buildSimulationColumns(grids).map(column => column.slice());
  const queues: BatchRunState['queues'] = Array.from({ length: cols }, () => []);
  for (let col = 0; col < cols; col += 1) {
    for (let row = 0; row < rows; row += 1) {
      const index = row * cols + col;
      const source = buckets[index];
      if (!source) continue;
      queues[col].push({
        bucketIndex: index,
        sourceRow: row,
        sourceCol: col,
        colorId: source.colorId,
        capacity: source.num,
        filled: 0,
        position: 0,
        bottleneckType: source.bottleneckType,
        gateGroupId: source.gateGroupId,
        gateRole: source.gateRole
      });
    }
  }
  const initialPeople = plannerPeopleCount(columns);
  return {
    roadCapacity,
    absorptionRows,
    columns,
    queues,
    road: [],
    completed: 0,
    initialPeople,
    removed: 0,
    decisionSteps: 0,
    physicsSteps: 0,
    gravityStable: true,
    firstBottleneckProgress: null,
    deadlockProgress: null,
    bottleneckSamples: 0,
    bottleneckRoadSum: 0,
    bottleneckChoiceSum: 0,
    firstRecoverySteps: null,
    bottleneckActiveSince: null,
    deploymentProgress: new Map(),
    stagnantSteps: 0,
    stagnationStartProgress: null,
    bottleneckCandidateStreak: 0,
    bottleneckCandidateStartProgress: null,
    peakBlockedBuckets: 0,
    minEffectiveRoadSlots: null,
    rareGateDeployProgress: null,
    rareGateMaxResidencySteps: 0,
    rareGateResidencySteps: 0,
    dualOversizeOverlapProgress: null,
    dualOversizeOverlapSteps: 0,
    maxConcurrentHardBlockers: 0
  };
}

export function batchPeopleCount(run: BatchRunState): number {
  return plannerPeopleCount(run.columns);
}

export function batchProgress(run: BatchRunState): number {
  const remaining = batchPeopleCount(run);
  return run.initialPeople > 0 ? Math.min(1, Math.max(0, (run.initialPeople - remaining) / run.initialPeople)) : 1;
}

export function batchVisibleCounts(run: BatchRunState): number[] {
  return plannerVisibleCounts(run.columns, run.absorptionRows);
}

export function batchAbsorb(run: BatchRunState): number {
  const candidates: Array<{ col: number; index: number; colorId: number; used: boolean }> = [];
  for (let depth = 0; depth < run.absorptionRows; depth += 1) {
    for (let col = 0; col < run.columns.length; col += 1) {
      const index = run.columns[col].length - 1 - depth;
      if (index >= 0) candidates.push({ col, index, colorId: run.columns[col][index], used: false });
    }
  }
  const removals: Array<{ col: number; index: number }> = [];
  let absorbed = 0;
  const movingOrder = [...run.road].sort((a, b) => a.position - b.position || a.bucketIndex - b.bucketIndex);
  for (const bucket of movingOrder) {
    let remaining = Math.max(0, bucket.capacity - bucket.filled);
    for (const candidate of candidates) {
      if (remaining <= 0) break;
      if (candidate.used || candidate.colorId !== bucket.colorId) continue;
      candidate.used = true;
      bucket.filled += 1;
      remaining -= 1;
      absorbed += 1;
      removals.push(candidate);
    }
  }
  const byColumn = new Map<number, number[]>();
  for (const item of removals) {
    if (!byColumn.has(item.col)) byColumn.set(item.col, []);
    byColumn.get(item.col)!.push(item.index);
  }
  for (const [col, indexes] of byColumn.entries()) {
    indexes.sort((a, b) => b - a);
    for (const index of indexes) run.columns[col].splice(index, 1);
  }
  const completedIds = new Set(run.road.filter(bucket => bucket.filled >= bucket.capacity).map(bucket => bucket.bucketIndex));
  if (completedIds.size) {
    run.completed += completedIds.size;
    run.road = run.road.filter(bucket => !completedIds.has(bucket.bucketIndex));
  }
  run.removed += absorbed;
  return absorbed;
}

/** 批量模型的无吸收帧轻量斜滑恢复（与精确重力同规则，但只在列模型上运行）。 */
export function batchRelaxColumnsDiagonally(run: BatchRunState, gridSize: number, maxSubSteps = 48): number {
  const width = run.columns.length;
  const height = gridSize;
  if (!width || !height) return 0;

  const grid = new Int16Array(width * height);
  grid.fill(EMPTY_CELL);
  const hiddenPrefixes: number[][] = Array.from({ length: width }, () => []);

  for (let col = 0; col < width; col += 1) {
    const column = run.columns[col];
    const visibleCount = Math.min(height, column.length);
    const hiddenCount = Math.max(0, column.length - visibleCount);
    hiddenPrefixes[col] = column.slice(0, hiddenCount);
    const visible = column.slice(hiddenCount);
    const startRow = height - visible.length;
    for (let index = 0; index < visible.length; index += 1) {
      grid[(startRow + index) * width + col] = visible[index];
    }
  }

  const center = (width - 1) / 2;
  let movedTotal = 0;
  for (let step = 0; step < maxSubSteps; step += 1) {
    const snapshot = grid.slice();
    const reserved = new Uint8Array(grid.length);
    const movedSources = new Uint8Array(grid.length);
    const moves: Array<{ sourceIndex: number; targetIndex: number; colorId: number }> = [];
    const xOrder: number[] = [];
    const leftEnd = Math.floor((width - 1) / 2);
    const rightStart = Math.ceil(width / 2);
    const appendLeft = () => { for (let x = 0; x <= leftEnd; x += 1) xOrder.push(x); };
    const appendRight = () => { for (let x = width - 1; x >= rightStart; x -= 1) xOrder.push(x); };
    if ((step & 1) === 0) { appendLeft(); appendRight(); }
    else { appendRight(); appendLeft(); }

    const reserveMove = (sourceIndex: number, targetIndex: number, colorId: number) => {
      if (movedSources[sourceIndex] || reserved[targetIndex]) return false;
      movedSources[sourceIndex] = 1;
      reserved[targetIndex] = 1;
      moves.push({ sourceIndex, targetIndex, colorId });
      return true;
    };

    for (let row = height - 2; row >= 0; row -= 1) {
      for (const col of xOrder) {
        const sourceIndex = row * width + col;
        const colorId = snapshot[sourceIndex];
        if (colorId === EMPTY_CELL) continue;
        const downRow = row + 1;
        const downIndex = downRow * width + col;
        if (snapshot[downIndex] === EMPTY_CELL && reserveMove(sourceIndex, downIndex, colorId)) continue;

        const canLeft = col > 0 && snapshot[downIndex - 1] === EMPTY_CELL;
        const canRight = col < width - 1 && snapshot[downIndex + 1] === EMPTY_CELL;
        if (!canLeft && !canRight) continue;

        const preferred = col < center ? -1 : col > center ? 1 : (((step + row) & 1) === 0 ? -1 : 1);
        const directions = canLeft && canRight ? [preferred, -preferred] : canLeft ? [-1] : [1];
        for (const direction of directions) {
          const targetCol = col + direction;
          if (targetCol < 0 || targetCol >= width) continue;
          const targetIndex = downRow * width + targetCol;
          if (snapshot[targetIndex] !== EMPTY_CELL) continue;
          if (reserveMove(sourceIndex, targetIndex, colorId)) break;
        }
      }
    }

    if (!moves.length) break;
    for (const move of moves) {
      grid[move.sourceIndex] = EMPTY_CELL;
      grid[move.targetIndex] = move.colorId;
    }
    movedTotal += moves.length;
  }

  if (movedTotal > 0) {
    for (let col = 0; col < width; col += 1) {
      const visible: number[] = [];
      for (let row = 0; row < height; row += 1) {
        const colorId = grid[row * width + col];
        if (colorId !== EMPTY_CELL) visible.push(colorId);
      }
      run.columns[col] = hiddenPrefixes[col].concat(visible);
    }
  }
  return movedTotal;
}

export function batchAdvancePhysics(run: BatchRunState, gridSize: number): { absorbed: number; gravity: { moved: number; injected: number; stable: boolean } } {
  run.physicsSteps += 1;
  for (const bucket of run.road) bucket.position = (bucket.position + 1) % run.roadCapacity;

  let absorbed = batchAbsorb(run);
  let moved = 0;
  if (absorbed <= 0 && run.road.length > 0 && batchPeopleCount(run) > 0) {
    moved = batchRelaxColumnsDiagonally(run, gridSize, 48);
    if (moved > 0) absorbed += batchAbsorb(run);
  }

  if (absorbed > 0 || moved > 0) {
    run.stagnantSteps = 0;
    run.stagnationStartProgress = null;
  } else {
    if (run.stagnantSteps === 0) run.stagnationStartProgress = batchProgress(run);
    run.stagnantSteps += 1;
  }
  run.gravityStable = moved === 0;
  return { absorbed, gravity: { moved, injected: 0, stable: moved === 0 } };
}

export function batchQueueHeads(run: BatchRunState): Array<{ col: number; bucket: BatchRunState['queues'][number][number] }> {
  const heads: Array<{ col: number; bucket: BatchRunState['queues'][number][number] }> = [];
  for (let col = 0; col < run.queues.length; col += 1) {
    const bucket = run.queues[col]?.[0];
    if (bucket) heads.push({ col, bucket });
  }
  return heads;
}

export function batchFutureColorDistance(run: BatchRunState, colorId: number, maxDepth = 8): number {
  let best = Number.POSITIVE_INFINITY;
  for (const column of run.columns) {
    for (let depth = 0; depth < Math.min(maxDepth, column.length); depth += 1) {
      if (column[column.length - 1 - depth] === colorId) {
        best = Math.min(best, depth);
        break;
      }
    }
  }
  return best;
}

export function batchCloneRunState(run: BatchRunState): BatchRunState {
  return {
    roadCapacity: run.roadCapacity,
    absorptionRows: run.absorptionRows,
    columns: run.columns.map(column => column.slice()),
    queues: run.queues.map(queue => queue.map(bucket => ({ ...bucket }))),
    road: run.road.map(bucket => ({ ...bucket })),
    completed: run.completed,
    initialPeople: run.initialPeople,
    removed: run.removed,
    decisionSteps: run.decisionSteps,
    physicsSteps: run.physicsSteps,
    gravityStable: run.gravityStable,
    firstBottleneckProgress: run.firstBottleneckProgress,
    deadlockProgress: run.deadlockProgress,
    bottleneckSamples: run.bottleneckSamples,
    bottleneckRoadSum: run.bottleneckRoadSum,
    bottleneckChoiceSum: run.bottleneckChoiceSum,
    firstRecoverySteps: run.firstRecoverySteps,
    bottleneckActiveSince: run.bottleneckActiveSince,
    deploymentProgress: new Map(run.deploymentProgress),
    stagnantSteps: run.stagnantSteps,
    stagnationStartProgress: run.stagnationStartProgress,
    bottleneckCandidateStreak: run.bottleneckCandidateStreak,
    bottleneckCandidateStartProgress: run.bottleneckCandidateStartProgress,
    peakBlockedBuckets: run.peakBlockedBuckets,
    minEffectiveRoadSlots: run.minEffectiveRoadSlots,
    rareGateDeployProgress: run.rareGateDeployProgress,
    rareGateMaxResidencySteps: run.rareGateMaxResidencySteps,
    rareGateResidencySteps: run.rareGateResidencySteps,
    dualOversizeOverlapProgress: run.dualOversizeOverlapProgress,
    dualOversizeOverlapSteps: run.dualOversizeOverlapSteps,
    maxConcurrentHardBlockers: run.maxConcurrentHardBlockers
  };
}

/** Hard80 指标统计：阻塞桶、有效槽位、稀有门闩驻留、双大桶重叠。 */
export function updateHardGateMetrics(run: BatchRunState): void {
  const visible = batchVisibleCounts(run);
  const effective = run.road.filter(bucket => bucket.filled < bucket.capacity && visible[bucket.colorId] > 0).length;
  const effectiveSlots = effective + Math.max(0, run.roadCapacity - run.road.length);
  if (run.minEffectiveRoadSlots === null || effectiveSlots < run.minEffectiveRoadSlots) {
    run.minEffectiveRoadSlots = effectiveSlots;
  }
  const blocked = run.road.length - effective;
  if (blocked > run.peakBlockedBuckets) run.peakBlockedBuckets = blocked;
  const hardBlockers = run.road.filter(bucket =>
    bucket.gateRole === 'rare_front' || bucket.gateRole === 'dual_a' || bucket.gateRole === 'dual_b'
  ).length;
  if (hardBlockers > run.maxConcurrentHardBlockers) run.maxConcurrentHardBlockers = hardBlockers;
  const rare = run.road.find(bucket => bucket.gateRole === 'rare_front');
  if (rare) {
    if (run.rareGateDeployProgress === null) run.rareGateDeployProgress = batchProgress(run);
    run.rareGateResidencySteps += 1;
    if (run.rareGateResidencySteps > run.rareGateMaxResidencySteps) {
      run.rareGateMaxResidencySteps = run.rareGateResidencySteps;
    }
  } else {
    run.rareGateResidencySteps = 0;
  }
  const hasDualA = run.road.some(bucket => bucket.gateRole === 'dual_a');
  const hasDualB = run.road.some(bucket => bucket.gateRole === 'dual_b');
  if (hasDualA && hasDualB) {
    if (run.dualOversizeOverlapProgress === null) run.dualOversizeOverlapProgress = batchProgress(run);
    run.dualOversizeOverlapSteps += 1;
  }
}

export function batchSettleRoad(run: BatchRunState, gridSize: number, maxCycles = 48): { absorbed: number; completed: number } {
  let absorbedTotal = 0;
  const completedBefore = run.completed;
  for (let cycle = 0; cycle < maxCycles; cycle += 1) {
    const result = batchAdvancePhysics(run, gridSize);
    absorbedTotal += result.absorbed;
    if (result.absorbed <= 0 && result.gravity.moved <= 0) break;
    if (batchPeopleCount(run) <= 0) break;
  }
  return { absorbed: absorbedTotal, completed: run.completed - completedBefore };
}

export function batchRoadCapacityRisk(run: BatchRunState): { excess: number; riskyColors: number } {
  const remainingByColor = plannerTotalCounts(run.columns);
  const demandByColor = new Array(COLOR_LIMIT).fill(0);
  for (const bucket of run.road) demandByColor[bucket.colorId] += Math.max(0, bucket.capacity - bucket.filled);
  let excess = 0;
  let riskyColors = 0;
  for (let colorId = 0; colorId < demandByColor.length; colorId += 1) {
    const over = Math.max(0, demandByColor[colorId] - remainingByColor[colorId]);
    if (over > 0) {
      excess += over;
      riskyColors += 1;
    }
  }
  return { excess, riskyColors };
}

export function batchOptimalCandidateScore(run: BatchRunState, col: number, gridSize: number): number {
  const test = batchCloneRunState(run);
  const progressBefore = batchProgress(test);
  const completedBefore = test.completed;
  if (!batchDeploy(test, col)) return Number.NEGATIVE_INFINITY;
  const settle = batchSettleRoad(test, gridSize, 48);
  const progressAfter = batchProgress(test);
  if (batchPeopleCount(test) <= 0) return 1000000 + (1 - progressBefore) * 10000;
  const snapshot = batchPressureSnapshot(test, 3, 2, gridSize);
  if (batchHardDeadlock(test, snapshot)) return -1000000;

  const risk = batchRoadCapacityRisk(test);
  const headDiversity = new Set(batchQueueHeads(test).map(entry => entry.bucket.colorId)).size;
  const roadDiversity = new Set(test.road.map(bucket => bucket.colorId)).size;
  const freeSlots = test.roadCapacity - test.road.length;
  const progressGain = progressAfter - progressBefore;
  const completedGain = test.completed - completedBefore;
  const currentVisible = batchVisibleCounts(test);
  const nextUsefulHeads = batchQueueHeads(test).filter(entry => currentVisible[entry.bucket.colorId] > 0).length;

  return progressGain * 9000
    + settle.absorbed * 7
    + completedGain * 520
    + freeSlots * 80
    + snapshot.roadEffective * 55
    + nextUsefulHeads * 42
    + headDiversity * 18
    + roadDiversity * 12
    - risk.excess * 4.5
    - risk.riskyColors * 180
    - (snapshot.bottleneck ? 120 : 0)
    - test.road.length * 16;
}

export function batchSelectColumn(run: BatchRunState, strategyId: string, random: () => number, gridSize: number): number | null {
  if (run.road.length >= run.roadCapacity) return null;
  const heads = batchQueueHeads(run);
  if (!heads.length) return null;
  const visible = batchVisibleCounts(run);
  const scored = heads.map(entry => {
    const bucket = entry.bucket;
    const match = visible[bucket.colorId] || 0;
    const fillRatio = Math.min(bucket.capacity, match) / Math.max(1, bucket.capacity);
    const futureDistance = batchFutureColorDistance(run, bucket.colorId, 8);
    const sameRoadCount = run.road.filter(item => item.colorId === bucket.colorId).length;
    return { ...entry, match, fillRatio, futureDistance, sameRoadCount, tie: random() };
  });

  if (strategyId === 'risk') {
    if (random() < 0.28) {
      const risky = scored.filter(item => item.match === 0).sort((a, b) => b.futureDistance - a.futureDistance || a.tie - b.tie);
      if (risky.length) return risky[0].col;
    }
    scored.sort((a, b) => b.match - a.match || b.fillRatio - a.fillRatio || a.futureDistance - b.futureDistance || a.tie - b.tie);
    return scored[0].col;
  }
  const immediatelyUseful = scored.filter(item => item.match > 0);
  const roadCanProgress = run.road.some(bucket => bucket.filled < bucket.capacity && visible[bucket.colorId] > 0);
  if (strategyId === 'small') {
    const pool = immediatelyUseful.length ? immediatelyUseful : roadCanProgress ? [] : scored;
    if (!pool.length) return null;
    pool.sort((a, b) => a.bucket.capacity - b.bucket.capacity || b.fillRatio - a.fillRatio || b.match - a.match || a.futureDistance - b.futureDistance || a.tie - b.tie);
    return pool[0].col;
  }
  if (strategyId === 'visible') {
    const pool = immediatelyUseful.length ? immediatelyUseful : roadCanProgress ? [] : scored;
    if (!pool.length) return null;
    pool.sort((a, b) => b.match - a.match || b.fillRatio - a.fillRatio || a.bucket.capacity - b.bucket.capacity || a.futureDistance - b.futureDistance || a.tie - b.tie);
    return pool[0].col;
  }
  const optimalPool = immediatelyUseful.length ? immediatelyUseful : roadCanProgress ? [] : scored;
  if (!optimalPool.length) return null;
  const evaluated = optimalPool.map(item => ({ ...item, lookaheadScore: batchOptimalCandidateScore(run, item.col, gridSize) }));
  evaluated.sort((a, b) => b.lookaheadScore - a.lookaheadScore || b.fillRatio - a.fillRatio || b.match - a.match || a.tie - b.tie);
  return evaluated[0].col;
}

export function batchDeploy(run: BatchRunState, col: number): boolean {
  const queue = run.queues[col];
  if (!queue?.length || run.road.length >= run.roadCapacity) return false;
  const occupied = new Map(run.road.map(bucket => [bucket.position, bucket]));
  if (occupied.has(0)) {
    let freePosition = 1;
    while (freePosition < run.roadCapacity && occupied.has(freePosition)) freePosition += 1;
    if (freePosition < run.roadCapacity) {
      for (let position = freePosition; position > 0; position -= 1) {
        const bucket = occupied.get(position - 1);
        if (bucket) bucket.position = position;
      }
    }
  }
  const bucket = queue.shift()!;
  bucket.position = 0;
  bucket.filled = 0;
  run.road.push(bucket);
  if (!run.deploymentProgress.has(bucket.bucketIndex)) run.deploymentProgress.set(bucket.bucketIndex, batchProgress(run));
  return true;
}

export function batchAutonomousRelief(
  run: BatchRunState,
  gridSize: number,
  maxCycles = 18
): { relieves: boolean; completed: number; absorbed: number; continuous: boolean; progressGain: number } {
  if (!run.road.length || batchPeopleCount(run) <= 0) {
    return { relieves: false, completed: 0, absorbed: 0, continuous: false, progressGain: 0 };
  }
  const test = batchCloneRunState(run);
  const completedBefore = test.completed;
  const roadBefore = test.road.length;
  const progressBefore = batchProgress(test);
  let absorbedTotal = 0;
  let continuousCycles = 0;

  for (let cycle = 0; cycle < maxCycles; cycle += 1) {
    const result = batchAdvancePhysics(test, gridSize);
    absorbedTotal += result.absorbed;
    if (result.absorbed > 0 || result.gravity.moved > 0) continuousCycles += 1;
    else break;

    if (batchPeopleCount(test) <= 0 || test.completed > completedBefore || test.road.length < roadBefore) {
      return {
        relieves: true,
        completed: test.completed - completedBefore,
        absorbed: absorbedTotal,
        continuous: true,
        progressGain: batchProgress(test) - progressBefore
      };
    }
  }

  const continuous = continuousCycles >= maxCycles && absorbedTotal > 0;
  return {
    relieves: continuous,
    completed: test.completed - completedBefore,
    absorbed: absorbedTotal,
    continuous,
    progressGain: batchProgress(test) - progressBefore
  };
}

export interface PressureSnapshot {
  visible: number[];
  roadEffective: number;
  roadBlocked: number;
  headEffective: number;
  effectiveChoices: number;
  queuedBucketCount: number;
  totalRemainingBuckets: number;
  hasQueuePressure: boolean;
  hasPendingDecision: boolean;
  autonomousRelief: ReturnType<typeof batchAutonomousRelief>;
  bottleneckCandidate: boolean;
  bottleneck: boolean;
}

export function batchPressureSnapshot(
  run: BatchRunState,
  roadThreshold: number,
  choiceThreshold: number,
  gridSize: number
): PressureSnapshot {
  const visible = batchVisibleCounts(run);
  const activeRoad = run.road.filter(bucket => bucket.filled < bucket.capacity);
  const roadEffective = activeRoad.filter(bucket => visible[bucket.colorId] > 0).length;
  const roadBlocked = Math.max(0, activeRoad.length - roadEffective);
  const queueHeads = batchQueueHeads(run);
  const headEffective = run.road.length < run.roadCapacity
    ? queueHeads.filter(entry => visible[entry.bucket.colorId] > 0).length
    : 0;
  const effectiveChoices = roadEffective + headEffective;
  const blockedRequired = Math.max(1, roadThreshold - 1);
  const queuedBucketCount = run.queues.reduce((sum, queue) => sum + queue.length, 0);
  const totalRemainingBuckets = run.road.length + queuedBucketCount;
  const hasQueuePressure = totalRemainingBuckets > run.roadCapacity;
  const hasPendingDecision = run.road.length < run.roadCapacity && queueHeads.length > 0;
  const basePressure = run.road.length >= roadThreshold
    && roadBlocked >= blockedRequired
    && effectiveChoices <= choiceThreshold
    && hasQueuePressure
    && hasPendingDecision
    && batchPeopleCount(run) > 0;
  const autonomousRelief = basePressure
    ? batchAutonomousRelief(run, gridSize, 18)
    : { relieves: false, completed: 0, absorbed: 0, continuous: false, progressGain: 0 };
  const bottleneckCandidate = basePressure && !autonomousRelief.relieves;
  return {
    visible,
    roadEffective,
    roadBlocked,
    headEffective,
    effectiveChoices,
    queuedBucketCount,
    totalRemainingBuckets,
    hasQueuePressure,
    hasPendingDecision,
    autonomousRelief,
    bottleneckCandidate,
    bottleneck: bottleneckCandidate
  };
}

export function batchHardDeadlock(run: BatchRunState, snapshot: PressureSnapshot): boolean {
  if (batchPeopleCount(run) <= 0 || !run.gravityStable) return false;
  const confirmedStable = run.stagnantSteps >= 3;
  if (!confirmedStable) return false;
  if (run.road.length >= run.roadCapacity && snapshot.roadEffective === 0) return true;
  if (run.road.length < run.roadCapacity && batchQueueHeads(run).length === 0 && snapshot.roadEffective === 0) return true;
  return false;
}

export function batchRecordDeadlockProgress(run: BatchRunState): void {
  if (run.deadlockProgress !== null) return;
  const start = Number.isFinite(run.stagnationStartProgress as number)
    ? run.stagnationStartProgress as number
    : batchProgress(run);
  run.deadlockProgress = Math.min(1, Math.max(0, start));
}

export function batchUpdateBottleneck(run: BatchRunState, snapshot: PressureSnapshot, confirmSteps = 3): void {
  if (snapshot.bottleneckCandidate) {
    if (run.bottleneckCandidateStreak === 0) {
      run.bottleneckCandidateStartProgress = batchProgress(run);
    }
    run.bottleneckCandidateStreak += 1;

    if (run.bottleneckCandidateStreak >= confirmSteps) {
      const progress = Number.isFinite(run.bottleneckCandidateStartProgress as number)
        ? run.bottleneckCandidateStartProgress as number
        : batchProgress(run);
      if (run.firstBottleneckProgress === null) run.firstBottleneckProgress = progress;
      run.bottleneckSamples += 1;
      run.bottleneckRoadSum += run.road.length;
      run.bottleneckChoiceSum += snapshot.effectiveChoices;
      if (run.bottleneckActiveSince === null) run.bottleneckActiveSince = run.decisionSteps;
    }
  } else {
    run.bottleneckCandidateStreak = 0;
    run.bottleneckCandidateStartProgress = null;
    if (run.bottleneckActiveSince !== null && run.firstRecoverySteps === null) {
      run.firstRecoverySteps = Math.max(0, run.decisionSteps - run.bottleneckActiveSince);
      run.bottleneckActiveSince = null;
    }
  }
}

export function batchRunOne(
  strategyId: string,
  seed: number,
  settings: BatchAnalysisSettings,
  grids: GridInput,
  buckets: BucketConfig[],
  rows: number,
  cols: number,
  roadCapacity = ROAD_CAPACITY,
  absorptionRows = ABSORPTION_ROWS
): BatchRunResult {
  const random = seededRandom(seed);
  const run = batchCreateRunState(grids, buckets, rows, cols, roadCapacity, absorptionRows);
  let outcome: 'win' | 'deadlock' | 'timeout' = 'timeout';

  for (let step = 0; step < settings.maxSteps; step += 1) {
    run.decisionSteps = step;
    updateHardGateMetrics(run);
    if (batchPeopleCount(run) <= 0) { outcome = 'win'; break; }

    let snapshot = batchPressureSnapshot(run, settings.roadThreshold, settings.choiceThreshold, grids.size);
    if (batchHardDeadlock(run, snapshot)) {
      batchRecordDeadlockProgress(run);
      outcome = 'deadlock';
      break;
    }

    let deployed = false;
    const col = batchSelectColumn(run, strategyId, random, grids.size);
    if (col !== null) deployed = batchDeploy(run, col);
    const physics = batchAdvancePhysics(run, grids.size);

    snapshot = batchPressureSnapshot(run, settings.roadThreshold, settings.choiceThreshold, grids.size);
    batchUpdateBottleneck(run, snapshot, settings.bottleneckConfirmSteps);
    if (batchPeopleCount(run) <= 0) { outcome = 'win'; break; }
    if (batchHardDeadlock(run, snapshot)) {
      batchRecordDeadlockProgress(run);
      outcome = 'deadlock';
      break;
    }

    if (!deployed && physics.absorbed === 0 && physics.gravity.moved === 0 && physics.gravity.injected === 0 && run.stagnantSteps > 8) {
      if (run.road.length >= run.roadCapacity || batchQueueHeads(run).length === 0) {
        batchRecordDeadlockProgress(run);
        outcome = 'deadlock';
        break;
      }
    }
  }

  const finalProgress = batchProgress(run);
  return {
    strategyId,
    outcome,
    win: outcome === 'win',
    hardDeadlock: outcome === 'deadlock',
    timeout: outcome === 'timeout',
    finalProgress,
    firstBottleneckProgress: run.firstBottleneckProgress,
    deadlockProgress: run.deadlockProgress,
    averageBottleneckRoad: run.bottleneckSamples ? run.bottleneckRoadSum / run.bottleneckSamples : null,
    averageBottleneckChoices: run.bottleneckSamples ? run.bottleneckChoiceSum / run.bottleneckSamples : null,
    firstRecoverySteps: run.firstRecoverySteps,
    deploymentProgress: run.deploymentProgress,
    decisionSteps: run.decisionSteps,
    peakBlockedBuckets: run.peakBlockedBuckets,
    minEffectiveRoadSlots: run.minEffectiveRoadSlots,
    rareGateDeployProgress: run.rareGateDeployProgress,
    rareGateMaxResidencySteps: run.rareGateMaxResidencySteps,
    dualOversizeOverlapProgress: run.dualOversizeOverlapProgress,
    dualOversizeOverlapSteps: run.dualOversizeOverlapSteps,
    maxConcurrentHardBlockers: run.maxConcurrentHardBlockers
  };
}

export function batchPercentile(values: number[], ratio: number): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * ratio));
  const low = Math.floor(index);
  const high = Math.ceil(index);
  if (low === high) return sorted[low];
  const weight = index - low;
  return sorted[low] * (1 - weight) + sorted[high] * weight;
}
