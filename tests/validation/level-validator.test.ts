import { describe, expect, it } from 'vitest';
import { validateLevelSource, validateRuntimeLevel } from '../../src/core/validation/level-validator';
import { validateProjectManifest } from '../../src/core/validation/project-validator';
import { buildRuntimeLevel } from '../../src/core/serialization/runtime-builder';
import { makeTestLevel } from '../fixtures/level';

describe('校验', () => {
  it('合法关卡通过校验', () => {
    const report = validateLevelSource(makeTestLevel());
    expect(report.valid).toBe(true);
  });

  it('主图案长度错误被拦截', () => {
    const level = makeTestLevel();
    level.sandGrid.colorIds = new Array(100).fill(0);
    const report = validateLevelSource(level);
    expect(report.valid).toBe(false);
    expect(report.issues.some(issue => issue.code === 'sand_length')).toBe(true);
  });

  it('颜色编号越界被拦截', () => {
    const level = makeTestLevel();
    level.sandGrid.colorIds[0] = 30;
    const report = validateLevelSource(level);
    expect(report.valid).toBe(false);
    expect(report.issues.some(issue => issue.code === 'sand_color_range')).toBe(true);
  });

  it('桶容量超过最大容量被拦截', () => {
    const level = makeTestLevel();
    level.bucketGrid.buckets[0]!.num = 99999;
    const report = validateLevelSource(level);
    expect(report.valid).toBe(false);
    expect(report.issues.some(issue => issue.code === 'bucket_num_over_max')).toBe(true);
  });

  it('桶数量与行列不一致被拦截', () => {
    const level = makeTestLevel();
    level.bucketGrid.buckets = level.bucketGrid.buckets.slice(0, 10);
    const report = validateLevelSource(level);
    expect(report.valid).toBe(false);
    expect(report.issues.some(issue => issue.code === 'bucket_count')).toBe(true);
  });

  it('运行配置校验：长度与 ID 检查', () => {
    const runtime = buildRuntimeLevel(makeTestLevel(), 'hash');
    expect(validateRuntimeLevel(runtime).valid).toBe(true);
    runtime.sandGrid = new Array(1000).fill(0);
    expect(validateRuntimeLevel(runtime).valid).toBe(false);
  });

  it('项目清单：重复 levelId / runtimeConfigId 被拦截', () => {
    const base = {
      schemaVersion: 1,
      projectId: 'p',
      projectName: '项目',
      paletteVersion: 1,
      paths: { sourceLevels: 'a', runtimeLevels: 'b', sourceImages: 'c', reports: 'd' },
      runtimeNaming: 'runtimeConfigId' as const,
      svn: { enabled: true, workingCopyRoot: '.', autoAddNewFiles: true, requireUpdateBeforeCommit: true },
      levels: [
        { levelId: 'L1', runtimeConfigId: '1', sourceFile: 'a/L1.level.json', runtimeFile: 'b/1.json', enabled: true, order: 1 },
        { levelId: 'L1', runtimeConfigId: '2', sourceFile: 'a/L2.level.json', runtimeFile: 'b/2.json', enabled: true, order: 2 }
      ]
    };
    const report = validateProjectManifest(base);
    expect(report.valid).toBe(false);
    expect(report.issues.some(issue => issue.code === 'duplicate_value' && issue.message.includes('levelId'))).toBe(true);

    const duplicateRuntime = {
      ...base,
      levels: [
        { levelId: 'L1', runtimeConfigId: '1', sourceFile: 'a/L1.level.json', runtimeFile: 'b/1.json', enabled: true, order: 1 },
        { levelId: 'L2', runtimeConfigId: '1', sourceFile: 'a/L2.level.json', runtimeFile: 'b/2.json', enabled: true, order: 2 }
      ]
    };
    const report2 = validateProjectManifest(duplicateRuntime);
    expect(report2.issues.some(issue => issue.code === 'duplicate_value' && issue.message.includes('runtimeConfigId'))).toBe(true);
  });
});
