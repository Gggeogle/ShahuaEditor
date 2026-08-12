import { describe, expect, it } from 'vitest';
import { generateHardGateStructure, buildColumnColorProfiles } from '../../src/core/buckets/hard-gate-generator';
import { generateHard80BaselineLayout } from '../../src/core/buckets/bucket-generator';
import { candidateMeetsHard80Targets, scoreHard80Candidate } from '../../src/core/buckets/bucket-layout-tuner';
import type { BottleneckAnalysisSummary } from '../../src/shared/models/simulation';

function makeHardColumns(): number[][] {
  // 顶部 4 格稀有色 5（晚暴露），中部 9 格 3，底部 20 格 1/2 交替（早期活跃）。
  const column = (): number[] => {
    const bottom: number[] = [];
    for (let i = 0; i < 20; i += 1) bottom.push(i % 2 === 0 ? 1 : 2);
    return [5, 5, 5, 5, ...new Array(9).fill(3), ...bottom];
  };
  return [column(), column(), column(), column()];
}

function hardOptions() {
  return {
    profile: 'hard80' as const,
    safeProgressPercent: 74,
    lateBlockerCount: 2,
    bottleneckMode: 'capacity' as const,
    capacityDelayRatio: 25,
    warmupRows: 2,
    seed: 42,
    rows: 6,
    cols: 4,
    capacitySettings: { maxCapacity: 800, preferredCapacities: [800, 400] },
    absorptionRows: 2,
    roadCapacity: 6,
    hiddenColorIds: [1, 2, 3],
    hiddenPrimaryColorId: 1,
    reservedRareColorId: 5,
    allowForcedDeadlock: false
  };
}

function hardSummary(partial: Partial<BottleneckAnalysisSummary>): BottleneckAnalysisSummary {
  return {
    totalRuns: 120,
    winRate: 0.5,
    normalDeadlockRate: 0.6,
    allDeadlockRate: 0.6,
    bottleneckRate: 0.95,
    bottleneckP10: 0.72,
    bottleneckP50: 0.80,
    bottleneckP90: 0.86,
    deadlockP50: 0.8,
    optimalWinRate: 0.2,
    bucketRanges: [],
    rareGateDeployProgress: 0.74,
    dualOversizeOverlapProgress: 0.81,
    maxConcurrentBlockedBuckets: 4,
    minEffectiveRoadSlots: 1,
    naturalPassRate: 0.2,
    requiresRescue: true,
    ...partial
  } as BottleneckAnalysisSummary;
}

describe('Hard80 强卡生成', () => {
  it('Hard-1：稀有门闩色不属于隐藏区颜色池', () => {
    const context = {
      columns: makeHardColumns(),
      gridSize: 4,
      absorptionRows: 2,
      capacitySettings: hardOptions().capacitySettings,
      colorProfiles: buildColumnColorProfiles(makeHardColumns()),
      hiddenColorIds: hardOptions().hiddenColorIds ?? [],
      hiddenPrimaryColorId: 1,
      reservedRareColorId: 5,
      allowForcedDeadlock: false
    };
    const result = generateHardGateStructure(context);
    expect(result.rareGate).not.toBeNull();
    expect(result.rareColorId).toBe(5);
    expect(context.hiddenColorIds).not.toContain(result.rareColorId);
  });

  it('Hard-2：稀有门闩与隐藏主色大桶同列且相邻', () => {
    const result = generateHard80BaselineLayout(makeHardColumns(), hardOptions());
    const rare = result.buckets.find(bucket => bucket.gateRole === 'rare_front');
    const main = result.buckets.find(bucket => bucket.gateRole === 'main_behind');
    expect(rare).toBeDefined();
    expect(main).toBeDefined();
    expect(main!.col).toBe(rare!.col);
    expect(main!.row).toBe(rare!.row + 1);
  });

  it('Hard-3/4：双大桶颜色不同，容量优先 > 检测区容量', () => {
    const context = {
      columns: makeHardColumns(),
      gridSize: 4,
      absorptionRows: 2,
      capacitySettings: hardOptions().capacitySettings,
      colorProfiles: buildColumnColorProfiles(makeHardColumns()),
      hiddenColorIds: hardOptions().hiddenColorIds ?? [],
      hiddenPrimaryColorId: 1,
      reservedRareColorId: 5,
      allowForcedDeadlock: false
    };
    const result = generateHardGateStructure(context);
    expect(result.dualOversize).not.toBeNull();
    const [a, b] = result.dualOversize!;
    expect(a.colorId).not.toBe(b.colorId);
    // 检测区容量 = 4列 × 2行 = 8；容量上限 800 足够时优先 > 检测区
    expect(Math.min(a.num, b.num)).toBeGreaterThanOrEqual(8);
  });

  it('Hard-5/6：稀有桶残留率 >=40%，双大桶残留率 >=25%', () => {
    const result = generateHard80BaselineLayout(makeHardColumns(), hardOptions());
    const rare = result.buckets.find(bucket => bucket.gateRole === 'rare_front');
    const dualA = result.buckets.find(bucket => bucket.gateRole === 'dual_a');
    const dualB = result.buckets.find(bucket => bucket.gateRole === 'dual_b');
    expect(rare?.residualRatio ?? 0).toBeGreaterThanOrEqual(0.4);
    expect(dualA?.residualRatio ?? 0).toBeGreaterThanOrEqual(0.25);
    expect(dualB?.residualRatio ?? 0).toBeGreaterThanOrEqual(0.25);
  });

  it('Hard-10：找不到稀有色时自动降级（rareGate 为空 + 警告）', () => {
    const columns = makeHardColumns().map(column => column.map(value => value === 5 ? 1 : value));
    const result = generateHard80BaselineLayout(columns, {
      ...hardOptions(),
      hiddenColorIds: [1, 2, 3],
      hiddenPrimaryColorId: 1,
      reservedRareColorId: null
    });
    expect(result.warnings.some(warning => warning.includes('降级'))).toBe(true);
  });

  it('Hard 评分与硬约束：P50=80%、卡点率高、死局 45%～85%、结构完整则通过', () => {
    const good = hardSummary({});
    expect(candidateMeetsHard80Targets(good, false)).toBe(true);
    const tooEasy = hardSummary({ normalDeadlockRate: 0.2, optimalWinRate: 0.9 });
    expect(candidateMeetsHard80Targets(tooEasy, false)).toBe(false);
    expect(scoreHard80Candidate(tooEasy, false)).toBeGreaterThan(scoreHard80Candidate(good, false));
    const forced = hardSummary({ normalDeadlockRate: 0.98, optimalWinRate: 0 });
    expect(candidateMeetsHard80Targets(forced, true)).toBe(true);
    expect(candidateMeetsHard80Targets(forced, false)).toBe(false);
  });
});
