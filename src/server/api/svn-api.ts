import { Router } from 'express';
import type { SvnService } from '../services/svn-service';
import { assertProjectRoot } from '../security/path-guard';
import { describeSvnError } from '../../shared/utils/svn';

export interface SvnRootController {
  getRoot(): string;
  setRoot(root: string): void;
}

export function createSvnApi(svn: SvnService, rootController?: SvnRootController): Router {
  const router = Router();

  router.get('/root', (_req, res) => {
    if (!rootController) {
      res.status(400).json({ ok: false, error: '当前服务不支持切换工作副本路径。' });
      return;
    }
    res.json({ ok: true, root: rootController.getRoot() });
  });

  router.post('/root', (req, res, next) => {
    try {
      if (!rootController) {
        res.status(400).json({ ok: false, error: '当前服务不支持切换工作副本路径。' });
        return;
      }
      const root = String(req.body?.root ?? '').trim();
      if (!root) throw new Error('请提供工作副本目录路径。');
      rootController.setRoot(assertProjectRoot(root));
      res.json({ ok: true, root: rootController.getRoot() });
    } catch (error) {
      next(error);
    }
  });

  router.get('/info', async (_req, res, next) => {
    try {
      if (!(await svn.isAvailable())) {
        res.status(200).json({ ok: false, error: 'SVN 命令行工具不可用' });
        return;
      }
      res.json({ ok: true, info: await svn.getInfo() });
    } catch (error) {
      next(error);
    }
  });

  router.get('/status', async (_req, res, next) => {
    try {
      if (!(await svn.isAvailable())) {
        res.status(200).json({ ok: false, error: 'SVN 命令行工具不可用' });
        return;
      }
      res.json({ ok: true, entries: await svn.getStatus() });
    } catch (error) {
      next(error);
    }
  });

  router.post('/update', async (_req, res, next) => {
    try {
      const result = await svn.update();
      res.json({ ok: result.ok, result });
    } catch (error) {
      next(error);
    }
  });

  router.post('/add', async (req, res, next) => {
    try {
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.map(String) : [];
      const result = await svn.add(paths);
      res.json({ ok: result.ok, result });
    } catch (error) {
      next(error);
    }
  });

  router.post('/commit', async (req, res, next) => {
    try {
      const message = String(req.body?.message ?? '');
      const paths = Array.isArray(req.body?.paths)
        ? req.body.paths.map(String).filter(Boolean)
        : [];
      const result = paths.length
        ? await svn.commitSelected(message, paths)
        : await svn.commit(message);
      const error = result.ok ? undefined : describeSvnError(result.stderr || result.stdout || 'svn commit 失败');
      res.json({ ok: result.ok, result, error });
    } catch (error) {
      next(error);
    }
  });

  router.post('/cleanup', async (req, res, next) => {
    try {
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.map(String) : [];
      const result = await svn.cleanup(paths);
      const error = result.ok ? undefined : describeSvnError(result.stderr || result.stdout || 'svn cleanup 失败');
      res.json({ ok: result.ok, result, error });
    } catch (error) {
      next(error);
    }
  });

  router.get('/diff', async (req, res, next) => {
    try {
      const content = await svn.diff(String(req.query.path ?? ''));
      res.type('text/plain').send(content);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
