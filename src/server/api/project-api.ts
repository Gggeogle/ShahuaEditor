import { Router } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LevelSource } from '../../shared/models/level';
import type { ProjectService } from '../services/project-service';
import type { LevelRepository } from '../services/level-repository';

export function createProjectApi(projects: ProjectService, levels: LevelRepository): Router {
  const router = Router();

  router.post('/open', async (req, res, next) => {
    try {
      const root = String(req.body?.root ?? '').trim();
      if (!root) throw new Error('请提供项目目录路径。');
      const context = await projects.openProject(root);
      res.json({ ok: true, context });
    } catch (error) {
      next(error);
    }
  });

  router.post('/create', async (req, res, next) => {
    try {
      const parent = String(req.body?.parent ?? '').trim();
      const name = String(req.body?.name ?? '').trim();
      if (!parent) throw new Error('请提供父目录路径。');
      if (!name) throw new Error('请提供新项目（文件夹）名称。');
      const templatePath = resolveTemplatePath();
      const context = await projects.createProject(parent, name, templatePath);
      res.json({ ok: true, context });
    } catch (error) {
      next(error);
    }
  });

  router.get('/current', (_req, res) => {
    res.json({ ok: true, context: projects.getCurrent() });
  });

  router.post('/scan', async (_req, res, next) => {
    try {
      const scan = await projects.scanProject();
      res.json({ ok: true, scan });
    } catch (error) {
      next(error);
    }
  });

  router.post('/validate', async (_req, res, next) => {
    try {
      const report = await projects.validateProject();
      res.json({ ok: true, report });
    } catch (error) {
      next(error);
    }
  });

  router.post('/save-all', async (req, res, next) => {
    try {
      const body = req.body as { levels?: Array<{ fileName: string; source: LevelSource }> };
      const result = await levels.saveAll(body.levels ?? []);
      res.json({ ok: true, result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function resolveTemplatePath(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets/template-level.json');
}
