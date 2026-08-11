import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateLevelSource } from '../../src/core/serialization/migrations';
import { buildGameLevel } from '../../src/core/serialization/runtime-builder';
import { stableStringify } from '../../src/shared/utils/stable-json';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('游戏格式（沙画运行时）往返', () => {
  it('用户模板可解析，导出为沙画运行时格式（sz_left / buckets 精简 / 无 sourceHash）', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(repoRoot, 'assets/template-level.json'), 'utf8'));
    const source = migrateLevelSource(raw);
    expect(source.levelId).toBe('Level_4');
    expect(source.runtimeConfigId).toBe('4');
    expect(source.sandGrid.colorIds).toHaveLength(1600);
    expect(source.upperGrid.colorIds).toHaveLength(400);
    expect(source.bucketGrid.buckets.length).toBeGreaterThan(0);

    const game = buildGameLevel(source);
    expect(game.gridSize).toBe(40);
    expect(game.id).toBe(4);
    expect(game.sandGrid).toHaveLength(1600);
    // 模板补充网格 = 160 白 + 240 棕，导出为 50 粒/数字 → 4 + 5 = 9 个数字（不足 50 向上取整）
    expect(game.sz_left).toEqual([0, 0, 0, 0, 4, 4, 4, 4, 4]);
    expect(game.buckets[0]).toMatchObject({
      row: expect.any(Number),
      col: expect.any(Number),
      colorId: expect.any(Number),
      num: expect.any(Number),
      type: 0
    });
    expect(game.buckets[0]).not.toHaveProperty('note');
    // 模板为旧编辑器格式（0 基桶颜色），导出游戏 JSON 时桶颜色 +1
    expect(game.buckets[0].colorId).toBe(source.bucketGrid.buckets[0].colorId + 1);
    expect(game).not.toHaveProperty('sourceHash');
    expect(game).not.toHaveProperty('bucketGrid');
    expect(game).not.toHaveProperty('levelName');
    expect(game).not.toHaveProperty('upperGrid');

    // 稳定 JSON 序列化可重复
    const a = stableStringify(game);
    const b = stableStringify(JSON.parse(a));
    expect(a).toBe(b);
  });

  it('重命名后导出 id / 文件名数值一致，且默认 line = 传送带容量', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(repoRoot, 'assets/template-level.json'), 'utf8'));
    const source = migrateLevelSource(raw);
    source.levelId = 'Level_1';
    source.runtimeConfigId = '1';
    const game = buildGameLevel(source);
    expect(game.id).toBe(1);
    expect(game.line).toBe(6);
    expect(game.sandGrid).toHaveLength(1600);
    expect(game.sz_left).toEqual([0, 0, 0, 0, 4, 4, 4, 4, 4]);
  });
});
