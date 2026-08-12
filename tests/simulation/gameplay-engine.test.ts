import { describe, expect, it } from 'vitest';
import { ABSORPTION_ROWS } from '../../src/shared/constants/gameplay';
import {
  advanceSimulationStep,
  createGameplaySession,
  deploySimulationBucket,
  mergeSameColorRoadBuckets
} from '../../src/core/simulation/gameplay-engine';
import type { BucketConfig } from '../../src/shared/models/bucket';
import type { GridInput } from '../../src/core/simulation/gravity-engine';

function makeBuckets(cols: number, colorId = 1, capacity = 20): BucketConfig[] {
  const list: BucketConfig[] = [];
  for (let col = 0; col < cols; col += 1) {
    list.push({
      row: 0,
      col,
      colorId,
      num: capacity,
      mystery: false,
      phase: 'manual',
      order: col + 1,
      note: ''
    });
  }
  return list;
}

describe('玩法模拟可配置参数', () => {
  it('传送带容量可配置：容量 6 时最多上阵 6 个盒子', () => {
    const grids: GridInput = {
      size: 3,
      upperRows: 0,
      sandGrid: new Uint8Array(9).fill(0),
      upperGrid: new Uint8Array(0)
    };
    const session = createGameplaySession(grids, makeBuckets(6), 1, 6, 6, ABSORPTION_ROWS);
    expect(session.roadCapacity).toBe(6);
    for (let col = 0; col < 6; col += 1) expect(deploySimulationBucket(session, col).ok).toBe(true);
    expect(deploySimulationBucket(session, 0).ok).toBe(false);
  });

  it('底部检测区域可配置：3 排时一次吸收全部 3 行人物', () => {
    const grids: GridInput = {
      size: 3,
      upperRows: 0,
      sandGrid: new Uint8Array(9).fill(1),
      upperGrid: new Uint8Array(0)
    };
    const session = createGameplaySession(grids, makeBuckets(1), 1, 1, 6, 3);
    expect(deploySimulationBucket(session, 0).ok).toBe(true);
    const result = advanceSimulationStep(session, { enabled: false, subSteps: 1 });
    expect(result.absorbed).toBe(9);
  });

  it('默认底部检测区域为 2 排时只吸收最下方两行', () => {
    const grids: GridInput = {
      size: 3,
      upperRows: 0,
      sandGrid: new Uint8Array(9).fill(1),
      upperGrid: new Uint8Array(0)
    };
    const session = createGameplaySession(grids, makeBuckets(1), 1, 1, 6, 2);
    expect(deploySimulationBucket(session, 0).ok).toBe(true);
    const result = advanceSimulationStep(session, { enabled: false, subSteps: 1 });
    expect(result.absorbed).toBe(6);
  });

  it('合成机制：3 个同色桶合并为 1 个大桶（容量与已吸收 = 三者之和）', () => {
    const grids: GridInput = {
      size: 3,
      upperRows: 0,
      sandGrid: new Uint8Array(9).fill(0),
      upperGrid: new Uint8Array(0)
    };
    const session = createGameplaySession(grids, makeBuckets(3), 1, 3, 6, ABSORPTION_ROWS);
    deploySimulationBucket(session, 0);
    deploySimulationBucket(session, 1);
    deploySimulationBucket(session, 2);
    session.road[0]!.filled = 5;
    session.road[1]!.filled = 7;
    session.road[2]!.filled = 0;
    expect(session.road).toHaveLength(3);
    const result = mergeSameColorRoadBuckets(session);
    expect(result.merged).toBe(1);
    expect(result.freedSlots).toBe(2);
    expect(session.road).toHaveLength(1);
    expect(session.road[0]!.capacity).toBe(60);
    expect(session.road[0]!.filled).toBe(12);
  });

  it('合成机制：不足 3 个同色桶不合并', () => {
    const grids: GridInput = {
      size: 3,
      upperRows: 0,
      sandGrid: new Uint8Array(9).fill(0),
      upperGrid: new Uint8Array(0)
    };
    const session = createGameplaySession(grids, makeBuckets(2), 1, 2, 6, ABSORPTION_ROWS);
    deploySimulationBucket(session, 0);
    deploySimulationBucket(session, 1);
    const result = mergeSameColorRoadBuckets(session);
    expect(result.merged).toBe(0);
    expect(session.road).toHaveLength(2);
  });

  it('合成机制：大桶可继续与另外 2 个同色小桶合成（容量持续累加）', () => {
    const grids: GridInput = {
      size: 3,
      upperRows: 0,
      sandGrid: new Uint8Array(9).fill(0),
      upperGrid: new Uint8Array(0)
    };
    const session = createGameplaySession(grids, makeBuckets(5), 1, 5, 6, ABSORPTION_ROWS);
    deploySimulationBucket(session, 0);
    deploySimulationBucket(session, 1);
    deploySimulationBucket(session, 2);
    mergeSameColorRoadBuckets(session);
    expect(session.road[0]!.capacity).toBe(60);
    deploySimulationBucket(session, 3);
    deploySimulationBucket(session, 4);
    expect(session.road).toHaveLength(3);
    const result = mergeSameColorRoadBuckets(session);
    expect(result.merged).toBe(1);
    expect(session.road).toHaveLength(1);
    expect(session.road[0]!.capacity).toBe(100);
  });

  it('合成机制：混合颜色时只合并同色组（≥3），其余保留', () => {
    const grids: GridInput = {
      size: 3,
      upperRows: 0,
      sandGrid: new Uint8Array(9).fill(0),
      upperGrid: new Uint8Array(0)
    };
    const buckets = makeBuckets(3, 1);
    buckets.push(...makeBuckets(3, 2).map((bucket, index) => ({ ...bucket, col: 3 + index })));
    const session = createGameplaySession(grids, buckets, 1, 6, 6, ABSORPTION_ROWS);
    for (let col = 0; col < 6; col += 1) deploySimulationBucket(session, col);
    const result = mergeSameColorRoadBuckets(session);
    expect(result.merged).toBe(2);
    expect(session.road).toHaveLength(2);
    expect(session.road.map(bucket => bucket.capacity).sort((a, b) => a - b)).toEqual([60, 60]);
  });
});
