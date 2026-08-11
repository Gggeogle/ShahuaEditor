import fs from 'node:fs/promises';
import path from 'node:path';
import { migrateLevelSource } from '../../core/serialization/migrations';
import type { ProjectFileEntry } from '../../shared/models/project';

const SKIP_DIRS = new Set([
  '.git',
  '.svn',
  'node_modules',
  'dist',
  'backups',
  '.editor-logs',
  '.cache',
  '$RECYCLE.BIN',
  'System Volume Information',
  'Recovery'
]);

export interface ScanResult {
  levels: ProjectFileEntry[];
  added: ProjectFileEntry[];
  removed: string[];
  errors: string[];
}

/**
 * 扫描关卡目录：目录内所有 *.json 均为候选关卡文件，
 * 逐个尝试迁移解析；成功标记 ok，失败标记 error 并记录原因。
 */
export async function scanProjectFiles(root: string, maxDepth = 3): Promise<ProjectFileEntry[]> {
  const files: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.name.toLowerCase().endsWith('.json')) {
        files.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    }
  };
  await walk(root, 0);
  // 排序规则：先按目录分组（根目录在前，子目录按数字感知排序），
  // 同目录内按文件名数字感知排序，Level_2 排在 Level_10 之前。
  files.sort((a, b) => {
    const aDir = a.includes('/') ? a.slice(0, a.lastIndexOf('/')) : '';
    const bDir = b.includes('/') ? b.slice(0, b.lastIndexOf('/')) : '';
    if (aDir !== bDir) {
      if (!aDir) return -1;
      if (!bDir) return 1;
      return aDir.localeCompare(bDir, 'zh-Hans-CN', { numeric: true });
    }
    return a.localeCompare(b, undefined, { numeric: true });
  });

  const entries: ProjectFileEntry[] = [];
  for (const file of files) {
    const fileName = file;
    try {
      const raw = JSON.parse((await fs.readFile(path.join(root, file), 'utf8')).replace(/^\uFEFF/, ''));
      const source = migrateLevelSource(raw);
      if (!source.levelId) throw new Error('缺少 levelName 字段');
      entries.push({
        fileName,
        levelName: source.levelId,
        runtimeConfigId: source.runtimeConfigId,
        status: 'ok',
        order: entries.length + 1
      });
    } catch (error) {
      entries.push({
        fileName,
        levelName: '',
        runtimeConfigId: '',
        status: 'error',
        error: (error as Error).message,
        order: entries.length + 1
      });
    }
  }
  return entries;
}

/** 对比新旧扫描结果，返回新增/移除清单。 */
export function diffProjectFiles(
  previous: ProjectFileEntry[],
  next: ProjectFileEntry[]
): { added: ProjectFileEntry[]; removed: string[] } {
  const previousNames = new Set(previous.map(entry => entry.fileName));
  const nextNames = new Set(next.map(entry => entry.fileName));
  return {
    added: next.filter(entry => !previousNames.has(entry.fileName)),
    removed: [...previousNames].filter(name => !nextNames.has(name))
  };
}

/** 判断目录内是否存在 json 候选文件（供文件夹浏览器打标，递归早退，最多 3 层）。 */
export async function hasLevelFilesIn(dir: string, depth = 3): Promise<boolean> {
  if (depth < 0) return false;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) return true;
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
      if (await hasLevelFilesIn(path.join(dir, entry.name), depth - 1)) return true;
    }
  }
  return false;
}
