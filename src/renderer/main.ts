import './style.css';
import { byId, openAlert, showToast } from './dom';
import { EditorStore } from './store/editor-store';
import { ProjectStore } from './store/project-store';
import { GridPanel } from './views/grid-panel';
import { EditorModal } from './views/editor-modal';
import { BucketPanel } from './views/bucket-panel';
import { SimulationPanel } from './views/simulation-panel';
import { BatchPanel } from './views/batch-panel';
import { SvnPanel } from './views/svn-panel';
import { ProjectPanel } from './views/project-panel';
import { FolderBrowser } from './views/folder-browser';
import { api } from './api/client';
import { buildSourceFromEditorStore } from './source-builder';
import { parseLevelSource } from '../core/serialization/source-serializer';
import { validateLevelSource } from '../core/validation/level-validator';
import { createDemoGrids } from '../core/grid/templates';
import {
  defaultAnalysisSettings,
  defaultCapacityRules,
  defaultGameplayConfig,
  defaultGenerator,
  defaultImageSource
} from '../core/serialization/migrations';
import { makeDefaultBucket } from '../core/buckets/bucket-capacity';
import type { LevelDocument } from '../core/serialization/source-serializer';
import type { LevelSource } from '../shared/models/level';

const editorStore = new EditorStore();
const projectStore = new ProjectStore();
const folderBrowser = new FolderBrowser();

const editorModal = new EditorModal(editorStore);
const gridPanel = new GridPanel(editorStore);
gridPanel.onOpenEditor(target => editorModal.openEditor(target));
new BucketPanel(editorStore);
new SimulationPanel(editorStore);
new BatchPanel(editorStore);
new SvnPanel(projectStore, folderBrowser);

function loadIntoEditor(source: LevelSource): void {
  editorStore.loadLevelSource(source, false);
}

function clearEditor(): void {
  const grids = createDemoGrids(10);
  const capacityRules = defaultCapacityRules();
  const buckets = [];
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 5; col += 1) buckets.push(makeDefaultBucket(row, col, capacityRules));
  }
  const document: LevelDocument = {
    grids,
    buckets,
    bucketRows: 10,
    bucketCols: 5,
    capacityRules,
    spacingX: 0.08,
    spacingY: 0.08,
    generator: defaultGenerator(),
    imageSource: defaultImageSource(),
    gameplay: defaultGameplayConfig(),
    analysisSettings: defaultAnalysisSettings()
  };
  editorStore.loadDocument('', '', '未命名关卡', document);
  editorStore.state.dirty = false;
  editorStore.state.statusMessage = '编辑器已清空，可新建关卡或导入 JSON。';
  editorStore.emit();
}

async function saveCurrent(): Promise<boolean> {
  if (!projectStore.state.activeFile) {
    showToast('当前没有活动关卡。');
    return false;
  }
  const source = buildSourceFromEditorStore(editorStore);
  const validation = validateLevelSource(source);
  if (!validation.valid) {
    const messages = validation.issues.filter(issue => issue.severity === 'error').map(issue => issue.message);
    await openAlert('保存被拦截：关卡校验未通过', messages.join('\n') || '校验失败');
    return false;
  }
  try {
    const result = await projectStore.saveCurrent(projectStore.state.activeFile, source);
    if (result.saved) {
      editorStore.markSaved(`已保存 ${source.levelId}。`);
      if (result.errors.length) showToast(result.errors.join('；'));
      return true;
    }
    await openAlert('保存失败', result.errors.join('\n') || '未知错误');
    return false;
  } catch (error) {
    await openAlert('保存失败', (error as Error).message);
    return false;
  }
}

async function saveAll(): Promise<void> {
  if (!projectStore.state.project) {
    showToast('请先打开项目。');
    return;
  }
  try {
    const result = await projectStore.saveAll();
    if (result.errors.length) {
      await openAlert('保存全部：部分失败', result.errors.join('\n'));
    } else {
      showToast(`已保存 ${result.savedCount} 关${result.warnings.length ? `，${result.warnings.join('；')}` : ''}。`);
    }
  } catch (error) {
    await openAlert('保存全部失败', (error as Error).message);
  }
}

async function validateAll(): Promise<void> {
  if (!projectStore.state.project) {
    showToast('请先打开项目。');
    return;
  }
  try {
    const { report } = await projectStore.validateProject();
    if (report.valid) {
      showToast('项目校验通过。');
    } else {
      await openAlert('项目校验未通过', report.issues.join('\n'));
    }
  } catch (error) {
    await openAlert('校验失败', (error as Error).message);
  }
}

function importJson(file: File | null): void {
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => showToast('JSON 文件读取失败。');
  reader.onload = () => {
    try {
      const source = parseLevelSource(JSON.parse(String(reader.result)));
      editorStore.loadLevelSource(source, true);
      showToast(`JSON 导入成功：${source.levelId}`);
    } catch (error) {
      showToast(`导入失败：${(error as Error).message}`);
    } finally {
      byId<HTMLInputElement>('jsonFileInput').value = '';
    }
  };
  reader.readAsText(file, 'utf-8');
}

function renderFooter(): void {
  byId('dirtyText').textContent = projectStore.state.dirtyLevels.size > 0
    ? `${projectStore.state.dirtyLevels.size} 关未保存`
    : editorStore.state.dirty
      ? '未保存'
      : '已保存';
  byId('statusText').textContent = editorStore.state.statusMessage;
}

function bindTopbar(): void {
  byId('saveCurrentBtn').addEventListener('click', () => void saveCurrent());
  byId('saveAllBtn').addEventListener('click', () => void saveAll());
  byId('validateAllBtn').addEventListener('click', () => void validateAll());
  byId('importJsonBtn').addEventListener('click', () => byId<HTMLInputElement>('jsonFileInput').click());
  byId('jsonFileInput').addEventListener('change', event => importJson((event.target as HTMLInputElement).files?.[0] ?? null));
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void saveCurrent();
    }
  });
  window.addEventListener('beforeunload', event => {
    if (editorStore.state.dirty || projectStore.state.dirtyLevels.size > 0) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

byId('buildVersion').textContent = '沙画关卡编辑器 v1.4 · 2026-08-12（Easy / Soft80 / Hard80 三模式生成）';

const projectPanel = new ProjectPanel({
  editorStore,
  projectStore,
  saveCurrent,
  loadIntoEditor,
  clearEditor,
  folderBrowser
});

editorStore.subscribe(() => {
  // 同步基础信息输入框（用户正在编辑时不做覆盖）
  const levelInput = byId<HTMLInputElement>('levelName');
  const runtimeInput = byId<HTMLInputElement>('runtimeConfigId');
  if (document.activeElement !== levelInput) {
    levelInput.value = editorStore.state.levelId;
  }
  if (document.activeElement !== runtimeInput) {
    runtimeInput.value = editorStore.state.runtimeConfigId;
  }
  if (editorStore.state.dirty && editorStore.state.levelId) {
    const key = projectStore.state.activeFile ?? `${editorStore.state.levelId}.json`;
    projectStore.registerDirty(key, buildSourceFromEditorStore(editorStore));
  } else if (!editorStore.state.dirty && editorStore.state.levelId) {
    if (projectStore.state.activeFile) projectStore.clearDirty(projectStore.state.activeFile);
  }
  renderFooter();
});
projectStore.subscribe(renderFooter);

// Level ID / 运行配置 ID 输入框写回 store（编辑时输入框不被 subscribe 覆盖）
const levelIdInput = byId<HTMLInputElement>('levelName');
const runtimeConfigInput = byId<HTMLInputElement>('runtimeConfigId');
levelIdInput.addEventListener('input', () => editorStore.setLevelId(levelIdInput.value));
runtimeConfigInput.addEventListener('input', () => editorStore.setRuntimeConfigId(runtimeConfigInput.value));

async function boot(): Promise<void> {
  bindTopbar();
  try {
    const { context } = await api.getProject();
    if (context) {
      projectStore.state.project = context;
      await projectStore.refreshLevels();
      const firstOk = projectStore.state.levels.find(entry => entry.status === 'ok');
      if (firstOk) {
        await projectPanel.switchTo(firstOk.fileName);
      } else {
        projectStore.setActiveFile(null);
        clearEditor();
      }
    } else {
      byId('headerProjectText').textContent = '未打开项目 · 请先打开或新建项目';
    }
  } catch (error) {
    byId('headerProjectText').textContent = '无法连接本地服务，请通过 run-editor.bat 启动。';
    showToast(`本地服务连接失败：${(error as Error).message}`);
  }
  byId('appReady').textContent = 'ready';
  (window as unknown as { __APP_READY__?: boolean }).__APP_READY__ = true;
}

void boot();
