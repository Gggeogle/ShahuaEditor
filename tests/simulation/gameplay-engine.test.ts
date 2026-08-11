import { describe, expect, it } from 'vitest';
import { ABSORPTION_ROWS } from '../../src/shared/constants/gameplay';
import {
  advanceSimulationStep,
  createGameplaySession,
  deploySimulationBucket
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
});
