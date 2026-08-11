import { api } from '../api/client';
import { byId, showToast } from '../dom';

/**
 * 本地文件夹选择器：通过服务端目录浏览 API 导航任意目录，
 * 返回用户选中的绝对路径（取消返回 null）。
 */
export class FolderBrowser {
  private resolver: ((path: string | null) => void) | null = null;
  private currentPath: string | null = null;
  private parentPath: string | null = null;

  constructor() {
    this.bindEvents();
  }

  open(title = '选择文件夹'): Promise<string | null> {
    return new Promise(resolve => {
      this.resolver = resolve;
      byId('folderTitle').textContent = title;
      const modal = byId('folderModal');
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
      void this.load(undefined);
    });
  }

  private close(result: string | null): void {
    const modal = byId('folderModal');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (this.resolver) {
      this.resolver(result);
      this.resolver = null;
    }
  }

  private bindEvents(): void {
    byId('folderCloseBtn').addEventListener('click', () => this.close(null));
    byId('folderCancelBtn').addEventListener('click', () => this.close(null));
    byId('folderSelectBtn').addEventListener('click', () => this.close(this.currentPath));
    byId('folderUpBtn').addEventListener('click', () => {
      if (this.parentPath) void this.load(this.parentPath);
    });
    byId('folderJumpBtn').addEventListener('click', () => this.loadInput());
    byId('folderPathInput').addEventListener('keydown', event => {
      if (event.key === 'Enter') this.loadInput();
    });
    byId('folderModal').addEventListener('pointerdown', event => {
      if (event.target === byId('folderModal')) this.close(null);
    });
  }

  private loadInput(): void {
    const value = byId<HTMLInputElement>('folderPathInput').value.trim();
    void this.load(value || undefined);
  }

  private async load(dirPath?: string): Promise<void> {
    try {
      const data = await api.browseDirectory(dirPath);
      this.currentPath = data.path;
      this.parentPath = data.parent;
      byId<HTMLInputElement>('folderPathInput').value = data.path ?? '';
      byId<HTMLButtonElement>('folderSelectBtn').disabled = data.path === null;
      byId<HTMLButtonElement>('folderUpBtn').disabled = data.parent === null;
      this.renderDrives(data.drives);
      this.renderEntries(data.entries);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  private renderDrives(drives: string[]): void {
    const container = byId('folderDrives');
    container.innerHTML = '';
    for (const drive of drives) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'drive-chip';
      chip.textContent = drive;
      chip.addEventListener('click', () => void this.load(drive));
      container.appendChild(chip);
    }
  }

  private renderEntries(entries: Array<{ name: string; path: string; hasManifest: boolean; hasLevelFiles: boolean }>): void {
    const list = byId('folderList');
    list.innerHTML = '';
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'folder-empty';
      empty.textContent = '当前目录没有可浏览的子文件夹。';
      list.appendChild(empty);
      return;
    }
    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'folder-row';
      const icon = document.createElement('span');
      icon.className = 'folder-icon';
      icon.textContent = '📁';
      const name = document.createElement('span');
      name.className = 'folder-name';
      name.textContent = entry.name;
      name.title = entry.path;
      row.append(icon, name);
      if (entry.hasManifest) {
        const badge = document.createElement('span');
        badge.className = 'folder-badge project';
        badge.textContent = '项目';
        row.appendChild(badge);
      }
      if (entry.hasLevelFiles) {
        const badge = document.createElement('span');
        badge.className = 'folder-badge levels';
        badge.textContent = '含关卡';
        row.appendChild(badge);
      }
      row.addEventListener('click', () => void this.load(entry.path));
      list.appendChild(row);
    }
  }
}
