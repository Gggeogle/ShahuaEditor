import { MAIN_GRID_SIZE } from '../../src/shared/constants/gameplay';
import type { LevelSource } from '../../src/shared/models/level';
import { defaultAnalysisSettings, defaultCapacityRules, defaultGameplayConfig, defaultGenerator, defaultImageSource } from '../../src/core/serialization/migrations';

/** 构造一个确定性最小合法 LevelSource 测试夹具。 */
export function makeTestLevel(levelId = 'Level_Test', runtimeConfigId = '9001'): LevelSource {
  const sandGrid: number[] = [];
  for (let i = 0; i < MAIN_GRID_SIZE * MAIN_GRID_SIZE; i += 1) {
    // 底部两排交替颜色，保证可吸收
    const row = Math.floor(i / MAIN_GRID_SIZE);
    sandGrid.push(row >= MAIN_GRID_SIZE - 2 ? (i % 2 === 0 ? 1 : 2) : 0);
  }
  const upperGrid: number[] = [];
  for (let i = 0; i < 10 * MAIN_GRID_SIZE; i += 1) upperGrid.push(0);
  const capacityRules = defaultCapacityRules();
  const buckets = [];
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      buckets.push({
        row,
        col,
        colorId: row >= 8 ? (col % 2 === 0 ? 1 : 2) : 0,
        num: 80,
        mystery: false,
        phase: 'manual' as const,
        order: row * 5 + col + 1,
        note: ''
      });
    }
  }
  return {
    schemaVersion: 1,
    levelId,
    runtimeConfigId,
    metadata: { displayName: levelId, difficulty: 'normal', tags: [], enabled: true },
    imageSource: defaultImageSource(),
    sandGrid: { width: MAIN_GRID_SIZE, height: MAIN_GRID_SIZE, colorIds: sandGrid },
    upperGrid: { rows: 10, cols: MAIN_GRID_SIZE, colorIds: upperGrid },
    bucketGrid: {
      rows: 10,
      cols: 5,
      fixedBucketCount: 50,
      countRule: '',
      capacityRules,
      spacingX: 0.08,
      spacingY: 0.08,
      generator: defaultGenerator(),
      buckets
    },
    gameplay: defaultGameplayConfig(),
    analysisSettings: defaultAnalysisSettings()
  };
}
