import { ABSORPTION_ROWS, BATCH_STRATEGIES, NORMAL_STRATEGY_IDS, ROAD_CAPACITY } from '../../shared/constants/gameplay';
import type { BucketConfig } from '../../shared/models/bucket';
import type {
  BatchAnalysisResult,
  BatchAnalysisSettings,
  BottleneckAnalysisSummary,
  BucketDeploymentRange,
  StrategyStats
} from '../../shared/models/simulation';
import { batchPercentile, batchRunOne } from './strategy-engine';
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
  const hardAccum = {
    peakBlockedBuckets: 0,
    minEffectiveRoadSlotsSum: 0,
    minEffectiveRoadSlotsCount: 0,
    rareGateDeploySum: 0,
    rareGateDeployCount: 0,
    rareGateMaxResidencySum: 0,
    dualOversizeOverlapSum: 0,
    dualOversizeOverlapCount: 0,
    dualOversizeOverlapStepsSum: 0,
    maxConcurrentHardBlockers: 0
  };
  const results: BatchAnalysisResult = {
    totalRuns: 0,
    totalWins: 0,
    totalDeadlocks: 0,
    totalTimeouts: 0,
    bottleneckProgresses: [],
    deadlockProgresses: [],
    strategyStats,
    bucketRanges,
    hard: {
      peakBlockedBuckets: 0,
      minEffectiveRoadSlots: null,
      rareGateDeployProgress: null,
      rareGateMaxResidencySteps: 0,
      dualOversizeOverlapProgress: null,
      dualOversizeOverlapSteps: 0,
      maxConcurrentHardBlockers: 0,
      rareGateDeploySamples: 0,
      dualOverlapSamples: 0
    },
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
      hardAccum.peakBlockedBuckets += result.peakBlockedBuckets;
      hardAccum.maxConcurrentHardBlockers += result.maxConcurrentHardBlockers;
      hardAccum.rareGateMaxResidencySum += result.rareGateMaxResidencySteps;
      hardAccum.dualOversizeOverlapStepsSum += result.dualOversizeOverlapSteps;
      if (result.minEffectiveRoadSlots != null) {
        hardAccum.minEffectiveRoadSlotsSum += result.minEffectiveRoadSlots;
        hardAccum.minEffectiveRoadSlotsCount += 1;
      }
      if (result.rareGateDeployProgress != null) {
        hardAccum.rareGateDeploySum += result.rareGateDeployProgress;
        hardAccum.rareGateDeployCount += 1;
      }
      if (result.dualOversizeOverlapProgress != null) {
        hardAccum.dualOversizeOverlapSum += result.dualOversizeOverlapProgress;
        hardAccum.dualOversizeOverlapCount += 1;
      }
      results.totalRuns += 1;
      results.totalWins += result.win ? 1 : 0;
      results.totalDeadlocks += result.hardDeadlock ? 1 : 0;
      results.totalTimeouts += result.timeout ? 1 : 0;
    }
  }
  const runCount = Math.max(1, results.totalRuns);
  results.hard = {
    peakBlockedBuckets: hardAccum.peakBlockedBuckets / runCount,
    minEffectiveRoadSlots: hardAccum.minEffectiveRoadSlotsCount > 0
      ? hardAccum.minEffectiveRoadSlotsSum / hardAccum.minEffectiveRoadSlotsCount
      : null,
    rareGateDeployProgress: hardAccum.rareGateDeployCount > 0
      ? hardAccum.rareGateDeploySum / hardAccum.rareGateDeployCount
      : null,
    rareGateMaxResidencySteps: hardAccum.rareGateMaxResidencySum / runCount,
    dualOversizeOverlapProgress: hardAccum.dualOversizeOverlapCount > 0
      ? hardAccum.dualOversizeOverlapSum / hardAccum.dualOversizeOverlapCount
      : null,
    dualOversizeOverlapSteps: hardAccum.dualOversizeOverlapStepsSum / runCount,
    maxConcurrentHardBlockers: hardAccum.maxConcurrentHardBlockers / runCount,
    rareGateDeploySamples: hardAccum.rareGateDeployCount,
    dualOverlapSamples: hardAccum.dualOversizeOverlapCount
  };
  return results;
}

/** 从多策略批量结果中统一计算 P10/P50/P90、卡点触发率、硬死局率与桶上阵区间。 */
export function summarizeBottleneckAnalysis(results: BatchAnalysisResult): BottleneckAnalysisSummary {
  const normalStats = NORMAL_STRATEGY_IDS
    .map(id => results.strategyStats[id])
    .filter((stats): stats is StrategyStats => Boolean(stats));
  const normalRuns = normalStats.reduce((sum, stats) => sum + stats.runs, 0);
  const normalDeadlocks = normalStats.reduce((sum, stats) => sum + stats.deadlocks, 0);
  const normalBottleneck = normalStats.reduce((sum, stats) => sum + stats.bottleneckProgresses.length, 0);
  const optimal = results.strategyStats.optimal;
  const bucketRanges: BucketDeploymentRange[] = results.bucketRanges.map((range, bucketIndex) => {
    const average = range.count > 0 ? range.sum / range.count : null;
    const min = range.count > 0 ? range.min : null;
    const max = range.count > 0 ? range.max : null;
    return {
      bucketIndex,
      count: range.count,
      minProgress: min,
      averageProgress: average,
      maxProgress: max,
      span: min != null && max != null ? max - min : null
    };
  });
  return {
    totalRuns: results.totalRuns,
    winRate: results.totalRuns > 0 ? results.totalWins / results.totalRuns : 0,
    normalDeadlockRate: normalRuns > 0 ? normalDeadlocks / normalRuns : 0,
    allDeadlockRate: results.totalRuns > 0 ? results.totalDeadlocks / results.totalRuns : 0,
    bottleneckRate: normalRuns > 0 ? normalBottleneck / normalRuns : 0,
    bottleneckP10: batchPercentile(results.bottleneckProgresses, 0.1),
    bottleneckP50: batchPercentile(results.bottleneckProgresses, 0.5),
    bottleneckP90: batchPercentile(results.bottleneckProgresses, 0.9),
    deadlockP50: batchPercentile(results.deadlockProgresses, 0.5),
    optimalWinRate: optimal && optimal.runs > 0 ? optimal.wins / optimal.runs : 0,
    bucketRanges,
    rareGateDeployProgress: results.hard.rareGateDeployProgress,
    dualOversizeOverlapProgress: results.hard.dualOversizeOverlapProgress,
    maxConcurrentBlockedBuckets: results.hard.peakBlockedBuckets,
    minEffectiveRoadSlots: results.hard.minEffectiveRoadSlots,
    naturalPassRate: optimal && optimal.runs > 0 ? optimal.wins / optimal.runs : 0,
    requiresRescue: Boolean(
      results.hard.dualOverlapSamples > 0
      && results.hard.minEffectiveRoadSlots != null
      && results.hard.minEffectiveRoadSlots <= 2
    )
  };
}
