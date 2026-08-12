import { describe, expect, it } from 'vitest';
import {
  candidateMeetsHardConstraints,
  candidateMeetsTargets,
  DEFAULT_BOTTLENECK_TARGET,
  scoreBottleneckCandidate
} from '../../src/core/buckets/bucket-layout-tuner';
import { summarizeBottleneckAnalysis } from '../../src/core/simulation/batch-analyzer';
import type { BatchAnalysisResult, BottleneckAnalysisSummary } from '../../src/shared/models/simulation';

function summary(partial: Partial<BottleneckAnalysisSummary>): BottleneckAnalysisSummary {
  return {
    totalRuns: 120,
    winRate: 0.95,
    normalDeadlockRate: 0.02,
    allDeadlockRate: 0.03,
    bottleneckRate: 0.85,
    bottleneckP10: 0.74,
    bottleneckP50: 0.80,
    bottleneckP90: 0.86,
    deadlockP50: 0.9,
    optimalWinRate: 1,
    bucketRanges: [],
    rareGateDeployProgress: null,
    dualOversizeOverlapProgress: null,
    maxConcurrentBlockedBuckets: 0,
    minEffectiveRoadSlots: null,
    naturalPassRate: 1,
    requiresRescue: false,
    ...partial
  } as BottleneckAnalysisSummary;
}

describe('80%卡点自动调参', () => {
  it('卡点明显过早：评分升高，且硬约束仍可通过（靠距离惩罚区分）', () => {
    const s = summary({ bottleneckP50: 0.66, bottleneckP10: 0.60, bottleneckP90: 0.72 });
    const earlyScore = scoreBottleneckCandidate(s, DEFAULT_BOTTLENECK_TARGET);
    const goodScore = scoreBottleneckCandidate(summary({}), DEFAULT_BOTTLENECK_TARGET);
    expect(earlyScore).toBeGreaterThan(goodScore);
    expect(candidateMeetsHardConstraints(s)).toBe(true);
  });

  it('卡点明显过晚：评分升高', () => {
    const s = summary({ bottleneckP50: 0.92, bottleneckP90: 0.98 });
    expect(scoreBottleneckCandidate(s, DEFAULT_BOTTLENECK_TARGET)).toBeGreaterThan(
      scoreBottleneckCandidate(summary({}), DEFAULT_BOTTLENECK_TARGET)
    );
  });

  it('普通策略硬死局率过高：候选被硬约束淘汰', () => {
    const s = summary({ normalDeadlockRate: 0.20 });
    expect(candidateMeetsHardConstraints(s)).toBe(false);
  });

  it('最优策略不是 100%：强烈淘汰（高分 + 硬约束失败）', () => {
    const s = summary({ optimalWinRate: 0.9 });
    expect(candidateMeetsHardConstraints(s)).toBe(false);
    expect(scoreBottleneckCandidate(s, DEFAULT_BOTTLENECK_TARGET)).toBeGreaterThan(2000);
  });

  it('没有任何持续卡点：评分很差', () => {
    const s = summary({ bottleneckP50: null, bottleneckP10: null, bottleneckP90: null, bottleneckRate: 0.1 });
    expect(scoreBottleneckCandidate(s, DEFAULT_BOTTLENECK_TARGET)).toBe(5000);
    expect(candidateMeetsHardConstraints(s)).toBe(false);
  });

  it('P50=80%、P10>=72%、P90<=88%、死局<=5%：判定合格', () => {
    const s = summary({});
    expect(candidateMeetsHardConstraints(s)).toBe(true);
    expect(candidateMeetsTargets(s, DEFAULT_BOTTLENECK_TARGET)).toBe(true);
  });

  it('summarizeBottleneckAnalysis 计算 P10/P50/P90 与桶上阵区间', () => {
    const result: BatchAnalysisResult = {
      totalRuns: 40,
      totalWins: 40,
      totalDeadlocks: 0,
      totalTimeouts: 0,
      bottleneckProgresses: [0.72, 0.78, 0.80, 0.84],
      deadlockProgresses: [],
      strategyStats: {
        optimal: { id: 'optimal', name: '', description: '', runs: 10, wins: 10, deadlocks: 0, timeouts: 0, bottleneckProgresses: [0.8], deadlockProgresses: [], finalProgressSum: 10, bottleneckRoadSum: 0, bottleneckRoadCount: 0, bottleneckChoiceSum: 0, bottleneckChoiceCount: 0 },
        visible: { id: 'visible', name: '', description: '', runs: 10, wins: 10, deadlocks: 0, timeouts: 0, bottleneckProgresses: [0.78], deadlockProgresses: [], finalProgressSum: 10, bottleneckRoadSum: 0, bottleneckRoadCount: 0, bottleneckChoiceSum: 0, bottleneckChoiceCount: 0 },
        small: { id: 'small', name: '', description: '', runs: 10, wins: 10, deadlocks: 0, timeouts: 0, bottleneckProgresses: [0.84], deadlockProgresses: [], finalProgressSum: 10, bottleneckRoadSum: 0, bottleneckRoadCount: 0, bottleneckChoiceSum: 0, bottleneckChoiceCount: 0 },
        risk: { id: 'risk', name: '', description: '', runs: 10, wins: 10, deadlocks: 0, timeouts: 0, bottleneckProgresses: [], deadlockProgresses: [], finalProgressSum: 10, bottleneckRoadSum: 0, bottleneckRoadCount: 0, bottleneckChoiceSum: 0, bottleneckChoiceCount: 0 }
      },
      bucketRanges: [
        { count: 3, sum: 2.4, min: 0.7, max: 0.9 }
      ],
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
        runsPerStrategy: 10,
        seed: 1,
        roadThreshold: 3,
        choiceThreshold: 2,
        maxSteps: 4000,
        bottleneckConfirmSteps: 3,
        gravitySubSteps: 12
      }
    };
    const s = summarizeBottleneckAnalysis(result);
    expect(s.optimalWinRate).toBe(1);
    expect(s.normalDeadlockRate).toBe(0);
    expect(s.bottleneckP50).toBeCloseTo(0.79, 5);
    expect(s.bucketRanges[0]?.averageProgress).toBeCloseTo(0.8, 5);
    expect(s.bucketRanges[0]?.span).toBeCloseTo(0.2, 5);
  });
});
