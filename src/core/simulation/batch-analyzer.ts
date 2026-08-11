import { ABSORPTION_ROWS, BATCH_STRATEGIES, ROAD_CAPACITY } from '../../shared/constants/gameplay';
import type { BucketConfig } from '../../shared/models/bucket';
import type { BatchAnalysisResult, BatchAnalysisSettings, StrategyStats } from '../../shared/models/simulation';
import { batchRunOne } from './strategy-engine';
import type { GridInput } from './gravity-engine';

export function batchEmptyStrategyStats(strategy: { id: string; name: string; description: string }): StrategyStats {
  return {
    ...strategy,
    runs: 0,
    wins: 0,
    deadlocks: 0,
    timeouts: 0,
    bottleneckProgresses: [],
    deadlockProgresses: [],
    finalProgressSum: 0,
    bottleneckRoadSum: 0,
    bottleneckRoadCount: 0,
    bottleneckChoiceSum: 0,
    bottleneckChoiceCount: 0
  };
}

export interface BatchAnalysisInput {
  grids: GridInput;
  buckets: BucketConfig[];
  rows: number;
  cols: number;
  bucketCount: number;
  roadCapacity?: number;
  absorptionRows?: number;
}

/**
 * 多策略批量分析（纯函数，可在 Web Worker 中运行）。
 * 与原版 runBatchAnalysis 聚合逻辑一致，不依赖 DOM。
 */
export function analyzeLevel(input: BatchAnalysisInput, settings: BatchAnalysisSettings): BatchAnalysisResult {
  const runsPerStrategy = settings.runsPerStrategy;
  const baseSeed = settings.seed;
  const totalRuns = runsPerStrategy * BATCH_STRATEGIES.length;
  const strategyStats: Record<string, StrategyStats> = Object.fromEntries(
    BATCH_STRATEGIES.map(strategy => [strategy.id, batchEmptyStrategyStats(strategy)])
  );
  const bucketRanges = input.buckets.map(() => ({ count: 0, sum: 0, min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY }));
  const results: BatchAnalysisResult = {
    totalRuns: 0,
    totalWins: 0,
    totalDeadlocks: 0,
    totalTimeouts: 0,
    bottleneckProgresses: [],
    deadlockProgresses: [],
    strategyStats,
    bucketRanges,
    settings: {
      runsPerStrategy: settings.runsPerStrategy,
      seed: settings.seed,
      roadThreshold: settings.roadThreshold,
      choiceThreshold: settings.choiceThreshold,
      maxSteps: settings.maxSteps,
      bottleneckConfirmSteps: settings.bottleneckConfirmSteps,
      gravitySubSteps: settings.gravitySubSteps
    }
  };

  for (let strategyIndex = 0; strategyIndex < BATCH_STRATEGIES.length; strategyIndex += 1) {
    const strategy = BATCH_STRATEGIES[strategyIndex];
    for (let runIndex = 0; runIndex < runsPerStrategy; runIndex += 1) {
      const seed = (baseSeed + strategyIndex * 1000003 + runIndex * 9176) | 0;
      const result = batchRunOne(
        strategy.id,
        seed,
        settings,
        input.grids,
        input.buckets,
        input.rows,
        input.cols,
        input.roadCapacity ?? ROAD_CAPACITY,
        input.absorptionRows ?? ABSORPTION_ROWS
      );
      const stats = strategyStats[strategy.id];
      stats.runs += 1;
      stats.wins += result.win ? 1 : 0;
      stats.deadlocks += result.hardDeadlock ? 1 : 0;
      stats.timeouts += result.timeout ? 1 : 0;
      stats.finalProgressSum += result.finalProgress;
      if (result.firstBottleneckProgress !== null) {
        stats.bottleneckProgresses.push(result.firstBottleneckProgress);
        results.bottleneckProgresses.push(result.firstBottleneckProgress);
      }
      if (result.deadlockProgress !== null) {
        stats.deadlockProgresses.push(result.deadlockProgress);
        results.deadlockProgresses.push(result.deadlockProgress);
      }
      if (result.averageBottleneckRoad !== null) {
        stats.bottleneckRoadSum += result.averageBottleneckRoad;
        stats.bottleneckRoadCount += 1;
      }
      if (result.averageBottleneckChoices !== null) {
        stats.bottleneckChoiceSum += result.averageBottleneckChoices;
        stats.bottleneckChoiceCount += 1;
      }
      for (const [bucketIndex, progress] of result.deploymentProgress.entries()) {
        const range = bucketRanges[bucketIndex];
        if (!range) continue;
        range.count += 1;
        range.sum += progress;
        range.min = Math.min(range.min, progress);
        range.max = Math.max(range.max, progress);
      }
      results.totalRuns += 1;
      results.totalWins += result.win ? 1 : 0;
      results.totalDeadlocks += result.hardDeadlock ? 1 : 0;
      results.totalTimeouts += result.timeout ? 1 : 0;
    }
  }
  return results;
}
