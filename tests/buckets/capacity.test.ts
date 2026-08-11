import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { computeCapacityStatus, getBucketSlotCount, normalizeBuckets } from '../../src/core/buckets/bucket-capacity';
import { generateBucketLayout, plannerPeopleCount } from '../../src/core/buckets/bucket-generator';
import { validateCapacityCoverage } from '../../src/core/validation/capacity-validator';
import { migrateLevelSource } from '../../src/core/serialization/migrations';
import { buildSimulationColumns } from '../../src/core/simulation/gravity-engine';
import { makeTestLevel } from '../fixtures/level';
import type { BucketConfig } from '../../src/shared/models/bucket';

describe('盒子容量与覆盖', () => {
  const settings = { maxCapacity: 200, preferredCapacities: [200, 100] };

  it('槽位数 = rows × cols', () => {
    expect(getBucketSlotCount(10, 5)).toBe(50);
    expect(getBucketSlotCount(1, 1)).toBe(1);
  });

  it('normalizeBuckets 固定槽位数量并夹取非法值', () => {
    const buckets: BucketConfig[] = [{ row: 0, col: 0, colorId: 99, num: 9999, mystery: true, phase: 'manual', order: 0, note: 'x' }];
    const normalized = normalizeBuckets(buckets, 2, 2, settings);
    expect(normalized).toHaveLength(4);
    expect(normalized[0]!.colorId).toBe(18);
    expect(normalized[0]!.num).toBe(200);
    expect(normalized[0]!.phase).toBe('manual');
  });

  it('容量状态：覆盖不足时返回 error', () => {
    const status = computeCapacityStatus(1, 1, [300], settings);
    expect(status.status).toBe('error');
    expect(status.requiredSlots).toBe(2);
  });

  it('容量状态：宽松覆盖通过', () => {
    const status = computeCapacityStatus(10, 5, [100, 100], settings);
    expect(status.status).toBe('ok');
  });

  it('数量覆盖校验能发现缺口', () => {
    const test = makeTestLevel();
    const report = validateCapacityCoverage(
      test.sandGrid.colorIds,
      test.upperGrid.colorIds,
      test.bucketGrid.buckets.map(bucket => ({ ...bucket, num: 1 })),
      false
    );
    expect(report.valid).toBe(false);
    expect(report.issues.some(issue => issue.code === 'capacity_under_coverage')).toBe(true);
  });

  it('generateBucketLayout 在固定槽位内生成完整布局且覆盖所有人', () => {
    const test = makeTestLevel();
    const columns: number[][] = [];
    for (let col = 0; col < 40; col += 1) {
      columns[col] = [];
    for (let row = 0; row < 10; row += 1) columns[col].push(test.upperGrid.colorIds[row * 40 + col]);
      for (let row = 0; row < 40; row += 1) columns[col].push(test.sandGrid.colorIds[row * 40 + col]);
    }
    expect(plannerPeopleCount(columns)).toBeGreaterThan(0);
    const result = generateBucketLayout(columns, {
      safeProgressPercent: 70,
      lateBlockerCount: 2,
      bottleneckMode: 'capacity',
      capacityDelayRatio: 25,
      warmupRows: 2,
      seed: 390840,
      rows: 10,
      cols: 5,
      capacitySettings: settings
    });
    expect(result.buckets).toHaveLength(50);
    const coverage = validateCapacityCoverage(
      test.sandGrid.colorIds,
      test.upperGrid.colorIds,
      result.buckets,
      false
    );
    expect(coverage.valid).toBe(true);
  });

  it('回归：生成器容量必须匹配真实小人数量（样本关卡 343/312/312/184/849）', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'sample-project', 'Level_1.json'), 'utf8')
    ) as unknown;
    const source = migrateLevelSource(raw);
    const columns = buildSimulationColumns({
      size: source.sandGrid.width,
      upperRows: source.upperGrid.rows,
      sandGrid: source.sandGrid.colorIds,
      upperGrid: source.upperGrid.colorIds
    });
    const result = generateBucketLayout(columns, {
      safeProgressPercent: 70,
      lateBlockerCount: 2,
      bottleneckMode: 'capacity',
      capacityDelayRatio: 25,
      warmupRows: 2,
      seed: 390840,
      rows: source.bucketGrid.rows,
      cols: source.bucketGrid.cols,
      capacitySettings: source.bucketGrid.capacityRules
    });
    const coverage = validateCapacityCoverage(
      source.sandGrid.colorIds,
      source.upperGrid.colorIds,
      result.buckets,
      false
    );
    expect(coverage.valid).toBe(true);
    expect(coverage.issues).toHaveLength(0);
  });
});
