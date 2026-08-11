import { byId, openAlert, openConfirm, showToast } from '../dom';
import type { EditorStore } from '../store/editor-store';
import type { ProjectStore } from '../store/project-store';
import type { LevelSource } from '../../shared/models/level';
import type { ProjectFileEntry } from '../../shared/models/project';
import { api } from '../api/client';
import type { FolderBrowser } from './folder-browser';

export interface ProjectPanelDeps {
  editorStore: EditorStore;
  projectStore: ProjectStore;
  saveCurrent: () => Promise<boolean>;
  loadIntoEditor: (source: LevelSource) => void;
  clearEditor: () => void;
  folderBrowser: FolderBrowser;
}

export class ProjectPanel {
  private searchQuery = '';
  private activeSubdir: string | null = null;
  private lastProjectRoot: string | null = null;

  constructor(private deps: ProjectPanelDeps) {
    this.bindEvents();
    this.deps.projectStore.subscribe(() => this.render());
    this.deps.editorStore.subscribe(() => this.render());
  }

  private bindEvents(): void {
    byId('openProjectBtn').addEventListener('click', () => void this.openProject());
    byId('browseProjectBtn').addEventListener('click', () => void this.browseProjectPath());
    byId('createProjectBtn').addEventListener('click', () => void this.createProject());
    byId('refreshLevelsBtn').addEventListener('click', () => void this.rescanLevels());
    byId('newLevelBtn').addEventListener('click', () => void this.createLevel());
    byId('cloneLevelBtn').addEventListener('click', () => void this.cloneLevel());
    byId('deleteLevelBtn').addEventListener('click', () => void this.deleteLevel());
    byId('levelSearchInput').addEventListener('input', () => {
      this.searchQuery = byId<HTMLInputElement>('levelSearchInput').value.trim().toLowerCase();
      this.render();
    });
    byId('levelSubdirSelect').addEventListener('change', () => {
      this.activeSubdir = byId<HTMLSelectElement>('levelSubdirSelect').value || null;
      this.render();
    });
    byId('prevLevelBtn').addEventListener('click', () => this.navigate(-1));
    byId('nextLevelBtn').addEventListener('click', () => this.navigate(1));
  }

  private async browseProjectPath(): Promise<void> {
    const picked = await this.deps.folderBrowser.open('选择关卡目录（SVN 工作副本或任意含配置的文件夹）');
    if (picked) byId<HTMLInputElement>('projectRootInput').value = picked;
  }

  private async rescanLevels(): Promise<void> {
    const projects = this.deps.projectStore;
    if (!projects.state.project) {
      showToast('请先打开目录。');
      return;
    }
    try {
      const { scan } = await api.scanProject();
      await projects.refreshLevels();
      const parts: string[] = [];
      if (scan.added.length) parts.push(`新增 ${scan.added.length} 个文件`);
      if (scan.removed.length) parts.push(`移除 ${scan.removed.length} 个文件`);
      const errorCount = scan.levels.filter(entry => entry.status === 'error').length;
      if (errorCount) parts.push(`${errorCount} 个文件读取失败`);
      showToast(`扫描完成${parts.length ? `：${parts.join('，')}` : ''}。`);
    } catch (error) {
      await openAlert('扫描失败', (error as Error).message);
    }
  }

  private async openProject(): Promise<void> {
    let root = byId<HTMLInputElement>('projectRootInput').value.trim();
    if (!root) {
      const picked = await this.deps.folderBrowser.open('选择关卡目录');
      if (!picked) return;
      root = picked;
      byId<HTMLInputElement>('projectRootInput').value = root;
    }
    try {
      await this.deps.projectStore.openProject(root);
      await this.loadFirstLevel();
      showToast(`已打开：${root}`);
    } catch (error) {
      await openAlert('打开失败', (error as Error).message);
    }
  }

  private async createProject(): Promise<void> {
    let parent = byId<HTMLInputElement>('projectRootInput').value.trim();
    if (!parent) {
      const picked = await this.deps.folderBrowser.open('选择父目录（新项目文件夹将创建在这里）');
      if (!picked) return;
      parent = picked;
      byId<HTMLInputElement>('projectRootInput').value = parent;
    }
    let name = byId<HTMLInputElement>('projectNameInput').value.trim();
    if (!name) {
      name = 'A测';
      byId<HTMLInputElement>('projectNameInput').value = name;
    }
    const action = await openConfirm('新建项目', `将在 ${parent} 下创建文件夹“${name}”，并放入一个模板关卡后打开。`, '创建', null);
    if (action !== 'primary') return;
    try {
      await this.deps.projectStore.createProject(parent, name);
      await this.loadFirstLevel();
      showToast(`已创建项目：${parent}\\${name}`);
    } catch (error) {
      await openAlert('创建失败', (error as Error).message);
    }
  }

  private async createLevel(): Promise<void> {
    const projects = this.deps.projectStore;
    if (!projects.state.project) {
      showToast('请先打开或新建项目。');
      return;
    }
    try {
      const source = await projects.createLevel(this.activeSubdir ?? undefined);
      this.deps.loadIntoEditor(source);
      const entry = projects.state.levels.find(item => item.levelName === source.levelId);
      projects.setActiveFile(entry?.fileName ?? `${source.levelId}.json`);
      showToast(`已新建 ${source.levelId}。`);
    } catch (error) {
      await openAlert('新建关卡失败', (error as Error).message);
    }
  }

  private async cloneLevel(): Promise<void> {
    const projects = this.deps.projectStore;
    const active = projects.state.activeFile;
    if (!active) {
      showToast('请先选择要复制的关卡。');
      return;
    }
    try {
      const source = await projects.cloneLevel(active);
      this.deps.loadIntoEditor(source);
      const entry = projects.state.levels.find(item => item.levelName === source.levelId);
      projects.setActiveFile(entry?.fileName ?? `${source.levelId}.json`);
      showToast(`已复制为 ${source.levelId}。`);
    } catch (error) {
      await openAlert('复制失败', (error as Error).message);
    }
  }

  private async deleteLevel(): Promise<void> {
    const projects = this.deps.projectStore;
    const active = projects.state.activeFile;
    if (!active) {
      showToast('请先选择要删除的关卡。');
      return;
    }
    const action = await openConfirm('删除关卡', `确认删除 ${active}？文件将从目录中移除（可通过 SVN 恢复）。`, '删除', null);
    if (action !== 'primary') return;
    try {
      await projects.deleteLevel(active);
      projects.setActiveFile(null);
      this.deps.clearEditor();
      showToast(`已删除 ${active}。`);
    } catch (error) {
      await openAlert('删除失败', (error as Error).message);
    }
  }

  private navigate(direction: number): void {
    const levels = this.visibleLevels();
    if (!levels.length) return;
    const active = this.deps.projectStore.state.activeFile;
    const index = levels.findIndex(entry => entry.fileName === active);
    const nextIndex = index < 0 ? 0 : Math.min(levels.length - 1, Math.max(0, index + direction));
    const target = levels[nextIndex];
    if (target) void this.switchTo(target.fileName);
  }

  async switchTo(fileName: string): Promise<void> {
    const projects = this.deps.projectStore;
    const editor = this.deps.editorStore;
    const entry = projects.state.levels.find(item => item.fileName === fileName);
    if (!entry) return;
    if (entry.status === 'error') {
      await openAlert(`无法读取 ${fileName}`, entry.error ?? '该文件不是有效的关卡配置。');
      return;
    }
    if (fileName === projects.state.activeFile) return;
    if (editor.state.dirty && editor.state.levelId) {
      const action = await openConfirm(
        '当前关卡尚未保存',
        '请选择：保存并切换 / 放弃修改 / 取消。',
        '保存并切换',
        '放弃修改'
      );
      if (action === 'cancel') return;
      if (action === 'primary') {
        const saved = await this.deps.saveCurrent();
        if (!saved) return;
      }
    }
    try {
      projects.setActiveFile(fileName);
      const source = await projects.loadLevel(fileName);
      this.deps.loadIntoEditor(source);
      projects.clearDirty(fileName);
    } catch (error) {
      await openAlert('加载失败', (error as Error).message);
    }
  }

  private async loadFirstLevel(): Promise<void> {
    const projects = this.deps.projectStore;
    const levels = projects.state.levels;
    const firstOk = levels.find(entry => entry.status === 'ok');
    if (firstOk) await this.switchTo(firstOk.fileName);
    else {
      projects.setActiveFile(null);
      this.deps.clearEditor();
      if (levels.some(entry => entry.status === 'error')) {
        showToast('目录内有无法读取的文件，请点击查看错误。');
      } else {
        showToast('目录中没有关卡配置，可点击“+ 新建关卡”。');
      }
    }
  }

  render(): void {
    const projects = this.deps.projectStore;
    const editor = this.deps.editorStore;
    const project = projects.state.project;
    const errorCount = projects.state.levels.filter(entry => entry.status === 'error').length;
    const projectRoot = project?.root ?? null;
    if (projectRoot !== this.lastProjectRoot) {
      this.lastProjectRoot = projectRoot;
      this.activeSubdir = null;
    }
    byId('headerProjectText').textContent = project
      ? `${project.projectName} · ${projects.state.levels.length} 个文件${errorCount ? ` · ${errorCount} 个错误` : ''}${projects.state.dirtyLevels.size ? ` · ${projects.state.dirtyLevels.size} 个未保存` : ''}`
      : '未打开目录 · 打开一个关卡目录或新建项目（A测/B测）开始编辑';
    byId('projectInfo').textContent = project
      ? `目录：${project.root}\n项目：${project.projectName}\n配置文件：${projects.state.levels.length} 个${errorCount ? `（其中 ${errorCount} 个读取失败）` : ''}`
      : '尚未打开目录。';

    const field = byId('levelSubdirField');
    const select = byId<HTMLSelectElement>('levelSubdirSelect');
    const subdirs = this.deriveSubdirs(projects.state.levels);
    field.hidden = !project;
    if (this.activeSubdir && !subdirs.includes(this.activeSubdir)) this.activeSubdir = null;
    select.innerHTML = '';
    const all = document.createElement('option');
    all.value = '';
    all.textContent = `全部目录（${projects.state.levels.length} 个）`;
    select.appendChild(all);
    for (const dir of subdirs) {
      const option = document.createElement('option');
      option.value = dir;
      const count = projects.state.levels.filter(entry => entry.fileName.startsWith(`${dir}/`)).length;
      option.textContent = `${dir}（${count} 个）`;
      select.appendChild(option);
    }
    select.value = this.activeSubdir ?? '';

    const list = byId('levelList');
    list.innerHTML = '';
    const filtered = this.visibleLevels();
    for (const entry of filtered) {
      const row = document.createElement('div');
      row.className = 'level-row';
      if (entry.fileName === projects.state.activeFile) row.classList.add('active');
      const info = document.createElement('div');
      info.style.minWidth = '0';
      const name = document.createElement('div');
      name.className = 'level-name';
      const displayName = this.activeSubdir ? (entry.fileName.split('/').pop() ?? entry.fileName) : entry.fileName;
      name.textContent = entry.status === 'ok' ? displayName : `${displayName}（读取失败）`;
      name.title = entry.error ?? entry.fileName;
      const meta = document.createElement('div');
      meta.className = 'level-meta';
      meta.textContent = entry.status === 'ok'
        ? `${entry.levelName} · 运行配置 ${entry.runtimeConfigId}`
        : '不是有效的关卡配置';
      info.append(name, meta);
      const state = document.createElement('span');
      state.className = 'level-state';
      const dot = document.createElement('i');
      dot.className = 'level-dot';
      if (entry.status === 'error') {
        dot.style.background = 'var(--danger)';
        dot.style.boxShadow = '0 0 8px rgba(239,82,100,.7)';
      } else if (projects.isDirty(entry.fileName) || (entry.fileName === projects.state.activeFile && editor.state.dirty)) {
        dot.classList.add('dirty');
      }
      state.appendChild(dot);
      state.append(document.createTextNode(
        entry.status === 'error' ? '错误' : projects.isDirty(entry.fileName) ? '未保存' : '已保存'
      ));
      row.append(info, state);
      row.addEventListener('click', () => void this.switchTo(entry.fileName));
      list.appendChild(row);
    }
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:10px;color:var(--muted);font-size:12px;text-align:center;';
      empty.textContent = this.activeSubdir
        ? '该子目录下没有关卡配置。'
        : projects.state.levels.length ? '没有匹配的文件' : '目录暂无关卡配置，点击“+ 新建关卡”。';
      list.appendChild(empty);
    }
  }

  private deriveSubdirs(levels: ProjectFileEntry[]): string[] {
    const dirs = new Set<string>();
    for (const entry of levels) {
      const index = entry.fileName.lastIndexOf('/');
      if (index > 0) dirs.add(entry.fileName.slice(0, index));
    }
    return [...dirs].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }));
  }

  private visibleLevels(): ProjectFileEntry[] {
    const levels = this.deps.projectStore.state.levels;
    const query = this.searchQuery;
    return levels.filter(entry => {
      if (this.activeSubdir && !entry.fileName.startsWith(`${this.activeSubdir}/`)) return false;
      return !query
        || entry.fileName.toLowerCase().includes(query)
        || entry.levelName.toLowerCase().includes(query)
        || entry.runtimeConfigId.toLowerCase().includes(query);
    });
  }
}
