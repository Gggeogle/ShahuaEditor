import { Router } from 'express';
import type { LevelRepository } from '../services/level-repository';

export function createLevelApi(levels: LevelRepository): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ ok: true, levels: levels.listLevels() });
  });

  router.get('/:file(*)', async (req, res, next) => {
    try {
      const source = await levels.readLevel(req.params.file);
      res.json({ ok: true, source });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const dir = String(req.body?.dir ?? '').trim() || undefined;
      const source = await levels.createLevel(dir);
      res.json({ ok: true, source });
    } catch (error) {
      next(error);
    }
  });

  router.put('/:file(*)', async (req, res, next) => {
    try {
      const result = await levels.saveLevel(req.body, req.params.file);
      res.json({ ok: true, result });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:file(*)', async (req, res, next) => {
    try {
      await levels.deleteLevel(req.params.file);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:file(*)/clone', async (req, res, next) => {
    try {
      const source = await levels.cloneLevel(req.params.file);
      res.json({ ok: true, source });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:file(*)/validate', async (req, res, next) => {
    try {
      const report = await levels.validateLevel(req.params.file);
      res.json({ ok: true, report });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
