import { describe, expect, it } from 'vitest';
import { migrateLevelSource } from '../../src/core/serialization/migrations';
import { buildLevelSource, applyLevelSource, parseLevelSource } from '../../src/core/serialization/source-serializer';
import { buildGameLevel, buildRuntimeLevel } from '../../src/core/serialization/runtime-builder';
import { stableStringify } from '../../src/shared/utils/stable-json';
import { createDemoGrids } from '../../src/core/grid/templates';
import { makeTestLevel } from '../fixtures/level';

describe('序列化与迁移', () => {
  it('精简运行格式（纯数组）可以迁移为 LevelSource', () => {
    const test = makeTestLevel();
    const runtimeRaw = {
      levelName: 'Level_0001',
      runtimeConfigId: '1001',
      imageSource: { fileName: 'a.png' },
      sandGrid: test.sandGrid.colorIds,
      upperGrid: test.upperGrid.colorIds,
      buckets: test.bucketGrid.buckets.map(({ note, ...rest }) => rest)
    };
    const source = migrateLevelSource(runtimeRaw);
    expect(source.schemaVersion).toBe(1);
    expect(source.levelId).toBe('Level_0001');
    expect(source.sandGrid.colorIds).toHaveLength(1600);
    expect(source.upperGrid.rows).toBe(10);
    expect(source.bucketGrid.buckets).toHaveLength(50);
  });

  it('旧编辑器草稿格式（version 6 + sandGrid 对象 + 顶层 buckets）可迁移', () => {
    const test = makeTestLevel('Level_Old', '2002');
    const old = {
      version: 6,
      levelName: 'Level_Old',
      runtimeConfigId: '2002',
      imageSource: { fileName: 'old.png', gridSize: 40, colorLimit: 19, seed: 1, fitMode: 'cover', transparentColorId: 11, alphaThreshold: 16, nearestNeighbor: true, cleanIsolatedPixels: true },
      sandGrid: { width: 40, height: 40, colorIds: test.sandGrid.colorIds },
      upperGrid: { rows: 10, cols: 40, colorIds: test.upperGrid.colorIds },
      buckets: test.bucketGrid.buckets.map(({ note, ...rest }) => rest)
    };
    const source = migrateLevelSource(old);
    expect(source.levelId).toBe('Level_Old');
    expect(source.bucketGrid.rows).toBe(10);
    expect(source.bucketGrid.cols).toBe(5);
  });

  it('非 40×40 网格保持原尺寸（20×20 不再强制重采样为 40）', () => {
    const small = new Array(20 * 20).fill(0);
    for (let i = 0; i < small.length; i += 1) small[i] = i % 5;
    const source = migrateLevelSource({
      levelName: 'Level_Small',
      runtimeConfigId: '3003',
      sandGrid: { width: 20, height: 20, colorIds: small },
      upperGrid: { rows: 5, cols: 20, colorIds: new Array(100).fill(1) }
    });
    expect(source.sandGrid.width).toBe(20);
    expect(source.sandGrid.colorIds).toHaveLength(400);
    expect(source.upperGrid.cols).toBe(20);
    expect(source.upperGrid.colorIds).toHaveLength(100);
  });

  it('沙画运行时格式（sz_left / 顶层 buckets / gameExport）可往返', () => {
    const raw = {
      bg: '1', id: 5, init: 6, level_prompt: 1, line: 6, list: 5, max: 8, next: 6, prompt: 1,
      random: [1, 20, 20], reward: 1,
      buckets: [{ row: 0, col: 0, colorId: 7, num: 800, type: 0 }],
      sz_left: [6, 6, 0, 0],
      extraHiddenColors: [],
      szLeftRules: { extraColorPercents: {}, maxRunRows: 8, maxSwitches: 8, wholeRows: true },
      times: 1, ui: '1', gridSize: 8,
      sandGrid: new Array(64).fill(0),
      editor: { hasSandGrid: true, colorMode: 'colorSHCfg_0_18', absorptionRows: 4 }
    };
    const source = migrateLevelSource(raw);
    expect(source.levelId).toBe('Level_5');
    expect(source.runtimeConfigId).toBe('5');
    expect(source.sandGrid.width).toBe(8);
    // 4 个数字 × 50 粒 = 200 粒，按 8 粒/行 = 25 行 × 8 列
    expect(source.upperGrid.cols).toBe(8);
    expect(source.upperGrid.rows).toBe(25);
    expect(source.upperGrid.colorIds).toHaveLength(200);
    expect(source.upperGrid.colorIds.slice(0, 100).every(value => value === 6)).toBe(true);
    expect(source.upperGrid.colorIds.slice(100).every(value => value === 0)).toBe(true);
    // 游戏 JSON 桶颜色为 1 基：JSON 7 → 编辑器 6
    expect(source.bucketGrid.buckets[0].colorId).toBe(6);
    expect(source.gameplay.roadCapacity).toBe(6);
    expect(source.gameplay.absorptionRows).toBe(4);
    expect(source.gameExport?.max).toBe(8);

    const game = buildGameLevel(source);
    expect(game.id).toBe(5);
    expect(game.gridSize).toBe(8);
    expect(game.sz_left).toEqual([6, 6, 0, 0]);
    // 导出时桶颜色 +1：编辑器 6 → JSON 7
    expect(game.buckets).toEqual([{ row: 0, col: 0, colorId: 7, num: 800, type: 0 }]);
    expect(game.max).toBe(8);
    expect(game.editor.absorptionRows).toBe(4);
  });

  it('兼容游戏旧版 sz_left（每数字 50 粒、80 粒/行）：8 个数字 = 5 行，导入后对齐主图案宽度', () => {
    const source = migrateLevelSource({
      id: 5,
      gridSize: 80,
      sandGrid: new Array(6400).fill(0),
      sz_left: new Array(8).fill(1)
    });
    expect(source.upperGrid.cols).toBe(80);
    expect(source.upperGrid.rows).toBe(5);
    expect(source.upperGrid.colorIds).toHaveLength(400);
    expect(source.upperGrid.colorIds.every(value => value === 1)).toBe(true);
    const out = buildGameLevel(source);
    expect(out.sz_left).toEqual(new Array(8).fill(1));
  });

  it('旧编辑器格式（upperGrid 键）桶颜色保持 0 基，不做 +1/−1', () => {
    const source = migrateLevelSource({
      levelName: 'Old',
      runtimeConfigId: '1',
      sandGrid: { width: 40, height: 40, colorIds: new Array(1600).fill(0) },
      upperGrid: { rows: 2, cols: 40, colorIds: new Array(80).fill(0) },
      buckets: [
        { row: 0, col: 0, colorId: 7, num: 100, mystery: false, phase: 'safe', order: 1, note: '' }
      ]
    });
    expect(source.bucketGrid.buckets[0].colorId).toBe(7);
  });

  it('源格式往返不丢数据', () => {
    const test = makeTestLevel('Level_RT', '4004');
    const document = applyLevelSource(test);
    const rebuilt = buildLevelSource({
      levelId: test.levelId,
      runtimeConfigId: test.runtimeConfigId,
      displayName: test.metadata.displayName,
      document
    });
    expect(rebuilt.sandGrid.colorIds).toEqual(test.sandGrid.colorIds);
    expect(rebuilt.upperGrid.colorIds).toEqual(test.upperGrid.colorIds);
    expect(rebuilt.bucketGrid.buckets).toEqual(test.bucketGrid.buckets);
    expect(rebuilt.gameplay.gravity.subSteps).toBe(test.gameplay.gravity.subSteps);
  });

  it('稳定 JSON：相同数据输出完全一致，且键有序', () => {
    const test = makeTestLevel();
    const a = stableStringify(test);
    const b = stableStringify(JSON.parse(a));
    expect(a).toBe(b);
    const keys = Object.keys(JSON.parse(a));
    expect(keys).toEqual([...keys].sort());
  });

  it('运行配置与原版导出结构兼容且剔除 note', () => {
    const test = makeTestLevel();
    const runtime = buildRuntimeLevel(test, 'deadbeef');
    expect(runtime.levelName).toBe(test.levelId);
    expect(runtime.sandGrid).toEqual(test.sandGrid.colorIds);
    expect(runtime.upperGrid).toEqual(test.upperGrid.colorIds);
    expect(runtime.buckets[0]).not.toHaveProperty('note');
    expect(runtime.sourceHash).toBe('deadbeef');
  });

  it('parseLevelSource 拒绝非对象根节点', () => {
    expect(() => parseLevelSource(null)).toThrow();
    expect(() => parseLevelSource('nope')).toThrow();
  });

  it('模板网格可通过迁移后保存', () => {
    const grids = createDemoGrids(10);
    const source = migrateLevelSource({
      levelName: 'Template',
      runtimeConfigId: '5005',
      sandGrid: { width: 40, height: 40, colorIds: Array.from(grids.sandGrid) },
      upperGrid: { rows: grids.upperRows, cols: 40, colorIds: Array.from(grids.upperGrid) }
    });
    expect(source.sandGrid.colorIds).toHaveLength(1600);
    expect(source.upperGrid.colorIds).toHaveLength(grids.upperGrid.length);
  });
});
