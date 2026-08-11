import { byId, openAlert, openConfirm, showToast } from '../dom';
import type { ProjectStore } from '../store/project-store';
import { api } from '../api/client';
import type { FolderBrowser } from './folder-browser';
import type { SvnStatusEntry } from '../../shared/models/project';
import { describeSvnError, invalidWindowsNameReason } from '../../shared/utils/svn';

/** 可提交的状态（未版本控制 ? 勾选后会自动 add）；冲突 C 强制禁止。 */
const COMMITTABLE = new Set(['M', 'A', 'D', '!', '?']);

export class SvnPanel {
  private currentRoot: string | null = null;
  private lastProjectRoot: string | null = null;
  private selected = new Map<string, boolean>();
  private lastEntriesKey = '';

  constructor(
    private projects: ProjectStore,
    private folderBrowser: FolderBrowser
  ) {
    this.bindEvents();
    this.projects.subscribe(() => {
      const projectRoot = this.projects.state.project?.root ?? null;
      if (projectRoot !== this.lastProjectRoot) {
        this.lastProjectRoot = projectRoot;
        this.currentRoot = null;
      }
      this.render();
    });
  }

  private bindEvents(): void {
    byId('svnRefreshBtn').addEventListener('click', () => {
      if (!this.projects.state.project) {
        showToast('请先打开目录。');
        return;
      }
      void this.refreshWithRoot();
    });
    byId('svnUpdateBtn').addEventListener('click', () => {
      if (!this.projects.state.project) return;
      void openConfirm(
        'SVN 更新',
        '将执行 svn update（冲突以 postpone 方式保留）。是否继续？',
        '更新',
        null,
        async () => {
          await this.projects.svnUpdate();
          showToast('SVN 更新完成。');
        }
      );
    });
    byId('svnBrowseBtn').addEventListener('click', () => void this.browseRoot());
    byId('svnApplyRootBtn').addEventListener('click', () => void this.applyRoot());
    byId('svnAutoAddBtn').addEventListener('click', () => {
      void this.projects.svnAdd().catch(error => showToast((error as Error).message));
    });
    byId('svnCleanupBtn').addEventListener('click', () => {
      if (!this.projects.state.project) return;
      void openConfirm(
        'SVN 清理',
        '将执行 svn cleanup，修复中断操作留下的节点状态问题（如 W155010）。是否继续？',
        '清理',
        null,
        async () => {
          await this.projects.svnCleanup();
          showToast('SVN 清理完成。');
        }
      );
    });
    byId('svnSelectAll').addEventListener('change', () => {
      const checked = byId<HTMLInputElement>('svnSelectAll').checked;
      for (const entry of this.projects.state.svnEntries) {
        if (COMMITTABLE.has(entry.status)) this.selected.set(entry.path, checked);
      }
      this.renderList();
    });
    byId('svnCommitMessage').addEventListener('input', () => this.updateCommitButton());
    byId('svnCommitBtn').addEventListener('click', () => void this.commit());
  }

  private async ensureRoot(): Promise<void> {
    if (!this.currentRoot) {
      const { root } = await api.svnGetRoot();
      this.currentRoot = root;
    }
  }

  private async refreshWithRoot(): Promise<void> {
    try {
      await this.ensureRoot();
      await this.projects.svnRefresh();
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  private async browseRoot(): Promise<void> {
    const picked = await this.folderBrowser.open('选择 SVN 工作副本目录');
    if (picked) byId<HTMLInputElement>('svnRootInput').value = picked;
  }

  private async applyRoot(): Promise<void> {
    const root = byId<HTMLInputElement>('svnRootInput').value.trim();
    if (!root) {
      showToast('请输入或选择工作副本目录。');
      return;
    }
    try {
      const { root: resolved } = await api.svnSetRoot(root);
      this.currentRoot = resolved;
      byId<HTMLInputElement>('svnRootInput').value = resolved;
      showToast(`SVN 工作副本已切换：${resolved}`);
      await this.projects.svnRefresh();
    } catch (error) {
      await openAlert('切换工作副本失败', (error as Error).message);
    }
  }

  private selectedCommittablePaths(): string[] {
    return this.projects.state.svnEntries
      .filter(entry => COMMITTABLE.has(entry.status) && this.selected.get(entry.path))
      .map(entry => entry.path);
  }

  private async commit(): Promise<void> {
    const projects = this.projects;
    if (projects.state.svnBusy) return;
    const conflicts = projects.state.svnEntries.filter(entry => entry.status === 'C');
    if (conflicts.length) {
      await openAlert('存在 SVN 冲突', '检测到冲突文件，请先解决冲突后再提交。');
      return;
    }
    if (projects.state.dirtyLevels.size > 0) {
      await openAlert('存在未保存关卡', '请先“保存全部”，再执行 SVN 提交。');
      return;
    }
    const paths = this.selectedCommittablePaths();
    if (!paths.length) {
      await openAlert('未选择文件', '请先勾选要提交的文件。');
      return;
    }
    const invalidPaths = paths
      .map(path => ({ path, reason: invalidWindowsNameReason(path) }))
      .filter(item => item.reason !== null);
    if (invalidPaths.length) {
      await openAlert(
        '文件路径在 Windows 下无效（SVN E720123）',
        `以下文件在 Windows 上无法正常提交，通常需要先在仓库或其他电脑上重命名：\n\n${invalidPaths.map(item => `${item.path}（${item.reason}）`).join('\n')}\n\n也可以尝试：1) SVN 面板“清理”；2) 在仓库端把文件名改掉后 svn update。`
      );
      return;
    }
    const message = byId<HTMLInputElement>('svnCommitMessage').value.trim();
    if (!message) {
      await openAlert('提交说明为空', '请输入提交说明后再提交。');
      return;
    }
    const untrackedCount = paths.filter(p =>
      projects.state.svnEntries.find(entry => entry.path === p)?.status === '?'
    ).length;
    const action = await openConfirm(
      '确认提交',
      `提交说明：${message}\n将提交 ${paths.length} 个文件${untrackedCount ? `（其中 ${untrackedCount} 个未版本控制，将自动 svn add）` : ''}。`,
      '提交',
      null
    );
    if (action !== 'primary') return;
    try {
      const commitResult = await projects.svnCommit(message, paths);
      byId<HTMLInputElement>('svnCommitMessage').value = '';
      const stillPending = paths.filter(p =>
        projects.state.svnEntries.find(entry => entry.path === p && COMMITTABLE.has(entry.status))
      );
      if (stillPending.length) {
        const output = [commitResult.stdout, commitResult.stderr].filter(Boolean).join('\n').trim();
        await openAlert(
          '提交可能未生效',
          `以下文件在提交后仍处于可提交状态：\n${stillPending.join('\n')}\n${output ? `\nSVN 输出：\n${output}` : ''}`
        );
      } else {
        showToast(`SVN 提交完成（${paths.length} 个文件）。`);
      }
    } catch (error) {
      await openAlert('提交失败', describeSvnError((error as Error).message));
    }
  }

  private ensureSelection(entries: SvnStatusEntry[]): void {
    const key = entries.map(entry => `${entry.path}:${entry.status}`).join('|');
    if (key === this.lastEntriesKey) return;
    this.lastEntriesKey = key;
    this.selected = new Map();
    for (const entry of entries) {
      // 已修改/新增/删除默认勾选；未版本控制文件不默认勾选，由用户选择
      this.selected.set(entry.path, entry.status !== '?' && COMMITTABLE.has(entry.status));
    }
  }

  render(): void {
    const projects = this.projects;
    const displayRoot = this.currentRoot ?? projects.state.project?.root ?? '—';
    byId<HTMLInputElement>('svnRootInput').value = displayRoot === '—' ? '' : displayRoot;
    byId('svnRootText').textContent = displayRoot;
    byId('svnRepoText').textContent = projects.state.svnInfo ? `r${projects.state.svnInfo.revision}` : '—';
    byId('svnCliText').textContent = projects.state.svnAvailable === null
      ? '检测中…'
      : projects.state.svnAvailable
        ? '可用'
        : '不可用（未安装 SVN CLI）';
    const hasConflicts = projects.state.svnEntries.some(entry => entry.status === 'C');
    const hasDirty = projects.state.dirtyLevels.size > 0;
    const commitBtn = byId<HTMLButtonElement>('svnCommitBtn');
    this.updateCommitButton();
    this.ensureSelection(projects.state.svnEntries);
    this.renderList();
  }

  private updateCommitButton(): void {
    const projects = this.projects;
    const hasConflicts = projects.state.svnEntries.some(entry => entry.status === 'C');
    const hasDirty = projects.state.dirtyLevels.size > 0;
    byId<HTMLButtonElement>('svnCommitBtn').disabled =
      projects.state.svnBusy
      || hasConflicts
      || hasDirty
      || !projects.state.project
      || !byId<HTMLInputElement>('svnCommitMessage').value.trim();
  }

  private renderList(): void {
    const projects = this.projects;
    const list = byId('svnStatusList');
    const entries = projects.state.svnEntries;
    const selectedCount = this.selectedCommittablePaths().length;
    byId('svnSelectedCount').textContent = `已选 ${selectedCount} 个`;
    const allEligible = entries.filter(entry => COMMITTABLE.has(entry.status));
    byId<HTMLInputElement>('svnSelectAll').checked = allEligible.length > 0
      && allEligible.every(entry => this.selected.get(entry.path));

    if (projects.state.svnError) {
      list.innerHTML = `<div class="svn-status-row" style="color:#ff9daa;">${escapeHtml(projects.state.svnError)}</div>`;
      return;
    }
    if (!entries.length) {
      list.innerHTML = '<div style="padding:8px;color:var(--muted);">点击“刷新状态”查看工作副本变更。</div>';
      return;
    }
    list.innerHTML = '';
    for (const entry of entries) {
      const row = document.createElement('label');
      row.className = 'svn-status-row';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'svn-check';
      const committable = COMMITTABLE.has(entry.status);
      checkbox.disabled = !committable;
      checkbox.checked = committable && Boolean(this.selected.get(entry.path));
      checkbox.addEventListener('change', () => {
        this.selected.set(entry.path, checkbox.checked);
        this.renderList();
      });
      const badge = document.createElement('span');
      badge.className = `svn-status-badge ${entry.status}`;
      badge.textContent = entry.status === ' ' ? '·' : entry.status;
      const text = document.createElement('span');
      text.textContent = `${entry.path}　${entry.statusText}`;
      text.className = 'svn-path';
      row.append(checkbox, badge, text);
      list.appendChild(row);
    }
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char] ?? char);
}
