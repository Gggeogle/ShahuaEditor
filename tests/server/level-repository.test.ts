import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectService } from '../../src/server/services/project-service';
import { LevelRepository } from '../../src/server/services/level-repository';

describe('LevelRepository 子目录支持', () => {
  let tempDir: string;
  let projectDir: string;
  let levels: LevelRepository;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-subdir-'));
    projectDir = path.join(tempDir, 'proj');
    fs.mkdirSync(path.join(projectDir, '配置A'), { recursive: true });
    const projects = new ProjectService(path.join(tempDir, 'cache'));
    await projects.openProject(projectDir);
    levels = new LevelRepository(projects);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('createLevel 指定子目录时创建在其中', async () => {
    const source = await levels.createLevel('配置A');
    expect(source.levelId).toBe('Level_1');
    expect(levels.listLevels().some(entry => entry.fileName === '配置A/level_1_runtime.json')).toBe(true);
    expect(fs.existsSync(path.join(projectDir, '配置A', 'level_1_runtime.json'))).toBe(true);
  });

  it('createLevel 不指定目录时仍创建在项目根目录', async () => {
    const source = await levels.createLevel();
    expect(source.levelId).toBe('Level_1');
    expect(fs.existsSync(path.join(projectDir, 'level_1_runtime.json'))).toBe(true);
  });

  it('saveLevel 改名后文件仍保留在原子目录', async () => {
    await levels.createLevel('配置A');
    const source = await levels.readLevel('配置A/level_1_runtime.json');
    source.levelId = 'Level_2';
    source.runtimeConfigId = '2';
    const result = await levels.saveLevel(source, '配置A/level_1_runtime.json');
    expect(result.saved).toBe(true);
    expect(fs.existsSync(path.join(projectDir, '配置A', 'level_2_runtime.json'))).toBe(true);
    expect(fs.existsSync(path.join(projectDir, '配置A', 'level_1_runtime.json'))).toBe(false);
    expect(fs.existsSync(path.join(projectDir, 'level_2_runtime.json'))).toBe(false);
  });

  it('cloneLevel 克隆到源文件所在子目录', async () => {
    await levels.createLevel('配置A');
    const source = await levels.cloneLevel('配置A/level_1_runtime.json');
    expect(source.levelId).toBe('Level_2');
    expect(fs.existsSync(path.join(projectDir, '配置A', 'level_2_runtime.json'))).toBe(true);
    expect(fs.existsSync(path.join(projectDir, 'level_2_runtime.json'))).toBe(false);
  });

  it('saveLevel 改名为已存在的关卡时阻止覆盖', async () => {
    await levels.createLevel();
    await levels.createLevel();
    const source = await levels.readLevel('level_1_runtime.json');
    source.levelId = 'Level_2';
    source.runtimeConfigId = '2';
    const result = await levels.saveLevel(source, 'level_1_runtime.json');
    expect(result.saved).toBe(false);
    expect(result.errors.some(message => message.includes('已被') || message.includes('已存在'))).toBe(true);
    expect(fs.existsSync(path.join(projectDir, 'level_1_runtime.json'))).toBe(true);
    expect(fs.existsSync(path.join(projectDir, 'level_2_runtime.json'))).toBe(true);
  });
});
