import { api } from '../api/client';
import type { LevelSource } from '../../shared/models/level';
import type {
  FolderProjectContext,
  ProjectFileEntry,
  SaveAllResult,
  SaveLevelResult,
  SvnInfo,
  SvnStatusEntry,
  SvnCommandResult
} from '../../shared/models/project';
import { describeSvnError } from '../../shared/utils/svn';

export interface ProjectStoreState {
  project: FolderProjectContext | null;
  levels: ProjectFileEntry[];
  activeFile: string | null;
  dirtyLevels: Map<string, LevelSource>;
  busy: boolean;
  svnAvailable: boolean | null;
  svnInfo: SvnInfo | null;
  svnEntries: SvnStatusEntry[];
  svnError: string | null;
  svnBusy: boolean;
}

export class ProjectStore {
  private listeners = new Set<() => void>();

  state: ProjectStoreState = {
    project: null,
    levels: [],
    activeFile: null,
    dirtyLevels: new Map(),
    busy: false,
    svnAvailable: null,
    svnInfo: null,
    svnEntries: [],
    svnError: null,
    svnBusy: false
  };

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(): void {
    for (const listener of this.listeners) listener();
  }

  isDirty(fileName: string): boolean {
    return this.state.dirtyLevels.has(fileName);
  }

  registerDirty(fileName: string, source: LevelSource): void {
    this.state.dirtyLevels.delete(this.state.activeFile ?? '');
    this.state.dirtyLevels.set(fileName, source);
    this.emit();
  }

  clearDirty(fileName: string): void {
    this.state.dirtyLevels.delete(fileName);
    this.emit();
  }

  async openProject(root: string): Promise<FolderProjectContext> {
    this.state.busy = true;
    this.emit();
    try {
      const { context } = await api.openProject(root);
      this.state.project = context;
      this.state.levels = context.levels;
      this.state.activeFile = null;
      this.state.dirtyLevels.clear();
      return context;
    } finally {
      this.state.busy = false;
      this.emit();
    }
  }

  async createProject(parent: string, name: string): Promise<FolderProjectContext> {
    this.state.busy = true;
    this.emit();
    try {
      const { context } = await api.createProject(parent, name);
      this.state.project = context;
      this.state.levels = context.levels;
      this.state.activeFile = null;
      this.state.dirtyLevels.clear();
      return context;
    } finally {
      this.state.busy = false;
      this.emit();
    }
  }

  async refreshLevels(): Promise<void> {
    if (!this.state.project) return;
    const { levels } = await api.listLevels();
    this.state.levels = levels;
    if (this.state.activeFile && !levels.some(entry => entry.fileName === this.state.activeFile)) {
      this.state.activeFile = null;
    }
    this.emit();
  }

  /** 重新扫描项目目录（svn update 等外部变化后调用），并刷新关卡列表。 */
  async rescanProject(): Promise<void> {
    if (!this.state.project) return;
    await api.scanProject();
    await this.refreshLevels();
  }

  async loadLevel(fileName: string): Promise<LevelSource> {
    const { source } = await api.getLevel(fileName);
    return source;
  }

  setActiveFile(fileName: string | null): void {
    this.state.activeFile = fileName;
    this.emit();
  }

  async saveCurrent(fileName: string, source: LevelSource): Promise<SaveLevelResult> {
    const { result } = await api.saveLevel(fileName, source);
    if (result.saved) {
      this.clearDirty(fileName);
      await this.refreshLevels();
      const entry = this.state.levels.find(item => item.levelName === source.levelId);
      if (entry) this.state.activeFile = entry.fileName;
    }
    return result;
  }

  async saveAll(): Promise<SaveAllResult> {
    const levels = [...this.state.dirtyLevels.entries()].map(([fileName, source]) => ({ fileName, source }));
    if (!levels.length) {
      return { savedCount: 0, skippedCount: 0, warnings: ['没有未保存的关卡。'], errors: [] };
    }
    const { result } = await api.saveAll(levels);
    if (!result.errors.length) {
      for (const item of levels) this.clearDirty(item.fileName);
      await this.refreshLevels();
    }
    return result;
  }

  async createLevel(dir?: string): Promise<LevelSource> {
    const { source } = await api.createLevel(dir);
    await this.refreshLevels();
    return source;
  }

  async cloneLevel(fileName: string): Promise<LevelSource> {
    const { source } = await api.cloneLevel(fileName);
    await this.refreshLevels();
    return source;
  }

  async deleteLevel(fileName: string): Promise<void> {
    await api.deleteLevel(fileName);
    this.state.dirtyLevels.delete(fileName);
    if (this.state.activeFile === fileName) this.state.activeFile = null;
    await this.refreshLevels();
  }

  async validateLevel(fileName: string) {
    return api.validateLevel(fileName);
  }

  async validateProject() {
    return api.validateProject();
  }

  async svnRefresh(): Promise<void> {
    this.state.svnBusy = true;
    this.state.svnError = null;
    this.emit();
    try {
      const infoResult = await api.svnInfo();
      if (!infoResult.ok) {
        this.state.svnAvailable = false;
        this.state.svnError = infoResult.error ?? 'SVN 不可用';
        this.state.svnInfo = null;
        this.state.svnEntries = [];
      } else {
        this.state.svnAvailable = true;
        this.state.svnInfo = infoResult.info ?? null;
        const statusResult = await api.svnStatus();
        this.state.svnEntries = statusResult.entries ?? [];
      }
    } catch (error) {
      this.state.svnError = (error as Error).message;
      this.state.svnAvailable = false;
    } finally {
      this.state.svnBusy = false;
      this.emit();
    }
  }

  async svnUpdate(): Promise<void> {
    this.state.svnBusy = true;
    this.emit();
    try {
      const { result } = await api.svnUpdate();
      if (!result.ok) throw new Error(describeSvnError(result.stderr || result.stdout || 'SVN 更新失败'));
      await this.svnRefresh();
      await this.rescanProject();
    } finally {
      this.state.svnBusy = false;
      this.emit();
    }
  }

  async svnAdd(): Promise<void> {
    const untracked = this.state.svnEntries.filter(entry => entry.status === '?').map(entry => entry.path);
    if (!untracked.length) return;
    this.state.svnBusy = true;
    this.emit();
    try {
      const { result } = await api.svnAdd(untracked);
      if (!result.ok) throw new Error(describeSvnError(result.stderr || result.stdout || 'SVN add 失败'));
      await this.svnRefresh();
    } finally {
      this.state.svnBusy = false;
      this.emit();
    }
  }

  async svnCommit(message: string, paths?: string[]): Promise<SvnCommandResult> {
    this.state.svnBusy = true;
    this.emit();
    try {
      const { result } = await api.svnCommit(message, paths);
      if (!result.ok) throw new Error(result.stderr || result.stdout || 'SVN 提交失败');
      await this.svnRefresh();
      return result;
    } finally {
      this.state.svnBusy = false;
      this.emit();
    }
  }

  async svnCleanup(): Promise<void> {
    this.state.svnBusy = true;
    this.emit();
    try {
      const { result } = await api.svnCleanup();
      if (!result.ok) throw new Error(describeSvnError(result.stderr || result.stdout || 'SVN 清理失败'));
      await this.svnRefresh();
    } finally {
      this.state.svnBusy = false;
      this.emit();
    }
  }
}
