import { Router } from 'express';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { hasLevelFilesIn } from '../services/directory-scanner';

const SKIP_DIRS = new Set(['$RECYCLE.BIN', 'System Volume Information', 'Recovery', '$SysReset']);

export interface BrowseEntry {
  name: string;
  path: string;
  hasManifest: boolean;
  hasLevelFiles: boolean;
}

function getDrives(): string[] {
  if (process.platform === 'win32') {
    const drives: string[] = [];
    for (let code = 65; code <= 90; code += 1) {
      const letter = String.fromCharCode(code);
      if (fsSync.existsSync(`${letter}:\\`)) drives.push(`${letter}:\\`);
    }
    return drives;
  }
  return ['/'];
}

/** 目录浏览：列出指定目录的子文件夹（含项目/关卡标记），空路径返回盘符列表。 */
export function createFsApi(): Router {
  const router = Router();

  router.get('/browse', async (req, res, next) => {
    try {
      const raw = String(req.query.path ?? '').trim();
      if (!raw) {
        res.json({ ok: true, path: null, parent: null, drives: getDrives(), entries: [] });
        return;
      }
      const abs = path.resolve(raw);
      const stat = await fs.stat(abs).catch(() => null);
      if (!stat?.isDirectory()) {
        res.status(400).json({ ok: false, error: `目录不存在或不可访问：${abs}` });
        return;
      }
      const items = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
      const entries: BrowseEntry[] = [];
      for (const item of items) {
        if (!item.isDirectory()) continue;
        if (item.name.startsWith('.')) continue;
        if (SKIP_DIRS.has(item.name)) continue;
        const full = path.join(abs, item.name);
        const [hasManifest, hasLevelFiles] = await Promise.all([
          fs.access(path.join(full, 'editor-project.json')).then(() => true, () => false),
          hasLevelFilesIn(full)
        ]);
        entries.push({ name: item.name, path: full, hasManifest, hasLevelFiles });
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      res.json({
        ok: true,
        path: abs,
        parent: path.dirname(abs),
        drives: getDrives(),
        entries
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
