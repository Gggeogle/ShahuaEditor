import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { ProjectService } from './services/project-service';
import { LevelRepository } from './services/level-repository';
import { SvnService } from './services/svn-service';
import { createProjectApi } from './api/project-api';
import { createLevelApi } from './api/level-api';
import { createSvnApi } from './api/svn-api';
import { createFsApi } from './api/fs-api';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const distDir = path.join(repoRoot, 'dist');
const defaultProjectRoot = process.env.EDITOR_PROJECT_ROOT || path.join(repoRoot, 'sample-project');
const cacheRoot = path.join(repoRoot, '.cache');

const projects = new ProjectService(cacheRoot);
const levels = new LevelRepository(projects);
const svnRootFile = path.join(cacheRoot, 'svn-root.json');

function loadSvnRoot(): string | null {
  try {
    if (!fs.existsSync(svnRootFile)) return null;
    const data = JSON.parse(fs.readFileSync(svnRootFile, 'utf8')) as { root?: string };
    const root = String(data.root ?? '').trim();
    if (root && fs.existsSync(root) && fs.statSync(root).isDirectory()) return root;
  } catch {
    // 缓存损坏时忽略，回退到当前项目目录
  }
  return null;
}

function persistSvnRoot(root: string): void {
  try {
    fs.mkdirSync(cacheRoot, { recursive: true });
    fs.writeFileSync(svnRootFile, JSON.stringify({ root }));
  } catch {
    // 写缓存失败不阻塞切换工作副本
  }
}

let svnWorkingCopyRoot: string | null = loadSvnRoot();

function getSvnRoot(): string {
  if (svnWorkingCopyRoot) return svnWorkingCopyRoot;
  const context = projects.getCurrent();
  if (!context) throw new Error('请先打开项目。');
  return context.root;
}

const app = express();
app.use(express.json({ limit: '60mb' }));

app.use('/api/project', createProjectApi(projects, levels));
app.use('/api/levels', createLevelApi(levels));
app.use('/api/fs', createFsApi());

// SVN 服务：工作副本路径可独立切换（默认跟随项目根目录）
app.use('/api/svn', (_req, res, next) => {
  let root: string;
  try {
    root = getSvnRoot();
  } catch (error) {
    res.status(400).json({ ok: false, error: (error as Error).message });
    return;
  }
  const svn = new SvnService(root);
  createSvnApi(svn, {
    getRoot: getSvnRoot,
    setRoot: nextRoot => {
      svnWorkingCopyRoot = nextRoot;
      persistSvnRoot(nextRoot);
    }
  })(_req, res, next);
});

// 静态资源：优先使用构建产物
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    const index = path.join(distDir, 'index.html');
    if (fs.existsSync(index)) res.sendFile(index);
    else res.status(404).send('前端尚未构建，请运行 npm run build。');
  });
}

app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[editor-server]', error);
  res.status(500).json({ ok: false, error: error.message || '服务器内部错误' });
});

const port = Number(process.env.PORT || 8786);

async function ensureSampleProject(): Promise<void> {
  if (!fs.existsSync(defaultProjectRoot)) {
    const templatePath = path.join(repoRoot, 'assets', 'template-level.json');
    await projects.createProject(repoRoot, 'sample-project', templatePath);
    console.log(`[editor-server] 已创建示例项目：${defaultProjectRoot}`);
  }
  try {
    await projects.openProject(defaultProjectRoot);
    console.log(`[editor-server] 已打开示例项目：${defaultProjectRoot}`);
  } catch (error) {
    console.warn(`[editor-server] 示例项目打开失败：${(error as Error).message}`);
  }
}

const server = app.listen(port, async () => {
  console.log(`[editor-server] 沙画关卡编辑器已启动：http://localhost:${port}`);
  await ensureSampleProject();
  if (process.env.OPEN_BROWSER === '1') {
    const url = `http://localhost:${port}`;
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'linux') {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  }
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[editor-server] 端口 ${port} 已被占用：可能已有编辑器实例在运行。`);
    console.error(`[editor-server] 请直接打开 http://localhost:${port}，或关闭旧进程后重新启动。`);
    process.exit(1);
  }
  console.error(error);
  process.exit(1);
});
