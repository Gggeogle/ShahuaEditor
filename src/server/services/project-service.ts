import fs from 'node:fs/promises';
import path from 'node:path';
import { stableStringify } from '../../shared/utils/stable-json';
import type { FolderProject, FolderProjectContext, ProjectFileEntry } from '../../shared/models/project';
import { assertProjectRoot } from '../security/path-guard';
import { ensureDir, readJsonFile, writeFileAtomic } from './atomic-file-writer';
import { scanProjectFiles } from './directory-scanner';
import { sanitizeWindowsFileName } from '../../shared/utils/svn';

export const CACHE_SCHEMA_VERSION = 1;

function sanitizeName(name: string): string {
  return sanitizeWindowsFileName(String(name).replace(/\s+/g, '_')) || 'project';
}

function projectKey(root: string, projectName: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < root.length; i += 1) {
    hash ^= root.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${sanitizeName(projectName)}-${hash.toString(16).padStart(8, '0')}`;
}

/**
 * 项目服务（关卡目录模型）：
 * - 项目 = 任意文件夹（通常是 SVN 工作副本）
 * - 不在项目目录内创建任何文件；清单/日志等中间数据全部放在编辑器缓存目录 .cache/<projectKey>/
 */
export class ProjectService {
  private current: FolderProjectContext | null = null;

  constructor(private cacheRoot: string) {}

  getCurrent(): FolderProjectContext | null {
    return this.current;
  }

  private cacheDirFor(key: string): string {
    return path.join(this.cacheRoot, key);
  }

  private manifestPathFor(key: string): string {
    return path.join(this.cacheDirFor(key), 'manifest.json');
  }

  async openProject(rootInput: string): Promise<FolderProjectContext> {
    const root = assertProjectRoot(rootInput);
    const projectName = path.basename(root);
    const levels = await scanProjectFiles(root);
    const context = { root, projectKey: projectKey(root, projectName), projectName, levels };
    await this.persist(context);
    this.current = context;
    return context;
  }

  /**
   * 新建项目：在父目录下创建“名称”对应的新文件夹，
   * 并放入一个模板关卡（模板由调用方提供），随后直接打开。
   */
  async createProject(parentInput: string, nameInput: string, templateFile?: string): Promise<FolderProjectContext> {
    const parent = assertProjectRoot(parentInput);
    const name = sanitizeName(nameInput);
    const dir = path.join(parent, name);
    await ensureDir(dir);
    if (templateFile) {
      const template = await readJsonFile<Record<string, unknown>>(templateFile);
      template.levelName = 'Level_1';
      template.runtimeConfigId = '1';
      const target = path.join(dir, 'Level_1.json');
      if (!(await fs.access(target).then(() => true, () => false))) {
        await writeFileAtomic(target, stableStringify(template));
      }
    }
    return this.openProject(dir);
  }

  /** 重新扫描目录并更新缓存清单，返回新增/移除。 */
  async scanProject(): Promise<{ levels: ProjectFileEntry[]; added: ProjectFileEntry[]; removed: string[]; errors: string[] }> {
    if (!this.current) throw new Error('尚未打开项目。');
    const next = await scanProjectFiles(this.current.root);
    const previous = this.current.levels;
    const previousNames = new Set(previous.map(entry => entry.fileName));
    const nextNames = new Set(next.map(entry => entry.fileName));
    const added = next.filter(entry => !previousNames.has(entry.fileName));
    const removed = [...previousNames].filter(name => !nextNames.has(name));
    this.current = { ...this.current, levels: next };
    await this.persist(this.current);
    return { levels: next, added, removed, errors: [] };
  }

  /** 更新关卡清单（保存/删除/复制后调用）。 */
  async updateLevels(levels: ProjectFileEntry[]): Promise<void> {
    if (!this.current) throw new Error('尚未打开项目。');
    this.current = { ...this.current, levels };
    await this.persist(this.current);
  }

  /** 项目级校验：每个可读关卡解析后做结构校验。 */
  async validateProject(): Promise<{ valid: boolean; issues: string[] }> {
    if (!this.current) throw new Error('尚未打开项目。');
    const issues: string[] = [];
    const { validateLevelSource } = await import('../../core/validation/level-validator');
    const { migrateLevelSource } = await import('../../core/serialization/migrations');
    for (const entry of this.current.levels) {
      if (entry.status === 'error') {
        issues.push(`${entry.fileName}：${entry.error}`);
        continue;
      }
      try {
        const raw = await readJsonFile<unknown>(path.join(this.current.root, entry.fileName));
        const source = migrateLevelSource(raw);
        const report = validateLevelSource(source);
        for (const issue of report.issues) {
          if (issue.severity === 'error') issues.push(`${entry.fileName}：${issue.message}`);
        }
      } catch (error) {
        issues.push(`${entry.fileName}：${(error as Error).message}`);
      }
    }
    return { valid: issues.length === 0, issues };
  }

  private async persist(context: FolderProjectContext): Promise<void> {
    const project: FolderProject = {
      schemaVersion: CACHE_SCHEMA_VERSION,
      projectKey: context.projectKey,
      projectName: context.projectName,
      root: context.root,
      levels: context.levels
    };
    await ensureDir(this.cacheDirFor(context.projectKey));
    await writeFileAtomic(this.manifestPathFor(context.projectKey), stableStringify(project));
  }
}
