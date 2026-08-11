import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { diffProjectFiles, hasLevelFilesIn, scanProjectFiles } from '../../src/server/services/directory-scanner';
import { stableStringify } from '../../src/shared/utils/stable-json';
import { buildGameLevel } from '../../src/core/serialization/runtime-builder';
import { makeTestLevel } from '../fixtures/level';

describe('目录扫描（关卡目录模型）', () => {
  it('扫描 *.json：合法关卡标 ok，非关卡配置标 error 并记录原因', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'level-scan-'));
    try {
      const ok = makeTestLevel('Level_0001', '1001');
      await fs.writeFile(path.join(tmp, 'Level_0001.json'), stableStringify(buildGameLevel(ok)), 'utf8');
      await fs.writeFile(path.join(tmp, 'not-a-level.json'), '{"foo": 1}', 'utf8');
      await fs.writeFile(path.join(tmp, 'readme.txt'), 'ignore me', 'utf8');
      const nested = path.join(tmp, 'sub');
      await fs.mkdir(nested);
      await fs.writeFile(path.join(nested, 'Level_0002.json'), stableStringify(buildGameLevel(ok)), 'utf8');

      const entries = await scanProjectFiles(tmp);
      expect(entries).toHaveLength(3);
      const okEntry = entries.find(entry => entry.fileName === 'Level_0001.json')!;
      expect(okEntry.status).toBe('ok');
      expect(okEntry.levelName).toBe('Level_1001');
      const badEntry = entries.find(entry => entry.fileName === 'not-a-level.json')!;
      expect(badEntry.status).toBe('error');
      expect(badEntry.error).toBeTruthy();
      expect(entries.some(entry => entry.fileName === 'sub/Level_0002.json')).toBe(true);
      expect(entries.some(entry => entry.fileName === 'readme.txt')).toBe(false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('diffProjectFiles 返回新增与移除', () => {
    const a = [{ fileName: 'A.json', levelName: 'A', runtimeConfigId: '1', status: 'ok' as const, order: 1 }];
    const b = [
      { fileName: 'A.json', levelName: 'A', runtimeConfigId: '1', status: 'ok' as const, order: 1 },
      { fileName: 'B.json', levelName: 'B', runtimeConfigId: '2', status: 'ok' as const, order: 2 }
    ];
    const diff = diffProjectFiles(a, b);
    expect(diff.added.map(item => item.fileName)).toEqual(['B.json']);
    const removed = diffProjectFiles(b, a);
    expect(removed.removed).toEqual(['B.json']);
  });

  it('hasLevelFilesIn 能识别含 json 配置的目录', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'level-scan-'));
    try {
      expect(await hasLevelFilesIn(tmp)).toBe(false);
      const nested = path.join(tmp, 'levels');
      await fs.mkdir(nested);
      await fs.writeFile(path.join(nested, 'a.json'), '{}', 'utf8');
      expect(await hasLevelFilesIn(tmp)).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('关卡文件按数字大小排序（Level_1 < Level_2 < Level_10）', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'level-scan-'));
    try {
      const level = makeTestLevel('Level_1', '1');
      const game = stableStringify(buildGameLevel(level));
      await fs.writeFile(path.join(tmp, 'Level_1.json'), game, 'utf8');
      await fs.writeFile(path.join(tmp, 'Level_10.json'), game, 'utf8');
      await fs.writeFile(path.join(tmp, 'Level_2.json'), game, 'utf8');
      const nested = path.join(tmp, '关卡配置V1');
      await fs.mkdir(nested);
      await fs.writeFile(path.join(nested, 'Level_3.json'), game, 'utf8');
      await fs.writeFile(path.join(nested, 'Level_12.json'), game, 'utf8');
      await fs.writeFile(path.join(nested, 'Level_4.json'), game, 'utf8');

      const entries = await scanProjectFiles(tmp);
      expect(entries.map(entry => entry.fileName)).toEqual([
        'Level_1.json',
        'Level_2.json',
        'Level_10.json',
        '关卡配置V1/Level_3.json',
        '关卡配置V1/Level_4.json',
        '关卡配置V1/Level_12.json'
      ]);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
