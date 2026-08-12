import { describe, expect, it } from 'vitest';
import {
  generateEasyBucketLayout,
  plannerEnsureEasyCapacityCoverage
} from '../../src/core/buckets/bucket-generator';
import {
  analyzeMainColorProfiles,
  generateUpperColorPlan
} from '../../src/core/grid/upper-color-planner';
import { candidateMeetsEasyTargets, scoreEasyCandidate } from '../../src/core/buckets/bucket-layout-tuner';
import type { BottleneckAnalysisSummary } from '../../src/shared/models/simulation';

function makeColumns(): number[][] {
  // 4 列：底部 1 色多、中部 2 色、顶部 3 色
  return [
    [3, 3, 2, 2, 1, 1, 1, 1],
    [3, 3, 2, 2, 1, 1, 1, 1],
    [3, 3, 2, 2, 1, 1, 1, 1],
    [3, 3, 2, 2, 1, 1, 1, 1]
  ];
}

function options() {
  return {
    profile: 'easy' as const,
    safeProgressPercent: 74,
    lateBlockerCount: 0,
    bottleneckMode: 'capacity' as const,
    capacityDelayRatio: 25,
    warmupRows: 2,
    seed: 42,
    rows: 5,
    cols: 4,
    capacitySettings: { maxCapacity: 200, preferredCapacities: [200, 100] },
    absorptionRows: 2,
    roadCapacity: 6
  };
}

describe('Easy 轻松通关生成', () => {
  it('Easy-1：不生成 blocker phase', () => {
    const result = generateEasyBucketLayout(makeColumns(), options());
    expect(result.buckets.every(bucket => bucket.phase === 'safe')).toBe(true);
    expect(result.counts.blocker).toBe(0);
  });

  it('Easy-2/容量守恒：各色总容量 >= 总沙量，且首排桶不被放大', () => {
    const columns = makeColumns();
    const totals = new Array(19).fill(0);
    for (const column of columns) for (const value of column) totals[value] += 1;
    const result = generateEasyBucketLayout(columns, options());
    const capacity = new Array(19).fill(0);
    for (const bucket of result.buckets) capacity[bucket.colorId] += bucket.num;
    for (let colorId = 0; colorId < 19; colorId += 1) {
      if (totals[colorId] > 0) expect(capacity[colorId]).toBeGreaterThanOrEqual(totals[colorId]);
    }
    const firstRow = result.buckets.slice(0, options().cols);
    for (const bucket of firstRow) {
      expect(bucket.phase).toBe('safe');
    }
  });

  it('Easy 容量策略：优先末尾补小桶，不放大首排桶', () => {
    const sequence = [
      { colorId: 1, num: 50, phase: 'safe' as const, note: '首排贴合', frontRow: true },
      { colorId: 1, num: 30, phase: 'safe' as const, note: '', frontRow: false }
    ];
    const peopleCounts = new Array(19).fill(0);
    peopleCounts[1] = 200;
    const coverage = plannerEnsureEasyCapacityCoverage(sequence, 10, peopleCounts, { maxCapacity: 200, preferredCapacities: [200, 100] });
    expect(coverage.sequence[0]!.num).toBe(50);
    expect(coverage.sequence.length).toBeGreaterThan(2);
    const capacity = coverage.sequence.reduce((sum, item) => sum + (item.colorId === 1 ? item.num : 0), 0);
    expect(capacity).toBeGreaterThanOrEqual(200);
  });

  it('Easy-3/4：隐藏区 2～4 色，主色为第一选择，稀有门闩色不进入隐藏池', () => {
    const sandGrid = new Uint8Array(100);
    for (let i = 0; i < 100; i += 1) sandGrid[i] = i % 5;
    const profiles = analyzeMainColorProfiles(sandGrid, 10);
    const plan = generateUpperColorPlan(30, profiles, { colorCount: 3, primaryRatio: 0.45, reserveRareColor: true, seed: 7 });
    expect(plan.selectedColors.length).toBeGreaterThanOrEqual(2);
    expect(plan.selectedColors.length).toBeLessThanOrEqual(4);
    expect(plan.primaryColorId).toBe(plan.selectedColors[0]);
    if (plan.reservedRareColorId != null) {
      expect(plan.selectedColors).not.toContain(plan.reservedRareColorId);
    }
    expect(plan.rowColors).toHaveLength(30);
    expect(new Set(plan.rowColors).size).toBeLessThanOrEqual(plan.selectedColors.length);
  });

  it('Easy 评分与硬约束：通关高、死局低、卡点少则通过', () => {
    const good: BottleneckAnalysisSummary = {
      totalRuns: 120,
      winRate: 0.99,
      normalDeadlockRate: 0.004,
      allDeadlockRate: 0.005,
      bottleneckRate: 0.04,
      bottleneckP10: null,
      bottleneckP50: null,
      bottleneckP90: null,
      deadlockP50: null,
      optimalWinRate: 1,
      bucketRanges: [],
      rareGateDeployProgress: null,
      dualOversizeOverlapProgress: null,
      maxConcurrentBlockedBuckets: 0,
      minEffectiveRoadSlots: null,
      naturalPassRate: 1,
      requiresRescue: false
    };
    const bad: BottleneckAnalysisSummary = { ...good, optimalWinRate: 0.8, normalDeadlockRate: 0.2, bottleneckRate: 0.5 };
    expect(candidateMeetsEasyTargets(good)).toBe(true);
    expect(candidateMeetsEasyTargets(bad)).toBe(false);
    expect(scoreEasyCandidate(good)).toBeLessThan(scoreEasyCandidate(bad));
  });
});
