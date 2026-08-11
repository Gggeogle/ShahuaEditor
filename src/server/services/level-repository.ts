import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableStringify } from '../../shared/utils/stable-json';
import type { LevelSource } from '../../shared/models/level';
import type { FolderProjectContext, ProjectFileEntry, SaveAllResult, SaveLevelResult } from '../../shared/models/project';
import { migrateLevelSource } from '../../core/serialization/migrations';
import { buildGameLevel } from '../../core/serialization/runtime-builder';
import { validateLevelSource } from '../../core/validation/level-validator';
import { ensureDir, readJsonFile, writeFileAtomic } from './atomic-file-writer';
import { resolveWithinRoot } from '../security/path-guard';
import { ProjectService } from './project-service';
import { scanProjectFiles } from './directory-scanner';
import { sanitizeWindowsFileName } from '../../shared/utils/svn';

function safeFileName(name: string): string {
  return sanitizeWindowsFileName(name);
}

/** 沙画运行时文件名：level_x_runtime.json（x 取运行配置 ID / Level ID 中的数字）。 */
function levelRuntimeFileName(source: LevelSource): string {
  const runtime = Number(source.runtimeConfigId);
  const numericId = Number.isInteger(runtime) && runtime > 0
    ? runtime
    : Number(String(source.levelId).match(/(\d+)\s*$/)?.[1]) || 0;
  if (numericId > 0) return `level_${numericId}_runtime.json`;
  return `${safeFileName(source.levelId) || 'level'}_runtime.json`;
}

/** 从带子目录前缀的 fileName 中取出目录部分（无目录时返回空字符串）。 */
function dirOf(fileName: string): string {
  const dir = path.posix.dirname(fileName.replace(/\\/g, '/'));
  return dir === '.' ? '' : dir;
}

export class LevelRepository {
  constructor(private projects: ProjectService) {}

  private ctx(): FolderProjectContext {
    const current = this.projects.getCurrent();
    if (!current) throw new Error('尚未打开项目。');
    return current;
  }

  private filePath(fileName: string): string {
    return resolveWithinRoot(this.ctx().root, fileName);
  }

  listLevels(): ProjectFileEntry[] {
    return this.ctx().levels.slice();
  }

  async readLevel(fileName: string): Promise<LevelSource> {
    const raw = await readJsonFile<unknown>(this.filePath(fileName));
    return migrateLevelSource(raw);
  }

  /** 新建关卡：复制模板并生成下一个可用的 level_x_runtime.json；dir 指定时创建在该子目录中。 */
  async createLevel(dir?: string): Promise<LevelSource> {
    const ctx = this.ctx();
    const usedNames = new Set(ctx.levels.map(entry => entry.levelName));
    let index = 1;
    let levelName = `Level_${index}`;
    while (usedNames.has(levelName)) {
      index += 1;
      levelName = `Level_${index}`;
    }
    const templatePath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../assets/template-level.json'
    );
    const template = await readJsonFile<Record<string, unknown>>(templatePath);
    template.levelName = levelName;
    template.runtimeConfigId = String(index);
    const source = migrateLevelSource(template);
    const fileName = levelRuntimeFileName(source);
    const target = dir ? `${dir.replace(/\\/g, '/')}/${fileName}` : fileName;
    if (dir) await ensureDir(this.filePath(dir));
    await writeFileAtomic(this.filePath(target), stableStringify(buildGameLevel(source)));
    await this.rescan();
    return this.readLevel(target);
  }

  /**
   * 保存关卡：校验结构（数量覆盖仅警告），导出为游戏格式写回原文件。
   * levelName / 运行配置 ID 变更时自动重命名为 level_x_runtime.json。
   */
  async saveLevel(source: LevelSource, previousFileName?: string): Promise<SaveLevelResult> {
    const validation = validateLevelSource(source);
    const structural = validation.issues.filter(
      issue => issue.severity === 'error' && issue.code !== 'capacity_under_coverage'
    );
    const warnings = validation.issues
      .filter(issue => issue.severity === 'warning' || issue.code === 'capacity_under_coverage')
      .map(issue => issue.message);
    if (structural.length) {
      return {
        levelId: source.levelId,
        saved: false,
        runtimeBuilt: true,
        warnings,
        errors: structural.map(issue => issue.message)
      };
    }

    const baseName = levelRuntimeFileName(source);
    const previousDir = previousFileName ? dirOf(previousFileName) : '';
    const targetFileName = baseName
      ? (previousDir ? `${previousDir}/${baseName}` : baseName)
      : previousFileName ?? 'level.json';
    if (previousFileName && previousFileName !== targetFileName) {
      const duplicate = this.ctx().levels.find(entry =>
        entry.levelName === source.levelId && entry.fileName !== previousFileName
      );
      if (duplicate) {
        return {
          levelId: source.levelId,
          saved: false,
          runtimeBuilt: true,
          warnings,
          errors: [`关卡名称 ${source.levelId} 已被 ${duplicate.fileName} 使用，请换一个 Level ID。`]
        };
      }
      const targetExists = await fs.access(this.filePath(targetFileName)).then(() => true, () => false);
      if (targetExists) {
        return {
          levelId: source.levelId,
          saved: false,
          runtimeBuilt: true,
          warnings,
          errors: [`${targetFileName} 已存在，请换一个 Level ID 再保存。`]
        };
      }
    }
    if (previousFileName && previousFileName !== targetFileName) {
      await fs.rm(this.filePath(previousFileName), { force: true }).catch(() => undefined);
    }
    const gameFile = buildGameLevel(source);
    await writeFileAtomic(this.filePath(targetFileName), stableStringify(gameFile));
    await this.rescan();
    return { levelId: source.levelId, saved: true, runtimeBuilt: true, warnings, errors: [] };
  }

  async saveAll(levels: Array<{ fileName: string; source: LevelSource }>): Promise<SaveAllResult> {
    const errors: string[] = [];
    const warnings: string[] = [];
    let savedCount = 0;
    for (const { fileName, source } of levels) {
      const result = await this.saveLevel(source, fileName);
      warnings.push(...result.warnings);
      if (result.saved) savedCount += 1;
      else errors.push(`${fileName}：${result.errors.join('；') || '保存失败'}`);
    }
    return { savedCount, skippedCount: errors.length, warnings, errors };
  }

  async deleteLevel(fileName: string): Promise<void> {
    await fs.rm(this.filePath(fileName), { force: true });
    await this.rescan();
  }

  async cloneLevel(fileName: string): Promise<LevelSource> {
    const source = await this.readLevel(fileName);
    const ctx = this.ctx();
    const usedNames = new Set(ctx.levels.map(entry => entry.levelName));
    let index = 1;
    let levelName = `Level_${index}`;
    while (usedNames.has(levelName)) {
      index += 1;
      levelName = `Level_${index}`;
    }
    source.levelId = levelName;
    source.runtimeConfigId = String(index);
    const dir = dirOf(fileName);
    const target = dir ? `${dir}/${levelRuntimeFileName(source)}` : levelRuntimeFileName(source);
    const gameFile = buildGameLevel(source);
    await writeFileAtomic(this.filePath(target), stableStringify(gameFile));
    await this.rescan();
    return this.readLevel(target);
  }

  async validateLevel(fileName: string): Promise<{ valid: boolean; issues: string[] }> {
    try {
      const source = await this.readLevel(fileName);
      const report = validateLevelSource(source);
      return {
        valid: report.valid,
        issues: report.issues.filter(issue => issue.severity === 'error').map(issue => issue.message)
      };
    } catch (error) {
      return { valid: false, issues: [(error as Error).message] };
    }
  }

  private async rescan(): Promise<void> {
    const ctx = this.ctx();
    const levels = await scanProjectFiles(ctx.root);
    await this.projects.updateLevels(levels);
  }
}
