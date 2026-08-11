import { COLOR_LIMIT } from '../../shared/constants/gameplay';
import type { BucketConfig } from '../../shared/models/bucket';
import type { ValidationIssue } from '../../shared/models/project';

export interface CoverageIssue extends ValidationIssue {}

/** 统计主图案 + 上方补充网格的人数。 */
export function countPeople(
  sandGrid: ArrayLike<number>,
  upperGrid: ArrayLike<number>,
  colorCount: number = COLOR_LIMIT
): number[] {
  const counts = new Array(colorCount).fill(0);
  for (let i = 0; i < sandGrid.length; i += 1) {
    const id = sandGrid[i];
    if (id >= 0 && id < colorCount) counts[id] += 1;
  }
  for (let i = 0; i < upperGrid.length; i += 1) {
    const id = upperGrid[i];
    if (id >= 0 && id < colorCount) counts[id] += 1;
  }
  return counts;
}

/** 计算每种颜色所有盒子的容量总和。 */
export function bucketCapacityByColor(buckets: BucketConfig[], colorCount: number = COLOR_LIMIT): number[] {
  const capacities = new Array(colorCount).fill(0);
  for (const bucket of buckets) {
    if (bucket.colorId >= 0 && bucket.colorId < colorCount) capacities[bucket.colorId] += Math.max(0, bucket.num);
  }
  return capacities;
}

export interface CoverageReport {
  valid: boolean;
  issues: CoverageIssue[];
  peopleCounts: number[];
  capacityByColor: number[];
  perColor: Array<{
    colorId: number;
    people: number;
    capacity: number;
    deficit: number;
  }>;
}

/**
 * 数量覆盖校验：对每个颜色，盒子容量总和 >= 主图案人数 + 隐藏区域人数。
 * strict 为 true 时要求完全相等（默认宽松校验）。
 */
export function validateCapacityCoverage(
  sandGrid: ArrayLike<number>,
  upperGrid: ArrayLike<number>,
  buckets: BucketConfig[],
  strict = false
): CoverageReport {
  const peopleCounts = countPeople(sandGrid, upperGrid);
  const capacityByColor = bucketCapacityByColor(buckets);
  const perColor = peopleCounts.map((people, colorId) => ({
    colorId,
    people,
    capacity: capacityByColor[colorId] ?? 0,
    deficit: Math.max(0, people - (capacityByColor[colorId] ?? 0))
  }));
  const issues: CoverageIssue[] = [];
  for (const item of perColor) {
    if (strict ? item.capacity !== item.people : item.capacity < item.people) {
      issues.push({
        severity: 'error',
        code: 'capacity_under_coverage',
        path: `bucketGrid.buckets[colorId=${item.colorId}]`,
        message: `颜色 ${item.colorId} 的人数为 ${item.people}，盒子总容量 ${item.capacity}，${strict ? '不相等' : '不足以覆盖'}（缺口 ${item.deficit}）。`
      });
    }
  }
  return { valid: issues.length === 0, issues, peopleCounts, capacityByColor, perColor };
}
